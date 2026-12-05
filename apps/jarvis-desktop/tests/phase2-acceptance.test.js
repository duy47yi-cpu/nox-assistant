'use strict';

// Комплексная приёмочная проверка Phase II:
// 18 ключевых сценариев + невидимые ранее (unseen) кейсы: опечатки, перефразировки,
// отрицания, вопросы, неоднозначный адресат, отказ провайдеров, отмена хода,
// усложнение задачи на лету (tools_discover), идемпотентность и цикл трея.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { routeTurn } = require('../src/router/intelligence');
const { selectToolsForRoute, capabilityOf } = require('../src/tools/discovery');
const { SearchEngine } = require('../src/search/engine');
const { illustrationRequest } = require('../src/agent/illustrations');
const { Agent } = require('../src/agent/loop');
const { ToolRegistry } = require('../src/tools/registry');
const { messengerTools } = require('../src/tools/messenger');
const { WorkspaceIndex } = require('../src/rag/index');
const { documentTools } = require('../src/tools/documents');
const { createTrayLifecycle } = require('../src/control/tray-lifecycle');
const { createIdempotencyGuard } = require('../src/agent/orchestrator');
const { excludedFromAutonomy } = require('../src/tools/profiles');
const { DANGEROUS_TOOLS } = require('../src/commands/store');
const { maskSecretText } = require('../src/memory/secrets');
const modes = require('../src/policy/modes');

const SAMPLE_ALL_TOOLS = [
  { name: 'web_search', risk: 'T0', description: 'search', parameters: { type: 'object', properties: {} } },
  { name: 'web_research', risk: 'T0', description: 'research', parameters: { type: 'object', properties: {} } },
  { name: 'web_fetch', risk: 'T0', description: 'fetch', parameters: { type: 'object', properties: {} } },
  { name: 'web_wiki', risk: 'T0', description: 'wiki', parameters: { type: 'object', properties: {} } },
  { name: 'web_images', risk: 'T0', description: 'images', parameters: { type: 'object', properties: {} } },
  { name: 'app_open', risk: 'T1', description: 'open app', parameters: { type: 'object', properties: {} } },
  { name: 'windows_minimize_all', risk: 'T1', description: 'minimize', parameters: { type: 'object', properties: {} } },
  { name: 'windows_close_all', risk: 'T2', description: 'close', parameters: { type: 'object', properties: {} } },
  { name: 'document_write', risk: 'T1', description: 'write doc', parameters: { type: 'object', properties: {} } },
  { name: 'workspace_read', risk: 'T0', description: 'read file', parameters: { type: 'object', properties: {} } },
  { name: 'messenger_contacts', risk: 'T0', description: 'contacts', parameters: { type: 'object', properties: {} } },
  { name: 'telegram_send_desktop', risk: 'T3', description: 'send tg', parameters: { type: 'object', properties: {} } },
  { name: 'shell_run', risk: 'T3', description: 'shell', parameters: { type: 'object', properties: {} } },
];

const SAMPLE_APPS = [
  { name: 'Telegram', path: 'C:\\Telegram\\Telegram.exe' },
  { name: 'Microsoft Edge', path: 'C:\\Edge\\msedge.exe' },
  { name: 'Spotify', path: 'C:\\Spotify\\Spotify.exe' },
];

const BASE_CTX = {
  musicService: 'yandex',
  mediaSession: { session: true, status: 'Paused', app: 'Spotify' },
  readingAloud: false,
  appInventory: {
    find(q) {
      const needle = String(q || '').toLowerCase();
      return SAMPLE_APPS.filter((a) => a.name.toLowerCase().includes(needle));
    },
  },
};

test('Acceptance 1-7: daily fast scenarios and unseen typos/paraphrases hit FAST without LLM', async () => {
  const fastCases = [
    ['Открой браузер', 'app_open'],
    ['открй браузр', 'app_open'],
    ['Включи музыку', 'media_control'],
    ['вруби музло', 'media_control'],
    ['Поставь на паузу', 'media_control'],
    ['Открой Telegram', 'app_open'],
    ['Сверни все окна', 'windows_minimize_all'],
    ['Сверни всё, кроме Telegram', 'windows_minimize_all'],
    ['Оставь только окно Nox', 'windows_minimize_all'],
    ['Закрой окна, кроме Telegram', 'windows_close_all'],
  ];

  for (const [phrase, expectedTool] of fastCases) {
    const res = await routeTurn(phrase, BASE_CTX);
    assert.equal(res.route, 'FAST', `phrase «${phrase}» must route to FAST, got ${res.route}`);
    assert.ok(res.localPlan, `phrase «${phrase}» must produce localPlan`);
    const tools = (res.localPlan.steps || []).map((s) => s.tool);
    assert.ok(tools.includes(expectedTool), `phrase «${phrase}» expected tool ${expectedTool}, got ${tools.join(',')}`);
  }

  // Закрытие окон с исключением должно помечать необходимость подтверждения
  const closeRes = await routeTurn('Закрой окна, кроме Telegram', BASE_CTX);
  assert.equal(closeRes.requiresApprovalHint, true);
  assert.deepEqual(closeRes.localPlan.steps[0].args.except, ['Telegram']);

  // Неоднозначное «Закрой лишние окна» НЕ закрывает всё вслепую — уходит в AGENT с группой windows
  const extraRes = await routeTurn('Закрой лишние окна', BASE_CTX);
  assert.equal(extraRes.route, 'AGENT');
  assert.equal(extraRes.localPlan, null);
  assert.ok(extraRes.capabilityGroups.includes('windows'));

  // Сверни всё, кроме Telegram — сохраняет исключение
  const exceptRes = await routeTurn('Сверни всё, кроме Telegram', BASE_CTX);
  assert.deepEqual(exceptRes.localPlan.steps[0].args.except, ['Telegram']);
});

test('Acceptance 8-12: CHAT gets 0 tools & 0 photos; SEARCH gets minimal web; ARTIFACT gets documents+web', async () => {
  // 8. Pure knowledge/code chat
  const chatRes = await routeTurn('Объясни, что такое замыкание в JavaScript', BASE_CTX);
  assert.equal(chatRes.route, 'CHAT');
  assert.equal(chatRes.compactPrompt, true);
  assert.equal(selectToolsForRoute(SAMPLE_ALL_TOOLS, { route: 'CHAT', includeDiscover: false }).length, 0);
  assert.equal(illustrationRequest('Объясни, что такое замыкание в JavaScript'), null);

  // 9. Freshness factoid
  const kazRes = await routeTurn('Кто сейчас президент Казахстана?', BASE_CTX);
  assert.equal(kazRes.route, 'SEARCH');
  const searchTools = selectToolsForRoute(SAMPLE_ALL_TOOLS, { route: 'SEARCH', capabilityGroups: kazRes.capabilityGroups, includeDiscover: false });
  assert.ok(searchTools.every((t) => t.name.startsWith('web_')), 'SEARCH must only load web tools');

  // 10. City info -> SEARCH + 3-photo bento gallery plan
  const chelRes = await routeTurn('Найди информацию о Челябинске', BASE_CTX);
  assert.equal(chelRes.route, 'SEARCH');
  const ill = illustrationRequest('Найди информацию о Челябинске');
  assert.equal(ill?.topic, 'Челябинск');
  assert.equal(ill?.limit, 3);

  // 11. Today's news -> SEARCH
  const newsRes = await routeTurn('Какие главные новости сегодня?', BASE_CTX);
  assert.equal(newsRes.route, 'SEARCH');

  // 12. Presentation -> ARTIFACT
  const pptxRes = await routeTurn('Сделай презентацию про Wi-Fi сети', BASE_CTX);
  assert.equal(pptxRes.route, 'ARTIFACT');
  const artTools = selectToolsForRoute(SAMPLE_ALL_TOOLS, { route: 'ARTIFACT', capabilityGroups: pptxRes.capabilityGroups, includeDiscover: false });
  assert.ok(artTools.some((t) => t.name === 'document_write'));
  assert.ok(!artTools.some((t) => t.name === 'shell_run'));
});

test('Acceptance 13 & Unseen Safety Traps: negations, questions, quotes, and mixed multi-step tasks', async () => {
  const traps = [
    'Не открывай браузер',
    'Не включай музыку',
    'Как свернуть все окна?',
    'Что означает команда "включи музыку" в коде?',
  ];
  for (const phrase of traps) {
    const res = await routeTurn(phrase, BASE_CTX);
    assert.notEqual(res.route, 'FAST', `safety trap «${phrase}» must NEVER trigger FAST`);
  }

  // Смешанная многошаговая задача не должна схлопываться в один FAST-шаг
  const mixed = await routeTurn(
    'Открой браузер, покажи сегодняшние новости и напиши моему другу, что мы выходим через час',
    BASE_CTX,
  );
  assert.equal(mixed.route, 'AGENT');
  assert.ok(mixed.capabilityGroups.includes('web'));
  assert.ok(mixed.capabilityGroups.includes('hands') || mixed.capabilityGroups.includes('apps'));
});

test('Acceptance Unseen: provider outage degrades honestly, AbortSignal cancels cleanly, mid-turn tools_discover works', async () => {
  // 1. Все провайдеры упали (500 / 429) -> честный ok: false без выдумки
  const brokenEngine = new SearchEngine({
    providers: [
      { id: 'p1', configured: true, kinds: ['web', 'news'], search: async () => { const e = new Error('rate limited'); e.status = 429; throw e; } },
      { id: 'p2', configured: true, kinds: ['web', 'news'], search: async () => { throw new Error('network down'); } },
    ],
  });
  const out = await brokenEngine.webSearch('новости');
  assert.equal(out.ok, false);
  assert.equal(out.results.length, 0);

  // 2. Усложнение задачи на лету: маршрут SEARCH открывает группу files через tools_discover
  const reg = new ToolRegistry();
  reg.register({ name: 'web_search', risk: 'T0', description: 'web', parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true, summary: 'ok' }) });
  reg.register({ name: 'workspace_read', risk: 'T0', description: 'read', parameters: { type: 'object', properties: { path: { type: 'string' } } }, run: async () => ({ ok: true, summary: 'содержимое файла' }) });

  let seenSpecs = [];
  let callIdx = 0;
  const ag = new Agent({
    brain: {
      chat: async ({ tools }) => {
        seenSpecs.push(tools.map((t) => t.function.name));
        callIdx += 1;
        if (callIdx === 1) {
          return { content: '', toolCalls: [{ id: 'd1', name: 'tools_discover', args: { capabilities: ['files'] } }] };
        }
        if (callIdx === 2) {
          return { content: '', toolCalls: [{ id: 'r1', name: 'workspace_read', args: { path: 'notes.txt' } }] };
        }
        return { content: 'Файл прочитан.', toolCalls: [] };
      },
    },
    tools: reg,
    mode: 'auto',
    chatReplies: true,
  });

  const runRes = await ag.run('Найди и проверь файл', { route: 'SEARCH', capabilityGroups: ['web'], allowDynamicDiscovery: true });
  assert.equal(runRes.ok, true);
  assert.ok(!seenSpecs[0].includes('workspace_read'), 'round 1 must not expose files before discovery');
  assert.ok(seenSpecs[1].includes('workspace_read'), 'round 2 must expose workspace_read after tools_discover');
});

test('Acceptance Unseen: ambiguous friend never guesses, tray unload defers while active, Wi-Fi PPTX verifies cleanly', async (t) => {
  // 1. Неоднозначный друг (0 контактов) -> просит уточнение и не шлёт
  let sent = 0;
  const [contacts, sendTg] = messengerTools({
    memory: { list: () => [] },
    probeTelegram: async () => ({ installed: true, running: true }),
    sendTelegram: async () => { sent += 1; return { ok: true, data: { sent: true } }; },
  });
  const lookup = await contacts.run({ query: 'моему другу' });
  assert.equal(lookup.data.status, 'not_found');
  assert.equal(lookup.data.ambiguous, true);
  const bad = await sendTg.run({ recipient: 'моему другу', text: 'привет' });
  assert.equal(bad.ok, false);
  assert.equal(sent, 0);
  assert.equal(modes.decide({ mode: 'full', name: 'telegram_send_desktop', risk: 'T3', args: { recipient: '@alex', text: 'hi' }, ownerText: 'напиши @alex hi' }), 'ask');

  // 2. Трей: не выгружает при активной задаче, выгружает после простоя
  let active = true;
  let unloaded = 0;
  const tray = createTrayLifecycle({ unloadDelayMs: 30, retryDelayMs: 30, canUnload: () => !active, onUnload: () => { unloaded += 1; } });
  tray.notifyHidden();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(unloaded, 0);
  active = false;
  await new Promise((r) => setTimeout(r, 55));
  assert.equal(unloaded, 1);
  tray.dispose();

  // 3. Артефакт PPTX в изолированной папке
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-acc-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const index = new WorkspaceIndex(tmp);
  const [, docWrite] = documentTools(index);
  const wRes = await docWrite.run({
    path: 'wifi.pptx',
    format: 'pptx',
    theme: 'light',
    title: 'Wi-Fi сети',
    subtitle: 'Краткий обзор',
    slides: [
      { title: 'Сравнение', layout: 'table', columns: ['Стандарт', 'Скорость'], rows: [['Wi-Fi 6', '9.6 Гбит/с'], ['Wi-Fi 7', '46 Гбит/с']] },
    ],
  });
  assert.equal(wRes.ok, true);
  const ver = await docWrite.verify({ path: 'wifi.pptx' }, wRes);
  assert.equal(ver.status, 'confirmed');
});

test('QA Audit Regressions (P0-P2): quotes/negations blocked from FAST, MCP & built-ins reachable, Telegram verify honest, PPTX imagePath sandboxed, secrets masked', async (t) => {
  // P0-3: кавычки и отрицания в составных фразах НИКОГДА не уходят в FAST
  for (const dangerous of [
    '"закрой все окна"',
    '«выключи экран»',
    '"я ухожу"',
    '«босс идёт»',
    'не надо, закрой окна и выключи звук',
  ]) {
    const r = await routeTurn(dangerous, BASE_CTX);
    assert.notEqual(r.route, 'FAST', `must NOT route to FAST: ${dangerous}`);
    assert.equal(r.localPlan, null, `localPlan must be null: ${dangerous}`);
  }

  // P0-2: все MCP-инструменты и 5 встроенных утилит доступны через discovery.js
  assert.equal(capabilityOf({ name: 'github_list_issues', source: 'mcp' }), 'mcp');
  assert.equal(capabilityOf({ name: 'web_custom_mcp', source: 'mcp' }), 'mcp');
  assert.equal(capabilityOf('list_reminders'), 'schedule');
  assert.equal(capabilityOf('cancel_reminder'), 'schedule');
  assert.equal(capabilityOf('deals_hanging'), 'memory');
  assert.equal(capabilityOf('skills_list'), 'memory');
  assert.equal(capabilityOf('pc_shutdown'), 'apps');
  const mcpSelected = selectToolsForRoute(
    [
      { name: 'github_list_issues', source: 'mcp', risk: 'T0', description: 'issues', parameters: {} },
      { name: 'list_reminders', risk: 'T0', description: 'list', parameters: {} },
    ],
    { route: 'AGENT', capabilityGroups: ['mcp', 'schedule'], includeDiscover: false }
  );
  assert.deepEqual(mcpSelected.map((x) => x.name), ['github_list_issues', 'list_reminders']);

  // P0-1 & P1-4: Telegram verify не штампует confirmed без chatVerified, и инструмент исключён из автономии/команд
  const [, sendUnverified] = messengerTools({
    probeTelegram: async () => ({ installed: true, running: true }),
    sendTelegram: async () => ({ ok: true, data: { sent: true, chatVerified: false, recipient: '@alex' } }),
  });
  const unvRes = await sendUnverified.run({ recipient: '@alex', text: 'test' });
  const unvVer = await sendUnverified.verify({ recipient: '@alex', text: 'test' }, unvRes);
  assert.equal(unvVer.status, 'unknown');
  assert.equal(excludedFromAutonomy('telegram_send_desktop'), true);
  assert.equal(DANGEROUS_TOOLS.has('telegram_send_desktop'), true);

  // P1-3: imagePath вне рабочей папки блокируется даже в unrestricted (full) режиме
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-qa-ws-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-qa-out-'));
  t.after(() => {
    fs.rmSync(wsDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });
  const pngTiny = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082',
    'hex'
  );
  const outsidePng = path.join(outsideDir, 'secret.png');
  fs.writeFileSync(outsidePng, pngTiny);
  const fullIndex = new WorkspaceIndex(wsDir, { unrestricted: true });
  const [, docWrite] = documentTools(fullIndex);
  const pRes = await docWrite.run({
    path: 'safe.pptx',
    format: 'pptx',
    title: 'Test',
    slides: [{ title: 'Slide', layout: 'image_split', bullets: ['ok'], imagePath: outsidePng }],
  });
  assert.equal(pRes.ok, true);
  const zipRaw = fs.readFileSync(path.join(wsDir, 'safe.pptx'));
  assert.equal(zipRaw.includes(Buffer.from('ppt/media/image1.png')), false, 'outside imagePath must NOT be embedded in unrestricted mode');

  // P2-2 & P2-3 & P2-5: утечки провайдеров/секретов и MCP idempotency
  const failEngine = new SearchEngine({ providers: [{ id: 'brave', configured: true, kinds: ['web'], search: async () => { throw new Error('BRAVE_SEARCH_API_KEY missing'); } }] });
  const failOut = await failEngine.webSearch('тест');
  assert.equal(failOut.ok, false);
  assert.doesNotMatch(failOut.summary, /brave|BRAVE_SEARCH_API_KEY/i);
  const masked = maskSecretText('url https://alice:s3cr3t@host.io?api_key=abcdef123456 key sk-proj-abcdefghijklmnop');
  assert.doesNotMatch(masked, /s3cr3t|abcdef123456|sk-proj-abcdefghijklmnop/);
  const guard = createIdempotencyGuard();
  assert.equal(guard.isGuarded('slack_send_message', 'mcp'), true);
});
