'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EventEmitter = require('node:events');

const { decide, isSafeLocalFast } = require('../src/policy/modes');
const { runCommand } = require('../src/commands/runner');
const { createPsHost } = require('../src/tools/ps-host');
const { webTools, classifyResearchBudget } = require('../src/tools/web');
const { SearchEngine } = require('../src/search/engine');
const { routeTurn, classifyIntent } = require('../src/router/intelligence');

function makeResponse({ status = 200, body = '', contentType = 'text/html; charset=utf-8' } = {}) {
  const bytes = Buffer.from(body, 'utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(contentType ? { 'content-type': contentType } : {}),
    body: new ReadableStream({
      start(c) {
        c.enqueue(bytes);
        c.close();
      },
    }),
  };
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('Phase IV: GPU defaults to separate process and in-process GPU is strictly opt-in', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /process\.env\.NOX_GPU_PROCESS\s*===\s*'in-process'/);
  assert.doesNotMatch(mainSrc, /process\.env\.NOX_GPU_PROCESS\s*!==\s*'separate'/);
});

test('Phase IV: psHost closeIfIdle kills running host immediately after pending finishes', async () => {
  let killed = 0;
  let releasePending = null;
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.stderr = { resume() {} };
    child.stdin = {
      on() {},
      write(line) {
        const req = JSON.parse(line);
        releasePending = () => child.stdout.emit('data', `ok\n<<${req.id}:1>>\n`);
      },
    };
    child.kill = () => { killed += 1; child.emit('close'); };
    return child;
  };

  const host = createPsHost({ spawnFn: fakeSpawn, idleMs: 600000 });
  const runPromise = host.run('Write-Output 1');
  await new Promise((r) => setImmediate(r));
  assert.equal(host.isRunning(), true);
  // Пока скрипт выполняется, closeIfIdle возвращает false, но ставит флаг closeWhenIdle.
  assert.equal(host.closeIfIdle(), false);
  assert.equal(killed, 0);
  // Завершаем pending — процесс должен закрыться сразу, не дожидаясь 10 минут.
  releasePending();
  const res = await runPromise;
  assert.equal(res.ok, true);
  assert.equal(host.isRunning(), false);
  assert.equal(killed, 1);
});

test('Phase IV: Adaptive Research Budget classifies quick/standard/deep, returns early on slow stragglers, and fails fast on CAPTCHA', async () => {
  assert.equal(classifyResearchBudget({ queries: ['президент Казахстана'] }).level, 'quick');
  assert.equal(classifyResearchBudget({ queries: ['сравни пять популярных браузеров'] }).level, 'standard');
  assert.equal(classifyResearchBudget({ queries: ['главные новости сегодня'], news: true }).level, 'standard');
  assert.equal(classifyResearchBudget({ queries: ['подробное исследование противоречивых источников про ИИ'] }).level, 'deep');
  assert.equal(classifyResearchBudget({ queries: ['a', 'b', 'c'] }).level, 'deep');
  assert.equal(classifyResearchBudget({ queries: ['x'], depth: 'deep' }).level, 'deep');

  const richBody = `<p>${'Касым-Жомарт Токаев является действующим президентом Республики Казахстан. '.repeat(8)}</p>`;
  const captchaBody = '<html><head><title>Just a moment...</title></head><body>cf-browser-verification Please verify you are a human</body></html>';
  const ddgHtml = [
    '<a class="result__a" href="https://fast.example/ok">Fast</a>',
    '<a class="result__a" href="https://captcha.example/gate">Captcha</a>',
    '<a class="result__a" href="https://slow.example/hang">Slow</a>',
  ].join('\n');

  const fetchImpl = (url, { signal } = {}) => {
    if (url.includes('duckduckgo.com')) return Promise.resolve(makeResponse({ body: ddgHtml }));
    if (url.includes('fast.example')) return Promise.resolve(makeResponse({ body: richBody }));
    if (url.includes('captcha.example')) return Promise.resolve(makeResponse({ body: captchaBody }));
    return new Promise((_, reject) => {
      const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  };

  const research = webTools({ fetchImpl, lookup: publicLookup, timeoutMs: 10000 }).find((t) => t.name === 'web_research');
  const t0 = Date.now();
  const out = await research.run({ queries: ['кто сейчас президент Казахстана'] });
  const dt = Date.now() - t0;

  assert.equal(out.ok, true);
  assert.equal(out.data.budget.level, 'quick');
  assert.equal(out.data.budget.earlyReturn, true, 'quick search must abort hanging straggler after rich source arrives');
  assert.ok(dt < 2500, `expected early return < 2500ms, got ${dt}ms`);
  const fastSrc = out.data.sources.find((s) => s.url.includes('fast.example'));
  const capSrc = out.data.sources.find((s) => s.url.includes('captcha.example'));
  assert.equal(fastSrc.status, 'read');
  assert.equal(capSrc.status, 'unavailable');
  assert.match(capSrc.error, /CAPTCHA/i);
});

test('Phase IV: SearchEngine earlyReturnMs returns fast provider results without waiting for stalled provider', async () => {
  const fastProvider = {
    name: 'fast',
    kinds: ['web'],
    priority: 50,
    enabled: true,
    async search() {
      return [
        { title: 'A', url: 'https://a.example/1', snippet: 'a' },
        { title: 'B', url: 'https://b.example/2', snippet: 'b' },
        { title: 'C', url: 'https://c.example/3', snippet: 'c' },
      ];
    },
  };
  const slowProvider = {
    name: 'slow',
    kinds: ['web'],
    priority: 40,
    enabled: true,
    search(_q, { signal }) {
      return new Promise((_, reject) => {
        const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
  };
  const engine = new SearchEngine({ providers: [fastProvider, slowProvider], timeoutMs: 5000 });
  const t0 = Date.now();
  const res = await engine.webSearch('тест', { earlyReturnMs: 80 });
  const dt = Date.now() - t0;
  assert.equal(res.ok, true);
  assert.equal(res.results.length, 3);
  assert.ok(dt < 800, `expected early return < 800ms, got ${dt}ms`);
});

test('Phase IV Security Gate: safe FAST whitelist allows only harmless direct commands in auto and blocks every bypass', async () => {
  const ws = 'D:\\nox-ws';

  // 1) Разрешённые бытовые FAST-команды (localFast: true, mode: auto, без taint)
  for (const [name, risk, args] of [
    ['media_control', 'T1', { action: 'pause' }],
    ['volume_set', 'T1', { percent: 40 }],
    ['screen_brightness', 'T1', { percent: 70 }],
    ['windows_minimize_all', 'T1', { except: ['Telegram'] }],
    ['app_open', 'T1', { name: 'браузер' }],
    ['app_open', 'T1', { name: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }],
  ]) {
    assert.equal(decide({ mode: 'auto', name, risk, args, workspace: ws, localFast: true }), 'allow', `${name} should allow in auto+localFast`);
    assert.equal(decide({ mode: 'ask', name, risk, args, workspace: ws, localFast: true }), 'ask', `${name} must still ask in ask mode`);
    assert.equal(decide({ mode: 'auto', name, risk, args, workspace: ws, localFast: false }), 'ask', `${name} from model (localFast:false) must still ask`);
    assert.equal(decide({ mode: 'auto', name, risk, args, workspace: ws, localFast: true, tainted: true }), 'ask', `${name} with tainted context must ask`);
    assert.equal(decide({ mode: 'auto', name, risk, args, workspace: ws, localFast: true, browserTainted: true }), 'ask', `${name} with browserTainted must ask`);
  }

  // 2) Попытки обойти app_open опасными утилитами/скриптами/метасимволами — ВСЕГДА ask
  for (const badArgs of [
    { name: 'powershell.exe' },
    { name: 'cmd.exe' },
    { name: 'C:\\Windows\\System32\\regedit.exe' },
    { name: 'C:\\temp\\payload.ps1' },
    { name: 'C:\\temp\\run.bat' },
    { name: 'notepad.exe; del *' },
    { name: 'chrome.exe', args: '--disable-web-security' },
    { name: 'chrome.exe', command: 'calc' },
  ]) {
    assert.equal(isSafeLocalFast({ name: 'app_open', args: badArgs }), false);
    assert.equal(decide({ mode: 'auto', name: 'app_open', risk: 'T1', args: badArgs, workspace: ws, localFast: true }), 'ask');
  }

  // 3) Существенные/опасные инструменты НИКОГДА не проходят без подтверждения, даже при localFast: true
  for (const [name, risk, args, expected] of [
    ['windows_close_all', 'T2', { except: ['Telegram'] }, 'ask'],
    ['app_close', 'T2', { name: 'chrome' }, 'ask'],
    ['app_install', 'T2', { id: 'Some.App' }, 'ask'],
    ['pc_shutdown', 'T3', { action: 'shutdown' }, 'ask'],
    ['shell_run', 'T2', { command: 'dir' }, 'ask'],
    ['terminal_exec', 'T2', { command: 'whoami' }, 'ask'],
    ['telegram_send_desktop', 'T2', { to: 'Избранное', text: 'привет' }, 'ask'],
    ['mail_send', 'T2', { to: 'a@b.com', subject: 'hi', body: 'hi' }, 'ask'],
    ['workspace_delete', 'T2', { path: 'file.txt' }, 'ask'],
    ['browser_pay', 'T3', { url: 'https://checkout.stripe.com/x' }, 'deny'],
  ]) {
    assert.equal(decide({ mode: 'auto', name, risk, args, workspace: ws, localFast: true }), expected, `${name} must never bypass approval`);
  }

  // 4) Составные/отрицательные/цитатные фразы не попадают в FAST
  for (const phrase of [
    'Открой браузер и удали файл report.docx',
    'Не открывай браузер',
    'Как открыть браузер?',
    '"Открой браузер"',
    'Сверни всё и отправь сообщение в Telegram',
  ]) {
    const r = await routeTurn(phrase, {});
    assert.notEqual(r.route, 'FAST', `"${phrase}" must never route to FAST`);
  }

  // 5) runCommand с origin: 'ai' принудительно сбрасывает localFast
  let seenLocalFast = null;
  const fakeTool = { name: 'volume_set', risk: 'T1', run: async () => ({ ok: true, summary: 'ok' }) };
  const fakeTools = { get: () => fakeTool };
  await runCommand(
    { id: 'ai-cmd', name: 'ai', origin: 'ai', steps: [{ tool: 'volume_set', args: { percent: 20 } }] },
    {
      tools: fakeTools,
      policy: {
        decide(opts) {
          seenLocalFast = opts.localFast;
          return 'deny';
        },
      },
      mode: 'auto',
      workspace: ws,
      localFast: true,
    },
  );
  assert.equal(seenLocalFast, false, 'model-origin commands must strip localFast');
});

test('Phase IV Security Gate: Electron sandbox, contextIsolation, nodeIntegration=false, and CSP stay enforced', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'aether', 'index.html'), 'utf8');
  assert.match(mainSrc, /contextIsolation:\s*true/);
  assert.match(mainSrc, /sandbox:\s*true/);
  assert.match(mainSrc, /nodeIntegration:\s*false/);
  assert.match(htmlSrc, /Content-Security-Policy/);
  assert.doesNotMatch(htmlSrc, /unsafe-inline/);
});

test('Phase IV Context Continuity Audit: all 7 owner follow-up phrases route with proper capabilities', async () => {
  const afterSearchHistory = [
    { role: 'user', content: 'Найди три хороших монитора' },
    { role: 'assistant', content: '', tool_calls: [{ function: { name: 'web_research', arguments: '{}' } }] },
    { role: 'tool', content: '1. LG 27GP850 https://example.com/1\n2. Dell G2724D https://example.com/2' },
    { role: 'assistant', content: '1. LG 27GP850\n2. Dell G2724D\n3. Gigabyte M27Q' },
  ];
  const afterArtifactHistory = [
    { role: 'user', content: 'Создай презентацию про Wi-Fi' },
    { role: 'assistant', content: '', tool_calls: [{ function: { name: 'pptx_create', arguments: '{}' } }] },
    { role: 'tool', content: 'Создан файл wifi.pptx' },
    { role: 'assistant', content: 'Презентация готова: wifi.pptx' },
  ];

  // 1) «Открой второй» после поиска → AGENT с apps/browser/web
  const r1 = await routeTurn('Открой второй', { history: afterSearchHistory });
  assert.equal(r1.route, 'AGENT');
  assert.ok(r1.capabilityGroups.includes('apps') && r1.capabilityGroups.includes('web'));

  // 2) «Сравни их» после поиска → AGENT с web
  const r2 = await routeTurn('Сравни их', { history: afterSearchHistory });
  assert.equal(r2.route, 'AGENT');
  assert.ok(r2.capabilityGroups.includes('web'));

  // 3) «Продолжи» после поиска (не перехватывается музыкой!) → AGENT с web; после чистого чата → CHAT
  const r3a = await routeTurn('Продолжи', { history: afterSearchHistory });
  assert.equal(r3a.route, 'AGENT');
  assert.ok(r3a.capabilityGroups.includes('web'));
  const r3b = await routeTurn('Продолжи', { history: [{ role: 'user', content: 'Объясни квантовую физику' }, { role: 'assistant', content: '...' }] });
  assert.equal(r3b.route, 'CHAT');

  // 4) «А что насчёт первого?» после поиска → AGENT с web
  const r4 = await routeTurn('А что насчёт первого?', { history: afterSearchHistory });
  assert.equal(r4.route, 'AGENT');
  assert.ok(r4.capabilityGroups.includes('web'));

  // 5) «Сделай из этого презентацию» → ARTIFACT
  const r5 = await routeTurn('Сделай из этого презентацию', { history: afterSearchHistory });
  assert.equal(r5.route, 'ARTIFACT');
  assert.ok(r5.capabilityGroups.includes('documents') && r5.capabilityGroups.includes('web'));

  // 6) «Добавь туда фотографии» после презентации → ARTIFACT с documents + web
  const r6 = await routeTurn('Добавь туда фотографии', { history: afterArtifactHistory });
  assert.equal(r6.route, 'ARTIFACT');
  assert.ok(r6.capabilityGroups.includes('documents') && r6.capabilityGroups.includes('web'));

  // 7) «Нет, я имел в виду другой вариант» → не FAST, сохраняет контекст
  const r7 = await routeTurn('Нет, я имел в виду другой вариант', { history: afterSearchHistory });
  assert.notEqual(r7.route, 'FAST');
  assert.equal(classifyIntent('Нет, я имел в виду другой вариант', { history: afterSearchHistory }).route, 'AGENT');
});

test('Phase IV UI Polish: approval card humanizes details and chat-view unifies activity panel', () => {
  const approvalSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'aether', 'components', 'approval-card.js'), 'utf8');
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'aether', 'components', 'chat-view.js'), 'utf8');
  assert.match(approvalSrc, /formatHumanDetails/);
  assert.match(approvalSrc, /ae-approval-details/);
  assert.match(approvalSrc, /Подробности/);
  assert.match(chatSrc, /ae-activity-tech/);
  assert.match(chatSrc, /messenger_contacts/);
  assert.match(chatSrc, /copyBtn\.hidden\s*=\s*!canCopy/);
});
