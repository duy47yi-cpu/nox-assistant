'use strict';

// Харнес терминала, файловой системы и ОС для Nox (уровень Codex):
// - terminal_exec: выполнение команд в PowerShell/CMD с cwd, UTF-8 и таймаутом до 300 с;
// - terminal_start / terminal_read / terminal_write / terminal_stop: живые и фоновые сессии CLI;
// - os_sysinfo / os_processes / os_kill: диагностика ОС и управление процессами Windows;
// - fs_glob / fs_grep / fs_read_lines / fs_edit: быстрый поиск и точечное редактирование файлов без PowerShell.
//
// Границы безопасности:
// - .env и служебные папки данных Nox (denyDirs) закрыты всегда, в любом режиме;
// - в дочернее окружение терминала не передаются секреты Nox (NOX_*, DEEPSEEK_*, TELEGRAM_*, FISH_*);
// - в «Полном доступе» файловые и cwd-пути работают по всему диску (как в Codex), в остальных режимах — внутри рабочей и подключённых папок;
// - в автономных/фоновых задачах инструменты записи и терминала закрыты через src/tools/profiles.js.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const { maskSecretText } = require('../journal/journal');
const { looksSecret } = require('../memory/store');

const MAX_CMD_CHARS = 8000;
const MAX_OUTPUT_CHARS = 16000;
const MAX_SESSION_BUFFER = 64000;
const MAX_SESSIONS = 8;
const MAX_TIMEOUT_SEC = 300;
const DEFAULT_TIMEOUT_SEC = 60;
const MAX_GLOB_RESULTS = 200;
const MAX_GREP_RESULTS = 60;
const MAX_GREP_FILES = 1500;
const MAX_GREP_FILE_BYTES = 512 * 1024;
const MAX_READ_LINES = 400;
const MAX_READ_FILE_BYTES = 2 * 1024 * 1024;

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target', 'coverage',
  '__pycache__', '.venv', 'venv', '.next', '.cache', '.idea', '.vscode', 'rag',
]);

const PROTECTED_PROCS = new Set([
  'system', 'idle', 'registry', 'smss', 'csrss', 'wininit', 'services',
  'lsass', 'winlogon', 'fontdrvhost', 'dwm', 'memory compression', 'svchost',
]);

const SECRET_ENV_RE = /^(?:NOX_|JARVIS_|DEEPSEEK_|TELEGRAM_|FISH_|OPENAI_|ANTHROPIC_|GEMINI_|CLAUDE_|BRAVE_)/i;

// Чистое окружение для терминальных команд: убираем ключи и секреты приложения.
function safeChildEnv(baseEnv = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(baseEnv || {})) {
    if (SECRET_ENV_RE.test(k)) continue;
    if (v !== undefined) env[k] = v;
  }
  env.PYTHONIOENCODING = 'utf-8';
  return env;
}

function foldPath(p) {
  const abs = path.resolve(p);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

function isWithinDir(dir, target) {
  const d = foldPath(dir);
  const t = foldPath(target);
  if (t === d) return true;
  const prefix = d.endsWith(path.sep) ? d : d + path.sep;
  return t.startsWith(prefix);
}

function isEnvFile(filePath) {
  const base = path.basename(String(filePath || '')).toLowerCase();
  return base === '.env' || base.startsWith('.env.');
}

function realOrResolved(target) {
  const tail = [];
  let cur = path.resolve(target);
  while (true) {
    try {
      fs.lstatSync(cur);
      break;
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) break;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      tail.unshift(path.basename(cur));
      cur = parent;
    }
  }
  try {
    const real = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(cur) : fs.realpathSync(cur);
    return tail.length ? path.join(real, ...tail) : real;
  } catch {
    return path.resolve(target);
  }
}

function resolveAllowedPath(rawPath, { workspace, denyDirs = [], isUnrestricted = () => false, getConnectedFolders = () => [], mustExist = false, wantDir = false } = {}) {
  const raw = String(rawPath || '').trim();
  const baseDir = path.resolve(workspace || process.cwd());
  const abs = raw ? path.resolve(baseDir, raw) : baseDir;
  if (abs.includes('\0')) throw new Error('недопустимый символ в пути');
  if (isEnvFile(abs)) throw new Error('файлы .env закрыты для чтения и правки');

  const real = realOrResolved(abs);
  if (isEnvFile(real)) throw new Error('файлы .env закрыты для чтения и правки');

  for (const deny of denyDirs) {
    if (!deny) continue;
    const realDeny = realOrResolved(deny);
    if (isWithinDir(realDeny, real) || isWithinDir(deny, abs)) {
      throw new Error('служебная папка данных Nox закрыта');
    }
  }

  if (!isUnrestricted()) {
    const allowed = [baseDir, ...(Array.isArray(getConnectedFolders()) ? getConnectedFolders() : [])]
      .filter((p) => typeof p === 'string' && p.trim());
    const ok = allowed.some((root) => isWithinDir(realOrResolved(root), real));
    if (!ok) {
      throw new Error('путь вне рабочей и подключённых папок (включите «Полный доступ» или укажите путь внутри рабочей папки)');
    }
  }

  if (mustExist) {
    if (!fs.existsSync(abs)) throw new Error(`путь не найден: ${raw || abs}`);
    const st = fs.statSync(abs);
    if (wantDir && !st.isDirectory()) throw new Error(`это не папка: ${raw || abs}`);
    if (!wantDir && !st.isFile()) throw new Error(`это не файл: ${raw || abs}`);
  }
  return abs;
}

// Сжатие длинного вывода с сохранением начала и конца (хвост обычно содержит ошибки и итог).
function clipOutput(raw, maxChars = MAX_OUTPUT_CHARS) {
  const masked = maskSecretText(String(raw || ''));
  if (masked.length <= maxChars) return masked;
  const headLen = Math.floor(maxChars * 0.35);
  const tailLen = maxChars - headLen - 64;
  const skipped = masked.length - headLen - tailLen;
  return `${masked.slice(0, headLen)}\n... [пропущено ${skipped} симв.] ...\n${masked.slice(masked.length - tailLen)}`;
}

// Убийство дерева процессов на Windows (чтобы дочерние node/python не зависали зомби).
function killProcessTree(pid) {
  return new Promise((resolve) => {
    const num = Number(pid);
    if (!Number.isInteger(num) || num <= 0) return resolve(false);
    if (process.platform === 'win32') {
      const killer = childProcess.spawn('taskkill.exe', ['/PID', String(num), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.once('error', () => {
        try { process.kill(num, 'SIGKILL'); } catch { /* ignore */ }
        resolve(false);
      });
      killer.once('close', (code) => resolve(code === 0));
    } else {
      try { process.kill(num, 'SIGKILL'); resolve(true); } catch { resolve(false); }
    }
  });
}

function buildShellSpawn(command, shell = 'powershell') {
  if (shell === 'cmd') {
    return {
      exe: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', `"chcp 65001 >nul && ${command}"`],
      verbatim: true,
    };
  }
  const wrapped = [
    '$OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
    '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)',
    '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
    command,
  ].join('\n');
  const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
  return {
    exe: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    verbatim: false,
  };
}

// Преобразование glob-маски (*.js, src/**/*.ts) в RegExp.
function globToRegex(pattern) {
  const norm = String(pattern || '*').trim().replace(/\\/g, '/');
  let re = '^';
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i];
    if (ch === '*' && norm[i + 1] === '*') {
      re += '.*';
      i += norm[i + 2] === '/' ? 3 : 2;
      continue;
    }
    if (ch === '*') { re += '[^/]*'; i += 1; continue; }
    if (ch === '?') { re += '[^/]'; i += 1; continue; }
    if (/[.+^${}()|[\]\\]/.test(ch)) re += `\\${ch}`;
    else re += ch;
    i += 1;
  }
  re += '$';
  return new RegExp(re, process.platform === 'win32' ? 'i' : '');
}

function isBinaryBuffer(buf) {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

// Общий реестр живых сессий (очищается при закрытии приложения).
const activeSessions = new Map();

function appendSessionBuf(session, chunk) {
  session.buffer += chunk;
  if (session.buffer.length > MAX_SESSION_BUFFER) {
    const cut = session.buffer.length - MAX_SESSION_BUFFER;
    session.buffer = session.buffer.slice(cut);
    session.readCursor = Math.max(0, session.readCursor - cut);
  }
}

function takeUnread(session) {
  const fresh = session.buffer.slice(session.readCursor);
  session.readCursor = session.buffer.length;
  return clipOutput(fresh, MAX_OUTPUT_CHARS);
}

function waitSession(session, ms, signal) {
  if (session.exited || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      session.waiters.delete(finish);
      if (signal) signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    session.waiters.add(finish);
    if (signal) {
      if (signal.aborted) return finish();
      signal.addEventListener('abort', finish, { once: true });
    }
  });
}

async function closeAllTerminalSessions() {
  const list = [...activeSessions.values()];
  activeSessions.clear();
  await Promise.all(list.map((s) => (s.exited ? Promise.resolve() : killProcessTree(s.pid))));
}

function probeCliVersion(cmd, args = ['--version']) {
  return new Promise((resolve) => {
    try {
      const child = childProcess.spawn(cmd, args, { windowsHide: true, env: safeChildEnv() });
      let out = '';
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        resolve(val);
      };
      const t = setTimeout(() => { try { child.kill(); } catch {} finish(null); }, 1500);
      child.stdout.on('data', (d) => { out += String(d); });
      child.stderr.on('data', (d) => { out += String(d); });
      child.once('error', () => finish(null));
      child.once('close', (code) => {
        const line = out.trim().split(/\r?\n/)[0] || '';
        finish(code === 0 && line ? line.slice(0, 80) : null);
      });
    } catch {
      resolve(null);
    }
  });
}

function terminalTools({
  workspace = process.cwd(),
  denyDirs = [],
  isUnrestricted = () => false,
  getConnectedFolders = () => [],
  keepPids = () => [process.pid],
  spawn = childProcess.spawn,
} = {}) {
  const pathOpts = () => ({ workspace, denyDirs, isUnrestricted, getConnectedFolders });

  // 1. terminal_exec — выполнение команды в PowerShell или CMD (как exec_command в Codex)
  const terminalExec = {
    name: 'terminal_exec',
    description: 'Выполнить команду в терминале Windows (PowerShell или CMD) с выбором папки cwd и таймаутом до 300 с. Возвращает exitCode, stdout и stderr в UTF-8. Подходит для git, node, npm, python, скриптов, диагностики и работы с ОС.',
    risk: 'T2',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', minLength: 1, maxLength: MAX_CMD_CHARS },
        cwd: { type: 'string', maxLength: 400, description: 'Рабочая папка (необязательно; по умолчанию текущая рабочая папка)' },
        shell: { type: 'string', enum: ['powershell', 'cmd'], description: 'Оболочка: powershell (по умолчанию) или cmd' },
        timeout_sec: { type: 'integer', minimum: 5, maximum: MAX_TIMEOUT_SEC, description: 'Таймаут в секундах (по умолчанию 60, максимум 300)' },
      },
      required: ['command'],
    },
    async run(args, ctx = {}) {
      const command = String(args?.command || '').trim();
      if (!command) return { ok: false, summary: 'пустая команда', data: {} };
      let cwd;
      try {
        cwd = resolveAllowedPath(args?.cwd || '', { ...pathOpts(), mustExist: true, wantDir: true });
      } catch (err) {
        return { ok: false, summary: err.message, data: {} };
      }
      const shell = args?.shell === 'cmd' ? 'cmd' : 'powershell';
      const timeoutSec = Math.max(5, Math.min(MAX_TIMEOUT_SEC, Number(args?.timeout_sec) || DEFAULT_TIMEOUT_SEC));
      const { exe, args: spawnArgs, verbatim } = buildShellSpawn(command, shell);
      const started = Date.now();

      return new Promise((resolve) => {
        if (ctx.signal?.aborted) return resolve({ ok: false, summary: 'остановлено', data: {} });
        let child;
        try {
          child = spawn(exe, spawnArgs, { cwd, env: safeChildEnv(), windowsHide: true, windowsVerbatimArguments: Boolean(verbatim) });
        } catch (err) {
          return resolve({ ok: false, summary: `не удалось запустить терминал: ${err.message}`, data: {} });
        }
        let stdout = '';
        let stderr = '';
        let finished = false;
        let timedOut = false;

        const finish = (code, errMsg) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          if (ctx.signal) ctx.signal.removeEventListener('abort', onAbort);
          const durationMs = Date.now() - started;
          const outClip = clipOutput(stdout);
          const errClip = clipOutput(stderr);
          if (errMsg) {
            return resolve({ ok: false, summary: errMsg, data: { exitCode: code, cwd, shell, durationMs, stdout: outClip, stderr: errClip, timedOut } });
          }
          const ok = code === 0 && !timedOut;
          const summary = timedOut
            ? `таймаут ${timeoutSec} с (процесс остановлен)`
            : ok
              ? `команда выполнена (код 0, ${(durationMs / 1000).toFixed(1)} с)`
              : `код выхода ${code}`;
          resolve({
            ok,
            summary,
            data: { exitCode: code, cwd, shell, durationMs, stdout: outClip, stderr: errClip, timedOut },
          });
        };

        const onAbort = () => {
          killProcessTree(child.pid).finally(() => finish(null, 'остановлено'));
        };
        if (ctx.signal) ctx.signal.addEventListener('abort', onAbort, { once: true });

        const timer = setTimeout(() => {
          timedOut = true;
          killProcessTree(child.pid).finally(() => finish(null, `таймаут ${timeoutSec} с (процесс остановлен)`));
        }, timeoutSec * 1000);

        child.stdout?.on('data', (d) => {
          if (stdout.length < MAX_SESSION_BUFFER) stdout += d.toString('utf8');
        });
        child.stderr?.on('data', (d) => {
          if (stderr.length < MAX_SESSION_BUFFER) stderr += d.toString('utf8');
        });
        child.once('error', (err) => finish(null, err.message));
        child.once('close', (code) => finish(typeof code === 'number' ? code : -1));
      });
    },
    async verify(_args, result) {
      const code = result?.data?.exitCode;
      if (code === 0) return { status: 'confirmed', evidence: `код выхода 0 (${result.data.durationMs || 0} мс)` };
      if (result?.data?.timedOut) return { status: 'failed', evidence: 'команда остановлена по таймауту' };
      return { status: 'failed', evidence: `код выхода ${code ?? 'неизвестен'}` };
    },
  };

  // 2. terminal_start — запуск долгой или интерактивной сессии (как exec_command в Codex)
  const terminalStart = {
    name: 'terminal_start',
    description: 'Запустить долгую или интерактивную команду в фоновой сессии терминала (dev-сервер, наблюдатель, интерактивный CLI). Ждёт yield_ms (по умолчанию 1500 мс) и возвращает sessionId, pid и начальный вывод.',
    risk: 'T2',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', minLength: 1, maxLength: MAX_CMD_CHARS },
        cwd: { type: 'string', maxLength: 400 },
        shell: { type: 'string', enum: ['powershell', 'cmd'] },
        yield_ms: { type: 'integer', minimum: 200, maximum: 15000, description: 'Сколько мс подождать первый вывод (по умолчанию 1500)' },
      },
      required: ['command'],
    },
    async run(args, ctx = {}) {
      const command = String(args?.command || '').trim();
      if (!command) return { ok: false, summary: 'пустая команда', data: {} };
      if (activeSessions.size >= MAX_SESSIONS) {
        // Убираем уже завершившиеся сессии перед проверкой лимита.
        for (const [id, s] of activeSessions.entries()) if (s.exited) activeSessions.delete(id);
      }
      if (activeSessions.size >= MAX_SESSIONS) {
        return { ok: false, summary: `слишком много активных сессий (максимум ${MAX_SESSIONS}): остановите ненужную через terminal_stop`, data: {} };
      }
      let cwd;
      try {
        cwd = resolveAllowedPath(args?.cwd || '', { ...pathOpts(), mustExist: true, wantDir: true });
      } catch (err) {
        return { ok: false, summary: err.message, data: {} };
      }
      const shell = args?.shell === 'cmd' ? 'cmd' : 'powershell';
      const yieldMs = Math.max(200, Math.min(15000, Number(args?.yield_ms) || 1500));
      const { exe, args: spawnArgs, verbatim } = buildShellSpawn(command, shell);
      let child;
      try {
        child = spawn(exe, spawnArgs, { cwd, env: safeChildEnv(), windowsHide: true, windowsVerbatimArguments: Boolean(verbatim) });
      } catch (err) {
        return { ok: false, summary: `не удалось запустить сессию: ${err.message}`, data: {} };
      }

      const id = `term-${crypto.randomUUID().slice(0, 8)}`;
      const session = {
        id,
        pid: child.pid,
        cwd,
        shell,
        command: command.slice(0, 120),
        child,
        buffer: '',
        readCursor: 0,
        exited: false,
        exitCode: null,
        startedAt: Date.now(),
        waiters: new Set(),
      };
      activeSessions.set(id, session);

      const onData = (d) => appendSessionBuf(session, d.toString('utf8'));
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.once('close', (code) => {
        session.exited = true;
        session.exitCode = typeof code === 'number' ? code : -1;
        for (const w of [...session.waiters]) w();
      });
      child.once('error', (err) => {
        appendSessionBuf(session, `\n[error] ${err.message}\n`);
        session.exited = true;
        session.exitCode = -1;
        for (const w of [...session.waiters]) w();
      });

      await waitSession(session, yieldMs, ctx.signal);
      const output = takeUnread(session);
      if (session.exited) activeSessions.delete(id);
      return {
        ok: session.exited ? session.exitCode === 0 : true,
        summary: session.exited
          ? `сессия завершилась сразу (код ${session.exitCode})`
          : `сессия ${id} запущена (PID ${session.pid})`,
        data: {
          sessionId: id,
          pid: session.pid,
          cwd,
          status: session.exited ? 'exited' : 'running',
          exitCode: session.exitCode,
          output,
        },
      };
    },
    async verify(_args, result) {
      if (result?.data?.status === 'running' && result.data.pid) {
        return { status: 'confirmed', evidence: `процесс PID ${result.data.pid} запущен` };
      }
      if (result?.data?.exitCode === 0) {
        return { status: 'confirmed', evidence: 'команда завершилась с кодом 0' };
      }
      return { status: 'failed', evidence: `процесс завершился с кодом ${result?.data?.exitCode ?? 'неизвестен'}` };
    },
  };

  // 3. terminal_read — чтение вывода живой сессии (T0)
  const terminalRead = {
    name: 'terminal_read',
    description: 'Прочитать свежий вывод и состояние запущенной сессии терминала по session_id. Без session_id — список активных сессий.',
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        session_id: { type: 'string', maxLength: 64 },
        wait_ms: { type: 'integer', minimum: 0, maximum: 10000 },
      },
    },
    async run(args, ctx = {}) {
      const id = String(args?.session_id || '').trim();
      if (!id) {
        const list = [...activeSessions.values()].map((s) => ({
          sessionId: s.id, pid: s.pid, status: s.exited ? 'exited' : 'running', exitCode: s.exitCode, cwd: s.cwd, command: s.command,
        }));
        return { ok: true, summary: `активных сессий: ${list.length}`, data: { sessions: list } };
      }
      const session = activeSessions.get(id);
      if (!session) return { ok: false, summary: `сессия «${id}» не найдена`, data: {} };
      const waitMs = Math.max(0, Math.min(10000, Number(args?.wait_ms) || 0));
      if (waitMs > 0 && !session.exited) await waitSession(session, waitMs, ctx.signal);
      const output = takeUnread(session);
      if (session.exited) activeSessions.delete(id);
      return {
        ok: true,
        summary: session.exited ? `сессия ${id} завершилась (код ${session.exitCode})` : `сессия ${id} работает`,
        data: { sessionId: id, pid: session.pid, status: session.exited ? 'exited' : 'running', exitCode: session.exitCode, output },
      };
    },
  };

  // 4. terminal_write — ввод в stdin сессии (как write_stdin в Codex)
  const terminalWrite = {
    name: 'terminal_write',
    description: 'Отправить текст в стандартный ввод (stdin) работающей сессии терминала и прочитать новый вывод.',
    risk: 'T2',
    parameters: {
      type: 'object',
      properties: {
        session_id: { type: 'string', minLength: 1, maxLength: 64 },
        input: { type: 'string', maxLength: 2000 },
        wait_ms: { type: 'integer', minimum: 0, maximum: 5000 },
      },
      required: ['session_id', 'input'],
    },
    async run(args, ctx = {}) {
      const id = String(args?.session_id || '').trim();
      const session = activeSessions.get(id);
      if (!session) return { ok: false, summary: `сессия «${id}» не найдена`, data: {} };
      if (session.exited || !session.child?.stdin || session.child.stdin.destroyed) {
        return { ok: false, summary: `сессия ${id} уже завершена`, data: { status: 'exited', exitCode: session.exitCode } };
      }
      try {
        session.child.stdin.write(String(args.input));
      } catch (err) {
        return { ok: false, summary: `не удалось передать ввод: ${err.message}`, data: {} };
      }
      const waitMs = Math.max(0, Math.min(5000, Number(args?.wait_ms) ?? 600));
      if (waitMs > 0) await waitSession(session, waitMs, ctx.signal);
      const output = takeUnread(session);
      return {
        ok: true,
        summary: `ввод передан в ${id}`,
        data: { sessionId: id, status: session.exited ? 'exited' : 'running', exitCode: session.exitCode, output },
      };
    },
  };

  // 5. terminal_stop — остановка сессии и дерева процессов
  const terminalStop = {
    name: 'terminal_stop',
    description: 'Остановить запущенную сессию терминала и все её дочерние процессы.',
    risk: 'T1',
    parameters: {
      type: 'object',
      properties: {
        session_id: { type: 'string', minLength: 1, maxLength: 64 },
      },
      required: ['session_id'],
    },
    async run(args) {
      const id = String(args?.session_id || '').trim();
      const session = activeSessions.get(id);
      if (!session) return { ok: false, summary: `сессия «${id}» не найдена`, data: {} };
      const pid = session.pid;
      if (!session.exited) await killProcessTree(pid);
      session.exited = true;
      const tail = takeUnread(session);
      activeSessions.delete(id);
      return { ok: true, summary: `сессия ${id} остановлена`, data: { sessionId: id, pid, output: tail } };
    },
    async verify(_args, result) {
      const id = result?.data?.sessionId;
      return !activeSessions.has(id)
        ? { status: 'confirmed', evidence: `сессия ${id} завершена` }
        : { status: 'failed', evidence: `сессия ${id} всё ещё активна` };
    },
  };

  // 6. os_sysinfo — быстрая сводка ОС, железа и инструментов разработчика (T0)
  const osSysinfo = {
    name: 'os_sysinfo',
    description: 'Получить сводку операционной системы: версия Windows, процессор, оперативная память, аптайм, рабочая папка, сетевые адреса и версии node/npm/python/git.',
    risk: 'T0',
    parameters: { type: 'object', properties: {} },
    async run() {
      const cpus = os.cpus() || [];
      const totalMb = Math.round(os.totalmem() / 1024 / 1024);
      const freeMb = Math.round(os.freemem() / 1024 / 1024);
      const usedPct = totalMb ? Math.round(((totalMb - freeMb) / totalMb) * 100) : 0;
      const ips = [];
      for (const [iface, list] of Object.entries(os.networkInterfaces() || {})) {
        for (const item of list || []) {
          if (item.family === 'IPv4' && !item.internal) ips.push(`${iface}: ${item.address}`);
        }
      }
      const [nodeVer, gitVer, pyVer] = await Promise.all([
        Promise.resolve(process.version),
        probeCliVersion('git', ['--version']),
        probeCliVersion('python', ['--version']),
      ]);
      const data = {
        platform: `${os.type()} ${os.release()} (${os.arch()})`,
        hostname: os.hostname(),
        cpu: cpus[0]?.model?.trim() || 'неизвестно',
        cores: cpus.length,
        ram: { totalMb, freeMb, usedPct },
        uptimeHours: Math.round((os.uptime() / 3600) * 10) / 10,
        homeDir: os.homedir(),
        workspace: path.resolve(workspace),
        ips: ips.slice(0, 6),
        cli: { node: nodeVer, git: gitVer, python: pyVer },
      };
      return {
        ok: true,
        summary: `${data.platform}, RAM ${freeMb}/${totalMb} МБ свободно (${usedPct}% занято), ядер: ${data.cores}`,
        data,
      };
    },
  };

  // 7. os_processes — список запущенных процессов Windows (T0)
  const osProcesses = {
    name: 'os_processes',
    description: 'Показать запущенные процессы Windows (имя, PID, память МБ, CPU, заголовок окна). Можно фильтровать по имени и сортировать по memory, cpu или name.',
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        filter: { type: 'string', maxLength: 80 },
        sort: { type: 'string', enum: ['memory', 'cpu', 'name'] },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
    async run(args, ctx = {}) {
      const filter = String(args?.filter || '').trim().toLowerCase();
      const sort = ['memory', 'cpu', 'name'].includes(args?.sort) ? args.sort : 'memory';
      const limit = Math.max(1, Math.min(50, Number(args?.limit) || 20));
      const sortProp = sort === 'cpu' ? 'CPU' : sort === 'name' ? 'ProcessName' : 'WorkingSet64';
      const desc = sort !== 'name';
      const ps = [
        '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
        '$list = Get-Process | ForEach-Object {',
        '  [pscustomobject]@{ pid = $_.Id; name = $_.ProcessName; memMb = [math]::Round($_.WorkingSet64 / 1MB, 1); cpu = if ($_.CPU) { [math]::Round($_.CPU, 1) } else { 0 }; title = [string]$_.MainWindowTitle; _s = $_.' + sortProp + ' }',
        '}',
        filter ? `$list = $list | Where-Object { $_.name.ToLower().Contains('${filter.replace(/'/g, "''")}') -or $_.title.ToLower().Contains('${filter.replace(/'/g, "''")}') }` : '',
        `$list = $list | Sort-Object _s ${desc ? '-Descending' : ''} | Select-Object -First ${limit} pid, name, memMb, cpu, title`,
        '@($list) | ConvertTo-Json -Compress',
      ].filter(Boolean).join('\n');
      const { exe, args: spawnArgs } = buildShellSpawn(ps, 'powershell');
      return new Promise((resolve) => {
        const child = spawn(exe, spawnArgs, { windowsHide: true, env: safeChildEnv() });
        let out = '';
        let err = '';
        const timer = setTimeout(() => { killProcessTree(child.pid); resolve({ ok: false, summary: 'таймаут опроса процессов', data: {} }); }, 10000);
        if (ctx.signal) ctx.signal.addEventListener('abort', () => { clearTimeout(timer); killProcessTree(child.pid); resolve({ ok: false, summary: 'остановлено', data: {} }); }, { once: true });
        child.stdout?.on('data', (d) => { out += d.toString('utf8'); });
        child.stderr?.on('data', (d) => { err += d.toString('utf8'); });
        child.once('error', (e) => { clearTimeout(timer); resolve({ ok: false, summary: e.message, data: {} }); });
        child.once('close', (code) => {
          clearTimeout(timer);
          if (code !== 0) return resolve({ ok: false, summary: err.trim() || `код выхода ${code}`, data: {} });
          try {
            const parsed = JSON.parse(out.trim() || '[]');
            const rows = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
            resolve({ ok: true, summary: `процессов показано: ${rows.length}`, data: { processes: rows } });
          } catch {
            resolve({ ok: false, summary: 'не удалось разобрать список процессов', data: {} });
          }
        });
      });
    },
  };

  // 8. os_kill — завершение процесса по PID с защитой от Nox и системных процессов (T2)
  const osKill = {
    name: 'os_kill',
    description: 'Завершить зависший процесс Windows по PID (и его дочерние процессы). Нельзя завершить сам Nox и системные процессы Windows.',
    risk: 'T2',
    parameters: {
      type: 'object',
      properties: {
        pid: { type: 'integer', minimum: 5, maximum: 4194304 },
      },
      required: ['pid'],
    },
    async run(args) {
      const pid = Number(args?.pid);
      if (!Number.isInteger(pid) || pid < 5) return { ok: false, summary: 'некорректный PID', data: {} };
      const own = new Set((typeof keepPids === 'function' ? keepPids() : [process.pid]).map(Number));
      if (own.has(pid)) return { ok: false, summary: 'нельзя завершить собственный процесс Nox', data: {} };
      // Проверим имя процесса до остановки, чтобы защитить системные процессы Windows.
      const checkRes = await osProcesses.run({ limit: 50 });
      const target = checkRes.ok ? (checkRes.data.processes || []).find((p) => Number(p.pid) === pid) : null;
      if (target && PROTECTED_PROCS.has(String(target.name || '').toLowerCase())) {
        return { ok: false, summary: `процесс «${target.name}» системный — завершение запрещено`, data: {} };
      }
      const killed = await killProcessTree(pid);
      return {
        ok: killed,
        summary: killed ? `процесс PID ${pid}${target ? ` (${target.name})` : ''} завершён` : `не удалось завершить PID ${pid}`,
        data: { pid, name: target?.name || '' },
      };
    },
    async verify(args) {
      const pid = Number(args?.pid);
      try {
        process.kill(pid, 0);
        return { status: 'failed', evidence: `процесс PID ${pid} всё ещё работает` };
      } catch (err) {
        if (err && err.code === 'ESRCH') return { status: 'confirmed', evidence: `процесс PID ${pid} больше не существует` };
        return { status: 'unknown', evidence: `нет прав проверить PID ${pid}` };
      }
    },
  };

  // 9. fs_glob — быстрый поиск файлов по маске (T0, чистый Node.js)
  const fsGlob = {
    name: 'fs_glob',
    description: 'Найти файлы по шаблону имени (например "**/*.js", "*.pdf", "src/**/test*") в папке. Быстро, на Node.js без PowerShell.',
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', minLength: 1, maxLength: 200 },
        dir: { type: 'string', maxLength: 400 },
        limit: { type: 'integer', minimum: 1, maximum: MAX_GLOB_RESULTS },
      },
      required: ['pattern'],
    },
    async run(args, ctx = {}) {
      let root;
      try {
        root = resolveAllowedPath(args?.dir || '', { ...pathOpts(), mustExist: true, wantDir: true });
      } catch (err) {
        return { ok: false, summary: err.message, data: {} };
      }
      const pattern = String(args?.pattern || '*').trim();
      const limit = Math.max(1, Math.min(MAX_GLOB_RESULTS, Number(args?.limit) || 80));
      const hasSlash = pattern.includes('/') || pattern.includes('\\');
      const re = globToRegex(pattern);
      const matches = [];
      let truncated = false;

      const walk = (dir, relBase, depth) => {
        if (ctx.signal?.aborted || depth > 10 || matches.length >= limit) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
          if (ctx.signal?.aborted) return;
          if (matches.length >= limit) { truncated = true; return; }
          if (ent.isSymbolicLink()) continue;
          const name = ent.name;
          if (ent.isDirectory()) {
            if (SKIP_DIRS.has(name.toLowerCase()) || name.startsWith('.')) continue;
            const full = path.join(dir, name);
            if (denyDirs.some((d) => d && isWithinDir(d, full))) continue;
            walk(full, relBase ? `${relBase}/${name}` : name, depth + 1);
          } else if (ent.isFile()) {
            if (isEnvFile(name)) continue;
            const rel = relBase ? `${relBase}/${name}` : name;
            if (re.test(hasSlash ? rel : name)) matches.push(rel);
          }
        }
      };
      walk(root, '', 0);
      return {
        ok: true,
        summary: `найдено файлов: ${matches.length}${truncated ? ' (показана часть)' : ''}`,
        data: { dir: root, pattern, files: matches, truncated },
      };
    },
  };

  // 10. fs_grep — быстрый поиск текста/regex по файлам (T0, чистый Node.js)
  const fsGrep = {
    name: 'fs_grep',
    description: 'Поиск текста или регулярного выражения по файлам в папке с номерами строк (как grep/ripgrep в Codex). Пропускает бинарные файлы, node_modules и .env.',
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 300 },
        dir: { type: 'string', maxLength: 400 },
        glob: { type: 'string', maxLength: 120, description: 'Необязательная маска файлов (например "*.js")' },
        regex: { type: 'boolean' },
        case_sensitive: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_GREP_RESULTS },
      },
      required: ['query'],
    },
    async run(args, ctx = {}) {
      let root;
      try {
        root = resolveAllowedPath(args?.dir || '', { ...pathOpts(), mustExist: true, wantDir: true });
      } catch (err) {
        return { ok: false, summary: err.message, data: {} };
      }
      const query = String(args?.query || '');
      const limit = Math.max(1, Math.min(MAX_GREP_RESULTS, Number(args?.limit) || 30));
      const globRe = args?.glob ? globToRegex(args.glob) : null;
      const globHasSlash = Boolean(args?.glob && (args.glob.includes('/') || args.glob.includes('\\')));
      let matcher;
      if (args?.regex) {
        try { matcher = new RegExp(query, args?.case_sensitive ? '' : 'i'); }
        catch (err) { return { ok: false, summary: `некорректное регулярное выражение: ${err.message}`, data: {} }; }
      } else {
        const needle = args?.case_sensitive ? query : query.toLowerCase();
        matcher = { test: (line) => (args?.case_sensitive ? line : line.toLowerCase()).includes(needle) };
      }

      const hits = [];
      let scannedFiles = 0;
      let truncated = false;

      const walk = (dir, relBase, depth) => {
        if (ctx.signal?.aborted || depth > 10 || hits.length >= limit || scannedFiles >= MAX_GREP_FILES) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
          if (ctx.signal?.aborted) return;
          if (hits.length >= limit || scannedFiles >= MAX_GREP_FILES) { truncated = true; return; }
          if (ent.isSymbolicLink()) continue;
          const name = ent.name;
          if (ent.isDirectory()) {
            if (SKIP_DIRS.has(name.toLowerCase()) || name.startsWith('.')) continue;
            const full = path.join(dir, name);
            if (denyDirs.some((d) => d && isWithinDir(d, full))) continue;
            walk(full, relBase ? `${relBase}/${name}` : name, depth + 1);
          } else if (ent.isFile()) {
            if (isEnvFile(name)) continue;
            const rel = relBase ? `${relBase}/${name}` : name;
            if (globRe && !globRe.test(globHasSlash ? rel : name)) continue;
            const full = path.join(dir, name);
            let st;
            try { st = fs.statSync(full); } catch { continue; }
            if (st.size > MAX_GREP_FILE_BYTES) continue;
            scannedFiles += 1;
            let buf;
            try { buf = fs.readFileSync(full); } catch { continue; }
            if (isBinaryBuffer(buf)) continue;
            const lines = buf.toString('utf8').split(/\r?\n/);
            for (let idx = 0; idx < lines.length; idx += 1) {
              const line = lines[idx];
              if (!matcher.test(line)) continue;
              if (looksSecret(line)) continue;
              hits.push({ file: rel, line: idx + 1, text: maskSecretText(line.trim()).slice(0, 220) });
              if (hits.length >= limit) { truncated = true; return; }
            }
          }
        }
      };
      walk(root, '', 0);
      return {
        ok: true,
        summary: `совпадений: ${hits.length} (проверено файлов: ${scannedFiles})${truncated ? ', обрезано' : ''}`,
        data: { dir: root, query, hits, scannedFiles, truncated },
      };
    },
  };

  // 11. fs_read_lines — чтение диапазона строк любого текстового файла (T0)
  const fsReadLines = {
    name: 'fs_read_lines',
    description: 'Прочитать текстовый файл или исходный код с нумерацией строк (диапазон start_line..end_line, до 400 строк за вызов). Работает с любыми проектами в «Полном доступе».',
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 400 },
        start_line: { type: 'integer', minimum: 1 },
        end_line: { type: 'integer', minimum: 1 },
      },
      required: ['path'],
    },
    async run(args) {
      let abs;
      try {
        abs = resolveAllowedPath(args?.path, { ...pathOpts(), mustExist: true, wantDir: false });
      } catch (err) {
        return { ok: false, summary: err.message, data: {} };
      }
      const st = fs.statSync(abs);
      if (st.size > MAX_READ_FILE_BYTES) {
        return { ok: false, summary: `файл слишком большой (${Math.round(st.size / 1024)} КБ, лимит 2 МБ)`, data: {} };
      }
      const buf = fs.readFileSync(abs);
      if (isBinaryBuffer(buf)) return { ok: false, summary: 'это бинарный файл', data: {} };
      const allLines = buf.toString('utf8').split(/\r?\n/);
      const totalLines = allLines.length;
      const start = Math.max(1, Math.min(totalLines, Number(args?.start_line) || 1));
      const end = Math.max(start, Math.min(totalLines, Number(args?.end_line) || (start + 199), start + MAX_READ_LINES - 1));
      const numbered = allLines.slice(start - 1, end).map((l, i) => `${start + i}: ${maskSecretText(l)}`).join('\n');
      return {
        ok: true,
        summary: `${path.basename(abs)}: строки ${start}–${end} из ${totalLines}`,
        data: { path: abs, startLine: start, endLine: end, totalLines, content: numbered },
      };
    },
  };

  // 12. fs_edit — точная замена фрагмента в файле с атомарной записью и проверкой (T1)
  const fsEdit = {
    name: 'fs_edit',
    description: 'Точечно заменить точный фрагмент target на replacement в текстовом файле. Если совпадений 0 или больше одного (без replace_all: true), возвращает понятную ошибку. Атомарная запись + проверка.',
    risk: 'T1',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 400 },
        target: { type: 'string', minLength: 1, maxLength: 32000 },
        replacement: { type: 'string', maxLength: 32000 },
        replace_all: { type: 'boolean' },
      },
      required: ['path', 'target', 'replacement'],
    },
    async run(args) {
      let abs;
      try {
        abs = resolveAllowedPath(args?.path, { ...pathOpts(), mustExist: true, wantDir: false });
      } catch (err) {
        return { ok: false, summary: err.message, data: {} };
      }
      const target = String(args?.target || '');
      const replacement = String(args?.replacement ?? '');
      if (!target) return { ok: false, summary: 'пустой фрагмент target', data: {} };
      const raw = fs.readFileSync(abs, 'utf8');
      let count = 0;
      let idx = raw.indexOf(target);
      while (idx !== -1) {
        count += 1;
        idx = raw.indexOf(target, idx + target.length);
      }
      if (count === 0) return { ok: false, summary: 'точный фрагмент target не найден в файле', data: {} };
      if (count > 1 && !args?.replace_all) {
        return { ok: false, summary: `найдено ${count} совпадений target — уточните контекст или передайте replace_all: true`, data: {} };
      }
      const next = args?.replace_all ? raw.split(target).join(replacement) : raw.replace(target, replacement);
      const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, next, 'utf8');
      fs.renameSync(tmp, abs);
      return {
        ok: true,
        summary: `файл ${path.basename(abs)} обновлён (замен: ${args?.replace_all ? count : 1})`,
        data: { path: abs, replacements: args?.replace_all ? count : 1 },
      };
    },
    async verify(args, result) {
      const abs = result?.data?.path;
      if (!abs || !fs.existsSync(abs)) return { status: 'failed', evidence: 'файл не найден после правки' };
      const after = fs.readFileSync(abs, 'utf8');
      const replacement = String(args?.replacement ?? '');
      if (!replacement || after.includes(replacement)) {
        return { status: 'confirmed', evidence: `правка подтверждена в ${path.basename(abs)}` };
      }
      return { status: 'failed', evidence: 'новый фрагмент не найден после записи' };
    },
  };

  return [
    terminalExec, terminalStart, terminalRead, terminalWrite, terminalStop,
    osSysinfo, osProcesses, osKill,
    fsGlob, fsGrep, fsReadLines, fsEdit,
  ];
}

module.exports = {
  terminalTools,
  closeAllTerminalSessions,
  resolveAllowedPath,
  safeChildEnv,
  clipOutput,
  globToRegex,
};
