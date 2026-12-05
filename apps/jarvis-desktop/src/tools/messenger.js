'use strict';

// Модульная отправка сообщений: сначала Telegram Desktop, далее расширяется через MCP и другие каналы.
// Безопасность: никогда не угадывает получателя при неоднозначности («моему другу»),
// всегда требует подтверждения получателя и содержимого перед отправкой и защищает от дублей.

const fs = require('node:fs');
const path = require('node:path');
const { runPowerShell } = require('./system');
const { maskSecretText } = require('../memory/secrets');

const VAGUE_RECIPIENT_RE = /^(?:мо(?:й|его|ему|я|ей|ю|и|им)\s+)?(?:друг[ауе]?|подруг[аеуи]|коллег[аеуи]|брат[ауе]?|сестр[аеуы]|мам[аеуы]|пап[аеуы]|жен[аеуы]|муж[ауе]?|начальник[ауе]?|босс[ауе]?|знаком(?:ый|ому|ой)|человек[ауе]?|friend|colleague|buddy)$/iu;
const HANDLE_RE = /^@([a-zA-Z][a-zA-Z0-9_]{3,31})$/;

// Скрипт проверки наличия Telegram Desktop (процесс или установленный exe).
const CHECK_TELEGRAM_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$proc = Get-Process -Name 'Telegram','AyuGram','Kotatogram' | Select-Object -First 1",
  "$paths = @(",
  "  (Join-Path $env:APPDATA 'Telegram Desktop\\Telegram.exe'),",
  "  (Join-Path $env:LOCALAPPDATA 'Telegram Desktop\\Telegram.exe'),",
  "  (Join-Path $env:ProgramFiles 'Telegram Desktop\\Telegram.exe'),",
  "  'C:\\Program Files\\Telegram Desktop\\Telegram.exe'",
  ")",
  "$exe = $paths | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1",
  "Write-Output ('RUNNING=' + [bool]$proc + '|EXE=' + ($exe -replace '[\\r\\n]', ''))",
].join('\n');

// Скрипт отправки через Telegram Desktop: открывает окно / @username, проверяет реальный
// фокус (GetForegroundWindow) и заголовок открытого чата через UI Automation, и только после
// подтверждённого совпадения адресата вставляет текст (с восстановлением буфера) и отправляет.
const SEND_TELEGRAM_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Windows.Forms",
  "Add-Type -AssemblyName UIAutomationClient",
  "Add-Type -AssemblyName UIAutomationTypes",
  "if (-not ('NoxTgWin' -as [type])) {",
  "  Add-Type 'using System; using System.Runtime.InteropServices; public class NoxTgWin { [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h, int n); [DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow(); }'",
  "}",
  "$tgNames = @('Telegram','AyuGram','Kotatogram')",
  "$recipient = [string]$env:NOX_TG_RECIPIENT",
  "$handle = [string]$env:NOX_TG_HANDLE",
  "$msg = [string]$env:NOX_TG_TEXT",
  "$exe = [string]$env:NOX_TG_EXE",
  "if ([string]::IsNullOrWhiteSpace($recipient) -or [string]::IsNullOrWhiteSpace($msg)) { throw 'empty args' }",
  "function Test-TgChatMatch($hwnd, $winTitle, $targetName, $targetHandle) {",
  "  $needles = @()",
  "  if (-not [string]::IsNullOrWhiteSpace($targetHandle)) { $needles += $targetHandle.TrimStart('@').ToLowerInvariant() }",
  "  if (-not [string]::IsNullOrWhiteSpace($targetName)) {",
  "    $norm = $targetName.TrimStart('@').Trim().ToLowerInvariant()",
  "    if ($norm.Length -ge 2) { $needles += $norm }",
  "  }",
  "  $texts = New-Object System.Collections.Generic.List[string]",
  "  if (-not [string]::IsNullOrWhiteSpace($winTitle)) { $texts.Add($winTitle.ToLowerInvariant()) }",
  "  try {",
  "    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
  "    if ($null -ne $root) {",
  "      $cond = [System.Windows.Automation.Condition]::TrueCondition",
  "      $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)",
  "      $cap = [Math]::Min($all.Count, 120)",
  "      for ($i = 0; $i -lt $cap; $i++) {",
  "        try {",
  "          $nm = [string]$all.Item($i).Current.Name",
  "          if (-not [string]::IsNullOrWhiteSpace($nm)) { $texts.Add($nm.ToLowerInvariant()) }",
  "        } catch {}",
  "      }",
  "    }",
  "  } catch {}",
  "  foreach ($hay in $texts) {",
  "    foreach ($n in $needles) {",
  "      if ($n.Length -ge 2 -and $hay.Contains($n)) { return $true }",
  "    }",
  "  }",
  "  return $false",
  "}",
  "if ($handle) { Start-Process ('tg://resolve?domain=' + $handle) } else {",
  "  $p = Get-Process -Name $tgNames -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
  "  if (-not $p -and $exe -and (Test-Path $exe)) { Start-Process $exe; Start-Sleep -Milliseconds 1500; $p = Get-Process -Name $tgNames -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }",
  "  if (-not $p) { Write-Output 'STATUS=NO_TELEGRAM'; return }",
  "  [void][NoxTgWin]::ShowWindow($p.MainWindowHandle, 9)",
  "  [void][NoxTgWin]::SetForegroundWindow($p.MainWindowHandle)",
  "}",
  "Start-Sleep -Milliseconds 700",
  "$p = Get-Process -Name $tgNames -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
  "if (-not $p) { Write-Output 'STATUS=NO_TELEGRAM'; return }",
  "[void][NoxTgWin]::ShowWindow($p.MainWindowHandle, 9)",
  "[void][NoxTgWin]::SetForegroundWindow($p.MainWindowHandle)",
  "Start-Sleep -Milliseconds 350",
  "if ([NoxTgWin]::GetForegroundWindow() -ne $p.MainWindowHandle) { Write-Output 'STATUS=NO_FOCUS'; return }",
  "$savedClip = $null; try { if ([System.Windows.Forms.Clipboard]::ContainsText()) { $savedClip = [System.Windows.Forms.Clipboard]::GetText() } } catch {}",
  "try {",
  "  if (-not $handle) {",
  "    [System.Windows.Forms.SendKeys]::SendWait('^k')",
  "    Start-Sleep -Milliseconds 300",
  "    [System.Windows.Forms.Clipboard]::SetText($recipient)",
  "    [System.Windows.Forms.SendKeys]::SendWait('^v')",
  "    Start-Sleep -Milliseconds 450",
  "    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')",
  "    Start-Sleep -Milliseconds 450",
  "  }",
  "  if ([NoxTgWin]::GetForegroundWindow() -ne $p.MainWindowHandle) { Write-Output 'STATUS=NO_FOCUS'; return }",
  "  $p.Refresh()",
  "  $matched = Test-TgChatMatch $p.MainWindowHandle $p.MainWindowTitle $recipient $handle",
  "  if (-not $matched) { Write-Output ('STATUS=CHAT_MISMATCH|WINDOW=' + ($p.MainWindowTitle -replace '[\\r\\n]', '')); return }",
  "  [System.Windows.Forms.Clipboard]::SetText($msg)",
  "  [System.Windows.Forms.SendKeys]::SendWait('^v')",
  "  Start-Sleep -Milliseconds 200",
  "  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')",
  "  Start-Sleep -Milliseconds 250",
  "  Write-Output ('STATUS=SENT|VERIFIED=1|WINDOW=' + ($p.MainWindowTitle -replace '[\\r\\n]', ''))",
  "} finally {",
  "  if ($null -ne $savedClip) { try { [System.Windows.Forms.Clipboard]::SetText($savedClip) } catch {} }",
  "}",
].join('\n');

function isVagueRecipient(raw) {
  const s = String(raw || '').trim();
  if (!s) return true;
  if (HANDLE_RE.test(s)) return false;
  return VAGUE_RECIPIENT_RE.test(s);
}

// Извлекает контакты из записей памяти (формат «друг Алексей @alex_dev» / «контакт: Иван (Telegram: @ivan)»).
function extractContactsFromMemory(memory, query = '') {
  if (!memory) return [];
  let entries = [];
  if (typeof memory.list === 'function') {
    entries = memory.list();
  } else if (typeof memory.all === 'function') {
    entries = memory.all();
  } else if (Array.isArray(memory)) {
    entries = memory;
  }
  const q = String(query || '').toLowerCase().replace(/ё/g, 'е').trim();
  const qWords = q.split(/[\s,.;:!?]+/).filter((w) => w.length >= 3);
  const contacts = [];
  const seen = new Set();

  for (const item of entries || []) {
    const text = String(typeof item === 'string' ? item : (item && (item.text || item.value || item.content)) || '').trim();
    if (!text) continue;
    const lower = text.toLowerCase().replace(/ё/g, 'е');
    const looksContact = /@[a-z][a-z0-9_]{3,31}|телеграм|telegram|контакт|друг|подруг|коллег|брат|сестр/i.test(text);
    if (!looksContact) continue;
    const handleMatch = /@([a-zA-Z][a-zA-Z0-9_]{3,31})/.exec(text);
    const handle = handleMatch ? `@${handleMatch[1]}` : null;
    // Пытаемся выделить имя рядом со словом «друг/контакт/telegram» или заглавное имя.
    const nameMatch = /(?:друг[ауе]?|подруг[аеуи]|коллег[аеуи]|контакт|telegram|телеграм)\s*[:—–-]?\s*([А-ЯЁA-Z][а-яёa-zA-Z-]{1,30}(?:\s+[А-ЯЁA-Z][а-яёa-zA-Z-]{1,30})?)/u.exec(text)
      || /\b([А-ЯЁ][а-яё]{2,25})\s+(?:—|-|:)?\s*(?:мой\s+)?(?:друг|подруга|коллега|@[a-zA-Z])/u.exec(text);
    const name = nameMatch ? nameMatch[1].trim() : (handle || text.slice(0, 60));

    let score = 1;
    if (q && lower.includes(q)) score += 4;
    for (const w of qWords) {
      if (lower.includes(w)) score += 2;
    }
    if (handle) score += 1;
    if (qWords.length && score <= 2 && !qWords.some((w) => lower.includes(w) || (w.length >= 4 && lower.includes(w.slice(0, -1))))) {
      continue;
    }
    const key = (handle || name).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    contacts.push({
      name,
      handle,
      channel: 'telegram_desktop',
      note: maskSecretText(text.slice(0, 140)),
      score,
    });
  }
  contacts.sort((a, b) => b.score - a.score);
  return contacts.slice(0, 8);
}

function defaultTelegramProbe(runner) {
  return async (signal) => {
    const res = await runner(CHECK_TELEGRAM_SCRIPT, {}, { timeoutMs: 8000, signal });
    const out = String(res?.data?.stdout || '');
    const running = /RUNNING=True/i.test(out);
    const exeMatch = /EXE=([^\r\n|]+)/.exec(out);
    const exe = exeMatch ? exeMatch[1].trim() : '';
    return {
      installed: Boolean(running || (exe && fs.existsSync(exe))),
      running,
      exe: exe || null,
    };
  };
}

function defaultTelegramSend(runner, probe) {
  return async ({ recipient, handle, text }, { signal } = {}) => {
    const status = await probe(signal);
    if (!status.installed) {
      return { ok: false, summary: 'Telegram Desktop не найден на этом компьютере', data: { channel: 'telegram_desktop', installed: false } };
    }
    const res = await runner(SEND_TELEGRAM_SCRIPT, {
      NOX_TG_RECIPIENT: String(recipient || ''),
      NOX_TG_HANDLE: handle ? String(handle).replace(/^@/, '') : '',
      NOX_TG_TEXT: String(text || ''),
      NOX_TG_EXE: status.exe || '',
    }, { timeoutMs: 15000, signal });
    const out = String(res?.data?.stdout || '');
    if (/STATUS=NO_TELEGRAM/.test(out)) {
      return { ok: false, summary: 'Окно Telegram Desktop не открылось — войдите в Telegram и повторите', data: { channel: 'telegram_desktop', sent: false, reason: 'no_telegram' } };
    }
    if (/STATUS=NO_FOCUS/.test(out)) {
      return { ok: false, summary: 'Окно Telegram Desktop не получило фокус — отправка отменена, чтобы текст не попал в чужое окно', data: { channel: 'telegram_desktop', sent: false, reason: 'no_focus' } };
    }
    if (/STATUS=CHAT_MISMATCH/.test(out)) {
      return { ok: false, summary: `Не удалось подтвердить открытый чат «${handle || recipient}» в Telegram Desktop — сообщение не отправлено`, data: { channel: 'telegram_desktop', sent: false, reason: 'chat_mismatch' } };
    }
    if (res.ok && /STATUS=SENT/.test(out)) {
      const winMatch = /WINDOW=([^\r\n]+)/.exec(out);
      const chatVerified = /VERIFIED=1/.test(out);
      return {
        ok: true,
        summary: `Сообщение отправлено в Telegram Desktop для «${handle || recipient}»`,
        data: { channel: 'telegram_desktop', recipient: handle || recipient, sent: true, chatVerified, window: winMatch ? winMatch[1].trim() : 'Telegram' },
      };
    }
    return { ok: false, summary: res.summary || 'Не удалось отправить сообщение через Telegram Desktop', data: { channel: 'telegram_desktop', sent: false } };
  };
}

function messengerTools({ memory = null, runner = runPowerShell, probeTelegram = null, sendTelegram = null, extraChannels = null } = {}) {
  const probe = typeof probeTelegram === 'function' ? probeTelegram : defaultTelegramProbe(runner);
  const sendFn = typeof sendTelegram === 'function' ? sendTelegram : defaultTelegramSend(runner, probe);
  const channels = {
    telegram_desktop: { id: 'telegram_desktop', label: 'Telegram Desktop', probe, send: sendFn },
    ...(extraChannels && typeof extraChannels === 'object' ? extraChannels : {}),
  };
  const recentSends = new Map(); // dedupeKey -> timestamp

  const contactsTool = {
    name: 'messenger_contacts',
    risk: 'T0',
    description: 'Найти получателя сообщения по памяти владельца и проверить доступность Telegram Desktop. Всегда вызывай перед telegram_send_desktop, если получатель назван неточно (например «моему другу»): при отсутствии или нескольких совпадениях уточни адресата у владельца, не угадывай.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 120, description: 'Имя, @username или описание контакта (например «друг», «Алексей», «@alex»)' },
      },
      required: ['query'],
    },
    async run(args = {}, ctx = {}) {
      const query = String(args.query || '').trim();
      if (!query) return { ok: false, summary: 'укажите кого искать', data: {} };
      const tg = await channels.telegram_desktop.probe(ctx.signal).catch(() => ({ installed: false, running: false, exe: null }));
      const directHandle = HANDLE_RE.exec(query);
      if (directHandle) {
        return {
          ok: true,
          summary: `Получатель @${directHandle[1]} готов (Telegram Desktop: ${tg.installed ? (tg.running ? 'открыт' : 'установлен') : 'не найден'})`,
          data: {
            status: 'resolved',
            ambiguous: false,
            recipient: `@${directHandle[1]}`,
            handle: `@${directHandle[1]}`,
            channel: 'telegram_desktop',
            availableChannels: Object.keys(channels),
            telegram: tg,
            candidates: [{ name: `@${directHandle[1]}`, handle: `@${directHandle[1]}`, channel: 'telegram_desktop' }],
          },
        };
      }
      const candidates = extractContactsFromMemory(memory, query);
      if (candidates.length === 1 && !isVagueRecipient(candidates[0].handle || candidates[0].name)) {
        const picked = candidates[0];
        return {
          ok: true,
          summary: `Найден контакт: ${picked.name}${picked.handle ? ` (${picked.handle})` : ''}. Перед отправкой подтверди получателя и текст.`,
          data: {
            status: 'resolved',
            ambiguous: false,
            recipient: picked.name,
            handle: picked.handle,
            channel: picked.channel,
            availableChannels: Object.keys(channels),
            telegram: tg,
            candidates,
          },
        };
      }
      if (candidates.length > 1) {
        return {
          ok: true,
          summary: `Найдено несколько контактов (${candidates.length}): нужно уточнить у владельца, кому именно написать`,
          data: {
            status: 'ambiguous',
            ambiguous: true,
            needsClarification: true,
            availableChannels: Object.keys(channels),
            telegram: tg,
            candidates,
          },
        };
      }
      return {
        ok: true,
        summary: `Контакт «${query}» не найден в памяти — уточни у владельца точное имя или @username в Telegram`,
        data: {
          status: 'not_found',
          ambiguous: true,
          needsClarification: true,
          availableChannels: Object.keys(channels),
          telegram: tg,
          candidates: [],
        },
      };
    },
  };

  const sendDesktopTool = {
    name: 'telegram_send_desktop',
    risk: 'T3',
    description: 'Отправить сообщение конкретному получателю через Telegram Desktop. Всегда требует подтверждения получателя и текста у владельца. Нельзя передавать расплывчатое имя вроде «моему другу» — сначала узнай точное имя или @username через messenger_contacts или уточни у владельца.',
    parameters: {
      type: 'object',
      properties: {
        recipient: { type: 'string', minLength: 2, maxLength: 120, description: 'Точное имя контакта или @username в Telegram' },
        handle: { type: 'string', maxLength: 64, description: 'Необязательный @username получателя' },
        text: { type: 'string', minLength: 1, maxLength: 4000, description: 'Точный текст сообщения' },
      },
      required: ['recipient', 'text'],
    },
    async run(args = {}, ctx = {}) {
      const recipient = String(args.recipient || '').trim();
      const handleRaw = typeof args.handle === 'string' ? args.handle.trim() : '';
      const handle = HANDLE_RE.test(handleRaw) ? handleRaw : (HANDLE_RE.test(recipient) ? recipient : null);
      const text = String(args.text || '').trim();
      if (!recipient || isVagueRecipient(recipient)) {
        return {
          ok: false,
          summary: 'Нужен конкретный получатель (имя или @username), а не общее описание — уточни у владельца',
          data: { ambiguous: true, needsClarification: true },
        };
      }
      if (!text) return { ok: false, summary: 'пустой текст сообщения', data: {} };

      const dedupeKey = `${(handle || recipient).toLowerCase()}|${text}`;
      const now = Date.now();
      for (const [k, ts] of recentSends.entries()) {
        if (now - ts > 60000) recentSends.delete(k);
      }
      if (recentSends.has(dedupeKey)) {
        return {
          ok: false,
          summary: 'Дублирование отправки предотвращено: это же сообщение этому получателю уже отправлено',
          data: { duplicatePrevented: true, recipient: handle || recipient },
        };
      }
      const res = await channels.telegram_desktop.send({ recipient, handle, text }, { signal: ctx.signal });
      if (res && res.ok) recentSends.set(dedupeKey, now);
      return res;
    },
    async verify(_args, result) {
      if (result && result.ok && result.data?.sent === true && result.data?.chatVerified === true) {
        return { status: 'confirmed', evidence: `Фокус и чат подтверждены, отправлено в Telegram Desktop (${result.data.recipient})` };
      }
      if (result && result.ok && result.data?.sent === true) {
        return { status: 'unknown', evidence: `Отправка выполнена без подтверждения открытого чата (${result.data.recipient})` };
      }
      return { status: 'failed', evidence: result?.summary || 'Отправка не подтверждена' };
    },
  };

  return [contactsTool, sendDesktopTool];
}

module.exports = {
  messengerTools,
  extractContactsFromMemory,
  isVagueRecipient,
};
