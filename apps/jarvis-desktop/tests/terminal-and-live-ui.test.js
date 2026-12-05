'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { terminalTools, closeAllTerminalSessions, safeChildEnv, clipOutput } = require('../src/tools/terminal');
const { decide, isPayment, isInstall, isPowerOff, isShellDeletion, isOneShot } = require('../src/policy/modes');
const { excludedFromAutonomy, autonomousTools } = require('../src/tools/profiles');
const { remoteAllowed } = require('../src/telegram/policy');
const { visibleTools, groupOf } = require('../src/tools/groups');
const { screenTools, CAPTURE_SCRIPT } = require('../src/tools/screen');
const { Agent } = require('../src/agent/loop');
const { formatLiveWorkSummary } = require('../renderer/aether/store');
const { READ_ONLY_STATUS_ACTIONS } = require('../src/agent/chat-reply');

function makeSandbox(t, { full = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-term-test-'));
  const ws = path.join(dir, 'workspace');
  const deny = path.join(dir, 'data');
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(deny, { recursive: true });
  fs.writeFileSync(path.join(ws, 'hello.txt'), 'line1\nline2 привет\nline3 target\n', 'utf8');
  fs.writeFileSync(path.join(ws, '.env'), 'SECRET_KEY=supersecretvalue123456\n', 'utf8');
  fs.writeFileSync(path.join(deny, 'settings.json'), '{"secret":"no"}', 'utf8');
  t.after(async () => {
    await closeAllTerminalSessions();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const list = terminalTools({
    workspace: ws,
    denyDirs: [deny],
    isUnrestricted: () => full,
    keepPids: () => [process.pid],
  });
  const byName = Object.fromEntries(list.map((tool) => [tool.name, tool]));
  return { dir, ws, deny, list, byName };
}

test('terminal_exec: PowerShell и CMD с UTF-8, кодом выхода, verify и фильтрацией секретов из env', async (t) => {
  const { byName } = makeSandbox(t);
  const env = safeChildEnv({ PATH: 'C:\\Windows', NOX_BRAIN_KEY: 'secret-1', DEEPSEEK_API_KEY: 'secret-2', SAFE_VAR: 'ok' });
  assert.equal(env.NOX_BRAIN_KEY, undefined);
  assert.equal(env.DEEPSEEK_API_KEY, undefined);
  assert.equal(env.SAFE_VAR, 'ok');

  const okRes = await byName.terminal_exec.run({ command: 'Write-Output "привет-терминал"' });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.data.exitCode, 0);
  assert.match(okRes.data.stdout, /привет-терминал/);
  assert.equal((await byName.terminal_exec.verify({}, okRes)).status, 'confirmed');

  const cmdRes = await byName.terminal_exec.run({ command: 'echo cmd-ok && exit /b 3', shell: 'cmd' });
  assert.equal(cmdRes.ok, false);
  assert.equal(cmdRes.data.exitCode, 3);
  assert.match(cmdRes.data.stdout, /cmd-ok/);
  assert.equal((await byName.terminal_exec.verify({}, cmdRes)).status, 'failed');

  assert.match(clipOutput('a'.repeat(500), 120), /пропущено/);
});

test('terminal_start / read / write / stop: живая интерактивная сессия и чистое завершение', async (t) => {
  const { byName } = makeSandbox(t);
  const started = await byName.terminal_start.run({
    command: 'node -e "process.stdout.write(\'READY\\n\'); process.stdin.on(\'data\', d => process.stdout.write(\'ECHO:\' + d.toString())); setInterval(() => {}, 10000);"',
    shell: 'cmd',
    yield_ms: 1200,
  });
  assert.equal(started.ok, true);
  assert.equal(started.data.status, 'running');
  const sessionId = started.data.sessionId;
  assert.ok(sessionId);
  let ready = started.data.output;
  if (!ready.includes('READY')) {
    const next = await byName.terminal_read.run({ session_id: sessionId, wait_ms: 10000 });
    assert.equal(next.ok, true);
    ready += next.data.output;
  }
  assert.match(ready, /READY/);

  const listRes = await byName.terminal_read.run({});
  assert.equal(listRes.ok, true);
  assert.ok(listRes.data.sessions.some((s) => s.sessionId === sessionId));

  const wrote = await byName.terminal_write.run({ session_id: sessionId, input: 'ping\n', wait_ms: 5000 });
  assert.equal(wrote.ok, true);
  assert.match(wrote.data.output, /ECHO:ping/);

  const stopped = await byName.terminal_stop.run({ session_id: sessionId });
  assert.equal(stopped.ok, true);
  const ver = await byName.terminal_stop.verify({}, stopped);
  assert.equal(ver.status, 'confirmed');
});

test('os_sysinfo, os_processes и защита os_kill от собственного PID', async (t) => {
  const { byName } = makeSandbox(t);
  const info = await byName.os_sysinfo.run({});
  assert.equal(info.ok, true);
  assert.ok(info.data.cores >= 1);
  assert.ok(info.data.ram.totalMb > 0);

  const procs = await byName.os_processes.run({ filter: 'node', limit: 10 });
  assert.equal(procs.ok, true);
  assert.ok(Array.isArray(procs.data.processes));
  assert.ok(procs.data.processes.length >= 1);

  const killSelf = await byName.os_kill.run({ pid: process.pid });
  assert.equal(killSelf.ok, false);
  assert.match(killSelf.summary, /Nox|Джарвис|собств/i);
});

test('fs_glob, fs_grep, fs_read_lines, fs_edit: поиск, точечная правка, verify и блок .env/data', async (t) => {
  const { byName, deny } = makeSandbox(t);
  const globRes = await byName.fs_glob.run({ pattern: '*' });
  assert.equal(globRes.ok, true);
  assert.ok(globRes.data.files.includes('hello.txt'));
  assert.ok(!globRes.data.files.includes('.env'), '.env не должен попадать в fs_glob');

  const grepRes = await byName.fs_grep.run({ query: 'привет' });
  assert.equal(grepRes.ok, true);
  assert.equal(grepRes.data.hits.length, 1);
  assert.equal(grepRes.data.hits[0].file, 'hello.txt');
  assert.equal(grepRes.data.hits[0].line, 2);

  const grepSecret = await byName.fs_grep.run({ query: 'supersecretvalue' });
  assert.equal(grepSecret.data.hits.length, 0, '.env закрыт для fs_grep');

  const readEnv = await byName.fs_read_lines.run({ path: '.env' });
  assert.equal(readEnv.ok, false);

  const readDeny = await byName.fs_read_lines.run({ path: path.join(deny, 'settings.json') });
  assert.equal(readDeny.ok, false);

  const readOk = await byName.fs_read_lines.run({ path: 'hello.txt', start_line: 2, end_line: 3 });
  assert.equal(readOk.ok, true);
  assert.match(readOk.data.content, /2: line2 привет/);

  const editOk = await byName.fs_edit.run({ path: 'hello.txt', target: 'line3 target', replacement: 'line3 updated' });
  assert.equal(editOk.ok, true);
  const editVer = await byName.fs_edit.verify({ path: 'hello.txt', replacement: 'line3 updated' }, editOk);
  assert.equal(editVer.status, 'confirmed');
});

test('безопасность харнеса: автономия, Telegram, политика modes.js, группы и read-only статус', () => {
  for (const name of ['terminal_exec', 'terminal_start', 'terminal_read', 'terminal_write', 'terminal_stop', 'os_sysinfo', 'os_processes', 'os_kill', 'fs_glob', 'fs_grep', 'fs_read_lines', 'fs_edit']) {
    assert.equal(excludedFromAutonomy(name), true, `${name} не должен попадать в автономный набор`);
  }
  assert.deepEqual(autonomousTools([{ name: 'terminal_exec' }, { name: 'fs_edit' }, { name: 'web_search' }]).map((t) => t.name), ['web_search']);

  assert.equal(remoteAllowed({ name: 'terminal_exec', risk: 'T1' }), false);
  assert.equal(remoteAllowed({ name: 'os_kill', risk: 'T1' }), false);
  assert.equal(remoteAllowed({ name: 'fs_edit', risk: 'T1' }), false);
  assert.equal(remoteAllowed({ name: 'os_sysinfo', risk: 'T0' }), true);

  assert.equal(isPayment({ name: 'terminal_exec', args: { command: 'curl https://api.stripe.com/v1/charges' } }), true);
  assert.equal(decide({ mode: 'full', name: 'terminal_exec', risk: 'T2', args: { command: 'stripe checkout' } }), 'deny');
  assert.equal(isInstall({ name: 'terminal_exec', args: { command: 'winget install Git.Git' } }), true);
  assert.equal(isPowerOff({ name: 'terminal_exec', args: { command: 'shutdown /r /t 0' } }), true);
  assert.equal(isShellDeletion({ name: 'terminal_exec', args: { command: 'Remove-Item notes.txt' } }), true);
  assert.equal(isOneShot('os_kill'), true);
  assert.equal(decide({ mode: 'auto', name: 'terminal_exec', risk: 'T2', args: { command: 'git status' } }), 'ask');
  assert.equal(decide({ mode: 'full', name: 'terminal_exec', risk: 'T2', args: { command: 'git status' } }), 'allow');
  assert.equal(decide({ mode: 'full', name: 'fs_edit', risk: 'T1', args: { path: 'a.js' }, browserTainted: true }), 'ask');

  assert.equal(groupOf('terminal_exec'), 'terminal');
  assert.equal(groupOf('os_sysinfo'), 'terminal');
  assert.equal(groupOf('fs_grep'), 'terminal');
  const sample = [{ name: 'web_search' }, { name: 'terminal_exec' }, { name: 'os_sysinfo' }, { name: 'fs_grep' }];
  assert.deepEqual(visibleTools(sample, [{ role: 'user', content: 'какая погода?' }]).map((t) => t.name), ['web_search']);
  assert.ok(visibleTools(sample, [{ role: 'user', content: 'проверь git status и процессы в терминале' }]).some((t) => t.name === 'terminal_exec'));

  for (const ro of ['terminal_read', 'os_sysinfo', 'os_processes', 'fs_glob', 'fs_grep', 'fs_read_lines']) {
    assert.equal(READ_ONLY_STATUS_ACTIONS.has(ro), true);
  }
});

test('screen_look поддерживает второй монитор и all через JARVIS_DISPLAY', async () => {
  assert.match(CAPTURE_SCRIPT, /JARVIS_DISPLAY/);
  assert.match(CAPTURE_SCRIPT, /AllScreens/);
  assert.match(CAPTURE_SCRIPT, /VirtualScreen/);

  let seenEnv = null;
  const [look] = screenTools({
    allowed: () => true,
    capture: async (_script, env) => {
      seenEnv = env;
      fs.writeFileSync(env.JARVIS_SHOT, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      return { ok: true, data: { stdout: JSON.stringify({ status: 'ok', front: 'Firefox', target: 'Firefox', x: 1920, y: 0, w: 1920, h: 1080, restored: false, displays: 2, display: '2' }) } };
    },
  });
  const res = await look.run({ display: '2' });
  assert.equal(res.ok, true);
  assert.equal(seenEnv.JARVIS_DISPLAY, '2');
  assert.equal(res.data.displays, 2);
  assert.equal(res.data.display, '2');
  assert.match(res.summary, /монитор 2/);

  const bad = await look.run({ display: 'invalid-monitor' });
  assert.equal(bad.ok, false);
});

test('loop.js отправляет преамбулу модели в чат перед tool_calls даже без стриминга', async () => {
  const events = [];
  let round = 0;
  const brain = {
    async chat() {
      round += 1;
      if (round === 1) {
        return {
          content: 'Сейчас поищу, где купить игру.',
          toolCalls: [{ id: 'c1', name: 'web_search', args: { query: 'gta 6' } }],
        };
      }
      return { content: 'Нашёл варианты.', toolCalls: [] };
    },
  };
  const tool = { name: 'web_search', risk: 'T0', description: '', parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true, summary: 'найдено', data: {} }) };
  const agent = new Agent({
    brain,
    tools: { list: () => [tool], get: (n) => (n === 'web_search' ? tool : null) },
    journal: { append() {} },
    emit: (ev) => events.push(ev),
    mode: 'full',
    systemPrompt: 'тест',
  });
  await agent.run('где купить гта 6?');
  const textEvents = events.filter((e) => e.type === 'text').map((e) => e.delta);
  assert.ok(textEvents.some((d) => d.includes('Сейчас поищу, где купить игру.')), 'преамбула должна прийти в окно до tool_start');
  const firstTextIdx = events.findIndex((e) => e.type === 'text');
  const firstToolIdx = events.findIndex((e) => e.type === 'tool_start');
  assert.ok(firstTextIdx >= 0 && firstTextIdx < firstToolIdx, 'преамбула идёт раньше tool_start');
});

test('formatLiveWorkSummary: счётчик сайтов при поиске и «Работаю…» после шагов', () => {
  assert.equal(formatLiveWorkSummary({
    trackerState: 'searching',
    currentAction: { tool: 'web_search', status: 'running', title: 'Поиск в интернете' },
    sourceCount: 1,
    pendingApprovalCount: 0,
  }), 'Поиск на 1 сайте…');
  assert.equal(formatLiveWorkSummary({
    trackerState: 'searching',
    currentAction: { tool: 'web_research', status: 'running', title: 'Сбор и чтение источников' },
    sourceCount: 30,
    pendingApprovalCount: 0,
  }), 'Поиск на 30 сайтах…');
  assert.equal(formatLiveWorkSummary({
    trackerState: 'thinking',
    currentAction: { tool: 'web_search', status: 'done', title: 'Поиск в интернете' },
    hasActions: true,
    pendingApprovalCount: 0,
  }), 'Работаю…');
});
