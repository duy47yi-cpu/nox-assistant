// Шаги для сценариев (команд по фразе): пауза, свернуть все окна, вернуть окна.
// Сочетания клавиш отправляем через keybd_event: SendKeys не умеет нажимать клавишу Win.
const { runPowerShell, probeProcess, pollUntil } = require('./system');
const { cannotVerify } = require('../agent/effects');
const { READ_SCRIPT: CLIPBOARD_READ } = require('./clipboard');
const { createReader, MAX_READ } = require('../voice/reader');
const fs = require('fs');
const path = require('path');

const MAX_WAIT_MS = 10000;

// Код PowerShell собирается из констант ниже, пользовательский текст в него не попадает.
const VK = { WIN: 0x5b, SHIFT: 0x10, D: 0x44, M: 0x4d };

function comboScript(keys) {
  const down = keys.map((k) => `[Nox.Keys]::keybd_event(${k}, 0, 0, [UIntPtr]::Zero)`);
  const up = [...keys].reverse().map((k) => `[Nox.Keys]::keybd_event(${k}, 0, 2, [UIntPtr]::Zero)`);
  return [
    '$sig = \'[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);\'',
    "if (-not ('Nox.Keys' -as [type])) { Add-Type -MemberDefinition $sig -Name Keys -Namespace Nox }",
    ...down,
    ...up,
  ].join('\n');
}

const WINDOW_EXCLUSION_ALIASES = {
  телеграм: ['telegram'],
  телеграмм: ['telegram'],
  тг: ['telegram'],
  telegram: ['telegram'],
  браузер: ['msedge', 'chrome', 'firefox', 'librewolf', 'opera', 'brave', 'yandex', 'browser', 'vivaldi'],
  browser: ['msedge', 'chrome', 'firefox', 'librewolf', 'opera', 'brave', 'yandex', 'browser', 'vivaldi'],
  хром: ['chrome'],
  эдж: ['msedge', 'edge'],
  файрфокс: ['firefox'],
  лиса: ['firefox'],
  либревольф: ['librewolf'],
  дискорд: ['discord'],
  стим: ['steam'],
  спотифай: ['spotify'],
  вскод: ['code'],
  код: ['code'],
  блокнот: ['notepad'],
  калькулятор: ['calculator', 'calc'],
  проводник: ['explorer'],
  нокс: ['nox', 'jarvis-desktop', 'electron'],
  nox: ['nox', 'jarvis-desktop', 'electron'],
  джарвис: ['nox', 'jarvis-desktop', 'electron'],
};

function expandExceptTokens(except) {
  const list = Array.isArray(except) ? except : (typeof except === 'string' && except.trim() ? [except] : []);
  const out = new Set();
  for (const raw of list) {
    const clean = String(raw || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\.exe$/i, '');
    if (!clean) continue;
    out.add(clean);
    const aliases = WINDOW_EXCLUSION_ALIASES[clean];
    if (aliases) {
      for (const a of aliases) out.add(a);
    }
  }
  return [...out];
}

// Свернуть все окна и вернуть их через оболочку Windows (COM Shell.Application). Не переключатель, как Win+D:
// повтор не возвращает окна обратно. Текст постоянный, пользовательских данных в нём нет.
const MINIMIZE_SCRIPT = '(New-Object -ComObject Shell.Application).MinimizeAll()';
const RESTORE_SCRIPT = '(New-Object -ComObject Shell.Application).UndoMinimizeALL()';
const MINIMIZE_WITH_CHECK = [
  "$ErrorActionPreference = 'Stop'",
  `$sig = '[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd); [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetWindowLong(IntPtr h, int index); [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);'`,
  "if (-not ('Nox.MinimizeWindows' -as [type])) { Add-Type -MemberDefinition $sig -Name MinimizeWindows -Namespace Nox }",
  // Своё окно Nox не сворачиваем: используем быстрый список PID (NOX_KEEP_PIDS) без медленного WMI,
  // а если список не передан — fallback по цепочке родителей через Win32_Process.
  '$self = 0; [void][int]::TryParse([string]$env:NOX_SELF_PID, [ref]$self)',
  '$keepSet = New-Object System.Collections.Generic.HashSet[int]',
  'if ($self -gt 0) { [void]$keepSet.Add($self) }',
  '[void]$keepSet.Add($PID)',
  '$hasKeepList = -not [string]::IsNullOrWhiteSpace([string]$env:NOX_KEEP_PIDS)',
  'if ($hasKeepList) {',
  '  foreach ($k in @($env:NOX_KEEP_PIDS -split "," | Where-Object { $_ })) { $n = 0; if ([int]::TryParse($k, [ref]$n) -and $n -gt 0) { [void]$keepSet.Add($n) } }',
  '}',
  '$parent = @{}',
  'if (-not $hasKeepList) { Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | ForEach-Object { $parent[[int]$_.ProcessId] = [int]$_.ParentProcessId } }',
  'function Test-OwnProcess($procId) { $cur = [int]$procId; if ($keepSet.Contains($cur)) { return $true }; if ($hasKeepList) { return $false }; for ($i = 0; $i -lt 30 -and $cur -gt 0; $i++) { if ($self -gt 0 -and $cur -eq $self) { return $true }; $cur = [int]$parent[$cur] }; return $false }',
  '$exceptTokens = @($env:NOX_EXCEPT -split "\\|" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | ForEach-Object { $_.ToLowerInvariant() })',
  'function Test-ExceptWindow($procName, $title) {',
  '  if ($exceptTokens.Count -eq 0) { return $false }',
  '  $pn = ([string]$procName).ToLowerInvariant()',
  '  $tt = ([string]$title).ToLowerInvariant()',
  '  foreach ($tok in $exceptTokens) { if ($pn -eq $tok -or $pn.Contains($tok) -or $tt.Contains($tok)) { return $true } }',
  '  return $false',
  '}',
  '$all = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | ForEach-Object {',
  '  $isOwn = (Test-OwnProcess $_.Id)',
  '  $isExcept = (-not $isOwn) -and (Test-ExceptWindow $_.ProcessName $_.MainWindowTitle)',
  '  [pscustomobject]@{ handle = $_.MainWindowHandle; own = $isOwn; except = $isExcept; name = [string]$_.ProcessName; title = [string]$_.MainWindowTitle }',
  '})',
  // Сначала берём дескрипторы окон, потом фильтруем: Where-Object не должен превращать их в логические значения.
  '$targets = @($all | Where-Object { $_.own -eq $false -and $_.except -eq $false } | ForEach-Object { $_.handle } | Where-Object {',
  '  $h = $_; $cloaked = 0',
  '  if ($h -eq [IntPtr]::Zero -or ![Nox.MinimizeWindows]::IsWindowVisible($h) -or [Nox.MinimizeWindows]::IsIconic($h)) { return $false }',
  '  [void][Nox.MinimizeWindows]::DwmGetWindowAttribute($h, 14, [ref]$cloaked, 4)',
  '  $cloaked -eq 0 -and ([Nox.MinimizeWindows]::GetWindowLong($h, -16) -band 0x20000) -ne 0',
  '} | Select-Object -Unique)',
  '$keptHandles = @($all | Where-Object { $_.except } | ForEach-Object { $_.handle } | Where-Object { $_ -ne [IntPtr]::Zero -and [Nox.MinimizeWindows]::IsWindow($_) } | Select-Object -Unique)',
  // Пробный режим: проверить сбор окон, ничего не сворачивая (используется в тесте).
  'if ($env:NOX_MINIMIZE_DRY -eq "1") { ConvertTo-Json -Compress -InputObject @{ checked = $targets.Count; open = 0; own = 0; ownOpen = 0; kept = $keptHandles.Count; dry = $true }; return }',
  '$ownHandles = @($all | Where-Object { $_.own } | ForEach-Object { $_.handle } | Where-Object { $_ -ne [IntPtr]::Zero -and [Nox.MinimizeWindows]::IsWindow($_) })',
  'if ($exceptTokens.Count -gt 0) {',
  '  foreach ($h in $targets) { [void][Nox.MinimizeWindows]::ShowWindow($h, 6) }',
  '} else {',
  `  ${MINIMIZE_SCRIPT}`,
  '  Start-Sleep -Milliseconds 80',
  '  for ($i = 0; $i -lt 12; $i++) {',
  '    $still = @($ownHandles | Where-Object { [Nox.MinimizeWindows]::IsWindow($_) -and [Nox.MinimizeWindows]::IsIconic($_) })',
  '    if ($still.Count -eq 0) { break }',
  '    foreach ($h in $still) { [void][Nox.MinimizeWindows]::ShowWindow($h, 9) }',
  '    Start-Sleep -Milliseconds 40',
  '  }',
  '}',
  '$open = @($targets)',
  'for ($i = 0; $i -lt 20 -and $open.Count -gt 0; $i++) {',
  '  $open = @($open | Where-Object { [Nox.MinimizeWindows]::IsWindow($_) -and ![Nox.MinimizeWindows]::IsIconic($_) })',
  '  if ($open.Count -eq 0) { break }',
  '  Start-Sleep -Milliseconds 40',
  '}',
  '$ownOpen = @($ownHandles | Where-Object { [Nox.MinimizeWindows]::IsWindow($_) -and [Nox.MinimizeWindows]::IsIconic($_) }).Count',
  'ConvertTo-Json -Compress -InputObject @{ checked = $targets.Count; open = $open.Count; own = $ownHandles.Count; ownOpen = $ownOpen; kept = $keptHandles.Count }',
].join('\n');

// Возврат окон с проверкой: считаем свёрнутые до и после команды, чтобы подтвердить эффект честно.
const RESTORE_WITH_CHECK = [
  "$ErrorActionPreference = 'Stop'",
  `$sig = '[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);'`,
  "if (-not ('Nox.RestoreWindows' -as [type])) { Add-Type -MemberDefinition $sig -Name RestoreWindows -Namespace Nox }",
  '$targets = @(Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $_.MainWindowHandle } | Where-Object { $h = $_; $h -ne [IntPtr]::Zero -and [Nox.RestoreWindows]::IsWindow($h) -and [Nox.RestoreWindows]::IsWindowVisible($h) -and [Nox.RestoreWindows]::IsIconic($h) } | Select-Object -Unique)',
  RESTORE_SCRIPT,
  '$left = @($targets)',
  'for ($i = 0; $i -lt 20 -and $left.Count -gt 0; $i++) {',
  '  $left = @($left | Where-Object { [Nox.RestoreWindows]::IsWindow($_) -and [Nox.RestoreWindows]::IsIconic($_) })',
  '  if ($left.Count -eq 0) { break }',
  '  Start-Sleep -Milliseconds 40',
  '}',
  'ConvertTo-Json -Compress -InputObject @{ before = $targets.Count; after = $left.Count }',
].join('\n');

// Пауза между шагами сценария: например, чтобы программа успела открыться.
function makeWaitTool() {
  return {
    name: 'wait',
    description: `Подождать указанное число миллисекунд (до ${MAX_WAIT_MS}). Нужно между шагами сценария, если программе нужно время.`,
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        ms: { type: 'integer', minimum: 0, maximum: MAX_WAIT_MS },
      },
      required: ['ms'],
    },
    async run(args, ctx = {}) {
      const ms = Number(args.ms);
      if (!Number.isInteger(ms) || ms < 0 || ms > MAX_WAIT_MS) {
        return { ok: false, summary: `пауза от 0 до ${MAX_WAIT_MS} мс`, data: {} };
      }
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        if (ctx && ctx.signal) {
          ctx.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        }
      });
      return { ok: !(ctx && ctx.signal && ctx.signal.aborted), summary: `пауза ${ms} мс`, data: {} };
    },
  };
}

// Произнести фразу голосом. Синтез и доступность облачной озвучки определяет main.js.
let speaker = null;
let speakerUnavailable = () => null;

function setSpeaker(fn, unavailable = () => null) {
  speaker = typeof fn === 'function' ? fn : null;
  speakerUnavailable = unavailable;
}

function desktopToolsFactory({ runner = runPowerShell, speak: customSpeaker = null, fsImpl = fs, keepPids = null } = {}) {
  const activeSpeaker = () => customSpeaker || speaker;
  const unavailable = () => customSpeaker ? null : speakerUnavailable();
  const wait = makeWaitTool();

  // Win+D: свернуть все окна (рабочий стол) или все окна, кроме перечисленных в except.
  const windowsMinimizeAll = {
    name: 'windows_minimize_all',
    description: 'Свернуть все окна (Win+D) или все окна, кроме перечисленных в except (например, ["Telegram"]). Своё окно Nox не сворачивает.',
    risk: 'T1',
    parameters: {
      type: 'object',
      properties: {
        except: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 80 }, maxItems: 10 },
      },
    },
    async run(args = {}, ctx = {}) {
      const rawExcept = Array.isArray(args && args.except) ? args.except.map((v) => String(v || '').trim()).filter(Boolean) : [];
      const tokens = expandExceptTokens(rawExcept);
      const env = { NOX_SELF_PID: String(process.pid) };
      if (typeof keepPids === 'function') {
        const list = [...new Set(keepPids().map(Number).filter((n) => Number.isInteger(n) && n > 0))];
        if (list.length) env.NOX_KEEP_PIDS = list.join(',');
      }
      if (tokens.length) env.NOX_EXCEPT = tokens.join('|');
      const res = await runner(MINIMIZE_WITH_CHECK, env, { signal: ctx.signal, timeoutMs: 15000 });
      const label = rawExcept.length ? `окна свёрнуты (кроме ${rawExcept.join(', ')})` : 'окна свёрнуты';
      return { ...res, summary: res.ok ? label : res.summary };
    },
    async verify(args = {}, result) {
      let probe = null;
      try { probe = JSON.parse(result.data.stdout); } catch { return { status: 'unknown', evidence: 'список окон после сворачивания не прочитан' }; }
      if (probe.open > 0) return { status: 'failed', evidence: `остались развёрнутые окна: ${probe.open}` };
      if (probe.ownOpen > 0) return { status: 'failed', evidence: 'своё окно Nox осталось свёрнутым' };
      const keptNote = probe.kept > 0 ? `, оставлены открытыми: ${probe.kept}` : '';
      if (!probe.checked) return { status: 'confirmed', evidence: `подходящих открытых окон не было${keptNote}` };
      return { status: 'confirmed', evidence: `свёрнуты окна: ${probe.checked}${probe.own ? `, своё окно не тронуто: ${probe.own}` : ''}${keptNote}` };
    },
  };

  // Win+Shift+M: вернуть свёрнутые окна.
  const windowsRestoreAll = {
    name: 'windows_restore_all',
    description: 'Вернуть все свёрнутые окна (Win+Shift+M).',
    risk: 'T1',
    parameters: { type: 'object', properties: {} },
    async run(args, ctx = {}) {
      const res = await runner(RESTORE_WITH_CHECK, {}, { signal: ctx.signal, timeoutMs: 15000 });
      return { ...res, summary: res.ok ? 'окна возвращены' : res.summary };
    },
    async verify(_args, result) {
      let probe = null;
      try { probe = JSON.parse(result.data.stdout); } catch { return { status: 'unknown', evidence: 'список окон после возврата не прочитан' }; }
      if (!probe || !Number.isFinite(probe.before) || !Number.isFinite(probe.after)) return { status: 'unknown', evidence: 'счётчики окон не получены' };
      if (probe.before === 0) return { status: 'confirmed', evidence: 'свёрнутых окон не было' };
      if (probe.after === 0) return { status: 'confirmed', evidence: `возвращено окон: ${probe.before}` };
      if (probe.after < probe.before) return { status: 'confirmed', evidence: `возвращено ${probe.before - probe.after} из ${probe.before}, остальные не поднялись` };
      return { status: 'failed', evidence: `окна не вернулись: свёрнутых ${probe.after} из ${probe.before}` };
    },
  };

  // Выключение монитора: WM_SYSCOMMAND с SC_MONITORPOWER, значение 2 — выключить. Монитор включается движением мыши.
  const monitorOff = {
    name: 'monitor_off',
    description: 'Выключить экран (монитор). Компьютер не выключается, экран гаснет; включается движением мыши.',
    risk: 'T1',
    parameters: { type: 'object', properties: {} },
    async run(args, ctx = {}) {
      const script = [
        '$sig = \'[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, UIntPtr wParam, IntPtr lParam);\'',
        "if (-not ('Nox.Monitor' -as [type])) { Add-Type -MemberDefinition $sig -Name Monitor -Namespace Nox }",
        // PostMessage, а не SendMessage: вызов не блокирует поток, стоп остаётся отзывчивым.
        '[Nox.Monitor]::PostMessage([IntPtr]0xffff, 0x0112, [UIntPtr]0xF170, [IntPtr]2) | Out-Null',
      ].join('\n');
      const res = await runner(script, {}, { signal: ctx.signal, timeoutMs: 15000 });
      return { ...res, summary: res.ok ? 'экран выключен' : res.summary };
    },
    verify: cannotVerify('состояние монитора Windows не сообщает'),
  };

  // Закрыть программу по имени процесса, мягко: окно получает команду закрыться, как по крестику.
  // Несохранённое сохранит сама программа или спросит; принудительного завершения нет.
  const appClose = {
    name: 'app_close',
    description: 'Закрыть программу по имени процесса (например, Steam, chrome). Закрывает окна мягко, как по крестику; принудительно не убивает.',
    risk: 'T2',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 80 },
      },
      required: ['name'],
    },
    async run(args, ctx = {}) {
      const name = String(args.name || '').trim().replace(/\.exe$/i, '');
      if (!/^[\w .()-]{1,80}$/.test(name)) return { ok: false, summary: 'некорректное имя процесса', data: {} };
      const script = [
        '$procs = Get-Process -Name $env:JARVIS_PROC -ErrorAction SilentlyContinue',
        'if (-not $procs) { Write-Output "none"; return }',
        'foreach ($p in $procs) { [void]$p.CloseMainWindow() }',
        'Write-Output "closed"',
      ].join('\n');
      const res = await runner(script, { JARVIS_PROC: name }, { signal: ctx.signal, timeoutMs: 15000 });
      if (!res.ok) return { ...res, summary: res.summary };
      const out = String((res.data && res.data.stdout) || '').trim();
      return { ok: true, summary: out === 'closed' ? `закрываю: ${name}` : `${name} не запущена`, data: { process: name } };
    },
    // Закрытие мягкое, программа может спросить о сохранении или уйти в трей: ждём, пока процесс исчезнет.
    async verify(args, result, ctx = {}) {
      const proc = result.data && result.data.process;
      if (!proc) return { status: 'unknown', evidence: 'не знаю имя процесса' };
      const probe = ctx.probeProcess || ((p) => probeProcess(p, { signal: ctx.signal, runner }));
      let last = null;
      const gone = await pollUntil(async () => { last = await probe(proc); return last === false; }, { timeoutMs: ctx.pollTimeoutMs || 5000, signal: ctx.signal });
      if (gone) return { status: 'confirmed', evidence: `процесса ${proc} нет` };
      if (last === true) return { status: 'failed', evidence: `процесс ${proc} ещё работает: программа могла спросить о сохранении или уйти в трей` };
      return { status: 'unknown', evidence: 'не удалось опросить процессы' };
    },
  };

  const speak = {
    name: 'speak',
    description: 'Сказать фразу вслух голосом ассистента (например, «Спокойной ночи»). Короткие фразы, до 300 символов.',
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 300 },
      },
      required: ['text'],
    },
    async run(args, ctx = {}) {
      const text = String(args.text || '').trim();
      if (!text) return { ok: false, summary: 'пустая фраза', data: {} };
      const say = activeSpeaker();
      const reason = unavailable();
      if (reason || !say) return { ok: false, summary: reason || 'голос не подключён', data: {} };
      try {
        await say(text, ctx.signal);
        return { ok: true, summary: 'сказано', data: {} };
      } catch (err) {
        return { ok: false, summary: `голос: ${err.message}`, data: {} };
      }
    },
    verify: cannotVerify('синтез отработал, но услышан ли звук, узнать нельзя'),
  };

  // Выключение компьютера: отдельный инструмент, а не общая команда PowerShell. Задержка в секундах (0 — сразу).
  // Уровень T3 — необратимо. По решению владельца (31.10.2026) в режиме «Спрашивать» не спрашивается.
  const pcShutdown = {
    name: 'pc_shutdown',
    description: 'Выключить компьютер. delay_seconds — через сколько секунд (0–600, по умолчанию 0). Необратимо.',
    risk: 'T3',
    parameters: {
      type: 'object',
      properties: {
        delay_seconds: { type: 'integer', minimum: 0, maximum: 600 },
      },
    },
    async run(args, ctx = {}) {
      const raw = args.delay_seconds === undefined ? 0 : Number(args.delay_seconds);
      if (!Number.isInteger(raw) || raw < 0 || raw > 600) {
        return { ok: false, summary: 'задержка от 0 до 600 секунд', data: {} };
      }
      const res = await runner('shutdown.exe /s /t $env:JARVIS_DELAY', { JARVIS_DELAY: String(raw) }, { signal: ctx.signal, timeoutMs: 15000 });
      return { ...res, summary: res.ok ? `выключение через ${raw} с` : res.summary };
    },
    verify: cannotVerify('система приняла команду, само выключение после него не проверить'),
  };

  let localReader = null;
  const activeReader = () => {
    if (!customSpeaker) return getReader();
    if (!localReader) {
      localReader = createReader({ speak: (text, signal) => customSpeaker(text, signal) });
    }
    return localReader;
  };

  const readClipboardAloud = createReadClipboardAloud({
    runner,
    activeSpeaker,
    unavailable,
    fsImpl,
    readerProvider: activeReader,
  });

  return [wait, windowsMinimizeAll, windowsRestoreAll, monitorOff, appClose, speak, pcShutdown, readClipboardAloud];
}

// Чтение вслух: буфер обмена (текст, который владелец скопировал). Длинный текст режем по предложениям:
// голос говорит короткими кусками, а не одним куском на минуту. Больше READ_LIMIT символов не читаем.
const READ_CHUNK = 220;
const READ_LIMIT = 1500;

// Отдельный кусок старого деления: им пользуются сценарии команд, трогать его не нужно.
function splitForSpeech(text) {
  let rest = String(text || '').replace(/\s+/g, ' ').trim().slice(0, READ_LIMIT);
  const parts = [];
  while (rest) {
    if (rest.length <= READ_CHUNK) { parts.push(rest); break; }
    let cut = rest.lastIndexOf('. ', READ_CHUNK);
    if (cut < 80) cut = rest.lastIndexOf(' ', READ_CHUNK);
    if (cut <= 0) cut = READ_CHUNK;
    parts.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  return parts.filter(Boolean);
}

// Говорит куски по очереди; остановка — через signal (кнопка «Стоп» или аварийный стоп).
async function speakChunks(parts, say, signal) {
  for (const part of parts) {
    if (signal && signal.aborted) break;
    await say(part, signal);
  }
}

// Выделенный текст: UIA TextPattern того элемента, где стоит курсор. Буфер обмена не трогаем —
// копирование затёрло бы то, что владелец там держит.
const SELECTION_SCRIPT = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  'Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes',
  'try {',
  '  $el = [System.Windows.Automation.AutomationElement]::FocusedElement',
  '  if ($el) {',
  '    $tp = $el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)',
  '    if ($tp) { $sel = $tp.GetSelection(); if ($sel -and $sel.Count -gt 0) { $t = ($sel | ForEach-Object { $_.GetText(-1) }) -join "`n"; [Console]::Out.Write($t) } }',
  '  }',
  '} catch { }',
].join('\n');

// Документ .docx — это zip с word/document.xml. Достаём XML и превращаем в текст в Node.
const DOCX_XML_SCRIPT = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.IO.Compression.FileSystem',
  'try {',
  '  $zip = [System.IO.Compression.ZipFile]::OpenRead($env:JARVIS_DOC)',
  '  try {',
  '    $entry = $zip.GetEntry("word/document.xml")',
  '    if ($entry) { $reader = New-Object System.IO.StreamReader($entry.Open()); [Console]::Out.Write($reader.ReadToEnd()) }',
  '  } finally { $zip.Dispose() }',
  '} catch { }',
].join('\n');

// Что читаем файлом: обычный текст и html как есть, docx — через xml. Прочее честно не читаем.
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.csv', '.log', '.ini', '.cfg', '.yml', '.yaml', '.js', '.ts', '.py', '.ps1', '.sh', '.xml', '.sql']);
const HTML_EXT = new Set(['.html', '.htm']);
const DOC_EXT = new Set(['.docx']);
const FILE_BYTES_MAX = 4 * 1024 * 1024;

// Текст из html: без скриптов, стилей и разметки. Сущности — самые частые.
function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

// Текст из word/document.xml: абзац — перевод строки, остальные теги прочь.
function docxXmlToText(xml) {
  return String(xml || '')
    .replace(/<w:p[ >]/g, '\n<w:p ')
    .replace(/<w:tab\/>/g, ' ')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// Файл в текст: только поддерживаемые расширения, только обычный файл, не больше FILE_BYTES_MAX.
async function readDocumentText(file, { signal, runner = runPowerShell, fsImpl = fs } = {}) {
  const ext = path.extname(String(file)).toLowerCase();
  const name = path.basename(String(file));
  if (/^\.env/i.test(name)) return { ok: false, summary: 'файлы .env я не читаю' };
  if (!TEXT_EXT.has(ext) && !HTML_EXT.has(ext) && !DOC_EXT.has(ext)) {
    return { ok: false, summary: `такой файл вслух не читаю (${ext || 'без расширения'}): поддерживаю текст, html и docx` };
  }
  let stat = null;
  try {
    stat = fsImpl.statSync(file);
  } catch {
    return { ok: false, summary: 'файл не найден' };
  }
  if (!stat.isFile()) return { ok: false, summary: 'это не файл' };
  if (stat.size > FILE_BYTES_MAX) return { ok: false, summary: 'файл слишком большой для чтения вслух' };
  if (DOC_EXT.has(ext)) {
    const res = await runner(DOCX_XML_SCRIPT, { JARVIS_DOC: file }, { signal, timeoutMs: 20000 });
    if (!res.ok) return { ok: false, summary: res.summary };
    const text = docxXmlToText((res.data && res.data.stdout) || '');
    if (!text.trim()) return { ok: false, summary: 'в документе нет текста' };
    return { ok: true, text };
  }
  let raw = '';
  try {
    raw = fsImpl.readFileSync(file, 'utf8');
  } catch (err) {
    return { ok: false, summary: `не смог прочитать файл: ${err.message}` };
  }
  raw = raw.replace(/^\uFEFF/, '');
  const text = HTML_EXT.has(ext) ? htmlToText(raw) : raw;
  if (!text.trim()) return { ok: false, summary: 'в файле нет текста' };
  return { ok: true, text };
}

// Голос для чтения вслух подключается после сборки инструментов. Доступность проверяем перед каждым куском.
let reader = null;
function getReader() {
  if (!reader) {
    reader = createReader({
      speak: (text, signal) => {
        if (!speaker) throw new Error('голос не подключён');
        return speaker(text, signal);
      },
    });
  }
  return reader;
}

// Короткий и честный рассказ о том, где чтение: «3 из 12», «дальше не читаю» и так далее.
function readerSummary(snapshot) {
  const at = `${Math.min(snapshot.index + (snapshot.state === 'done' ? 0 : 1), snapshot.total)} из ${snapshot.total}`;
  switch (snapshot.state) {
    case 'playing': return `читаю: ${at}${snapshot.label ? ` (${snapshot.label})` : ''}`;
    case 'paused': return `пауза на ${at}`;
    case 'stopped': return `остановлено на ${at}`;
    case 'done': return `дочитано: ${snapshot.total} из ${snapshot.total}`;
    case 'error': return `чтение прервалось на ${at}: ${snapshot.error || 'голос не ответил'}`;
    default: return 'сейчас ничего не читаю';
  }
}

const READ_ACTIONS = ['start', 'pause', 'resume', 'stop', 'status'];
const READ_SOURCES = ['clipboard', 'selection', 'file'];

function createReadClipboardAloud({
  runner = runPowerShell,
  activeSpeaker = () => speaker,
  unavailable = () => speakerUnavailable(),
  fsImpl = fs,
  readerProvider = getReader,
} = {}) {
  return {
    name: 'read_clipboard_aloud',
    description: `Прочитать вслух облачным голосом, если включена озвучка: из буфера обмена, выделенное сейчас или файл (txt, md, html, docx, json, csv, log). Читаю по предложениям в фоне, до ${MAX_READ} символов. Управление: action "pause" — пауза, "resume" — продолжить с того же места, "stop" — остановить, "status" — где сейчас. Для файла укажи path.`,
    risk: 'T1',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: READ_ACTIONS, description: 'start (по умолчанию), pause, resume, stop, status' },
        source: { type: 'string', enum: READ_SOURCES, description: 'clipboard (по умолчанию), selection или file' },
        path: { type: 'string', description: 'путь к файлу, когда source = file' },
      },
    },
    async run(args = {}, ctx = {}) {
      const action = String(args.action || 'start');
      if (!READ_ACTIONS.includes(action)) return { ok: false, summary: `не знаю действие «${action}»`, data: {} };
      const book = readerProvider();
      if (action === 'status') return { ok: true, summary: readerSummary(book.snapshot()), data: book.snapshot() };
      if (action === 'pause' || action === 'resume' || action === 'stop') {
        const before = book.snapshot();
        const reason = action === 'resume' && before.state === 'paused' ? unavailable() : null;
        if (reason) return { ok: false, summary: reason, data: before };
        const after = action === 'pause' ? book.pause() : action === 'resume' ? book.resume() : book.stop();
        // Ничего не делали — так и говорим, без выдумки.
        if (before.state === after.state) return { ok: true, summary: readerSummary(after), data: after };
        return { ok: true, summary: readerSummary(after), data: after };
      }

      const source = String(args.source || 'clipboard');
      if (!READ_SOURCES.includes(source)) return { ok: false, summary: `не знаю источник «${source}»`, data: {} };
      const reason = unavailable();
      if (reason || !activeSpeaker()) return { ok: false, summary: reason || 'голос не подключён', data: {} };

      let text = '';
      let label = null;
      if (source === 'file') {
        const file = String(args.path || '').trim();
        if (!file) return { ok: false, summary: 'не указан файл', data: {} };
        const doc = await readDocumentText(file, { signal: ctx.signal, runner, fsImpl });
        if (!doc.ok) return { ok: false, summary: doc.summary, data: {} };
        text = doc.text;
        label = path.basename(file);
      } else if (source === 'selection') {
        const res = await runner(SELECTION_SCRIPT, {}, { signal: ctx.signal, timeoutMs: 15000 });
        if (!res.ok) return { ok: false, summary: res.summary, data: {} };
        text = String((res.data && res.data.stdout) || '').trim();
        if (!text) return { ok: false, summary: 'выделенного текста не видно: выделите фрагмент и попросите снова', data: {} };
        label = 'выделенное';
      } else {
        const res = await runner(CLIPBOARD_READ, {}, { signal: ctx.signal, timeoutMs: 10000 });
        if (!res.ok) return { ok: false, summary: res.summary, data: {} };
        text = String((res.data && res.data.stdout) || '').trim();
        if (!text) return { ok: false, summary: 'буфер пуст: скопируйте текст и попросите снова', data: {} };
        label = 'буфер обмена';
      }

      const afterRead = unavailable();
      if (afterRead) return { ok: false, summary: afterRead, data: {} };
      const started = book.start(text, { label });
      if (!started.total) return { ok: false, summary: 'нечего читать: текста нет', data: started };
      // Чтение идёт в фоне: ход не занимается на минуты, пауза и стоп приходят следующим поручением.
      return {
        ok: true,
        summary: `${readerSummary(started)}${started.truncated ? `, дальше не читаю (всего ${started.chars} символов)` : ''}`,
        data: started,
      };
    },
    verify: cannotVerify('голос отработал, но услышан ли звук, узнать нельзя'),
  };
}

const desktopTools = desktopToolsFactory();

// Чтение вслух нужно и снаружи инструментов: окно и аварийный стоп спрашивают, читает ли Джарвис,
// и могут остановить чтение, не дожидаясь нового поручения.
function readAloudBusy() {
  return Boolean(reader && reader.busy);
}

function stopReading() {
  if (reader) reader.stop();
}

module.exports = {
  desktopTools,
  desktopToolsFactory,
  expandExceptTokens,
  comboScript,
  setSpeaker,
  MAX_WAIT_MS,
  MINIMIZE_SCRIPT,
  RESTORE_SCRIPT,
  splitForSpeech,
  speakChunks,
  READ_LIMIT,
  READ_CHUNK,
  getReader,
  readAloudBusy,
  stopReading,
  readDocumentText,
  htmlToText,
  docxXmlToText,
  SELECTION_SCRIPT,
  DOCX_XML_SCRIPT,
  FILE_BYTES_MAX,
  TEXT_EXT,
  HTML_EXT,
  DOC_EXT,
};
