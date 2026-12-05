'use strict';

// Phase II — Этап B2 (P-02): Intelligence Router (FAST / CHAT / SEARCH / AGENT / ARTIFACT)
// и Dynamic Tool Selection (Capability Groups + tools_discover на лету).

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { routeTurn, classifyIntent, classifyRouteWithBrain } = require('../src/router/intelligence');
const { selectToolsForRoute, TOOLS_DISCOVER_NAME, capabilityOf } = require('../src/tools/discovery');
const { Agent } = require('../src/agent/loop');
const { ToolRegistry } = require('../src/tools/registry');
const { computePercentiles } = require('../src/perf/metrics');

const fakeInventory = {
  find(q) {
    const s = String(q || '').toLowerCase();
    const all = [
      { name: 'Telegram Desktop', path: 'C:\\Users\\test\\AppData\\Roaming\\Telegram Desktop\\Telegram.exe' },
      { name: 'Discord', path: 'C:\\Apps\\Discord\\Discord.exe' },
      { name: 'Steam', path: 'C:\\Apps\\Steam\\steam.exe' },
    ];
    return all.filter((e) => e.name.toLowerCase().includes(s));
  },
};

test('B2: все 9 бытовых фраз и перефразировки/опечатки попадают в FAST с правильными шагами', async () => {
  const ctx = {
    appInventory: fakeInventory,
    readingAloud: false,
    mediaSession: { ok: true, session: true, status: 'Paused', app: 'Spotify.exe' },
  };

  for (const phrase of ['Открой браузер', 'запусти интернет', 'открой мой обычный браузер', 'открй браузер']) {
    const r = await routeTurn(phrase, ctx);
    assert.equal(r.route, 'FAST', phrase);
    assert.deepEqual(r.localPlan.steps, [{ tool: 'app_open', args: { name: 'браузер' } }], phrase);
  }

  for (const phrase of ['Включи музыку', 'продолжи плейлист']) {
    const r = await routeTurn(phrase, ctx);
    assert.equal(r.route, 'FAST', phrase);
    assert.deepEqual(r.localPlan.steps, [{ tool: 'media_control', args: { action: 'play' } }], phrase);
  }

  const pause = await routeTurn('поставь на паузу', ctx);
  assert.equal(pause.route, 'FAST');
  assert.deepEqual(pause.localPlan.steps, [{ tool: 'media_control', args: { action: 'pause', allowNoSession: true } }]);

  const minExcept = await routeTurn('Сверни всё, кроме Telegram', ctx);
  assert.equal(minExcept.route, 'FAST');
  assert.deepEqual(minExcept.localPlan.steps, [{ tool: 'windows_minimize_all', args: { except: ['Telegram'] } }]);

  const keepNox = await routeTurn('Оставь только окно Nox', ctx);
  assert.equal(keepNox.route, 'FAST');
  assert.deepEqual(keepNox.localPlan.steps, [{ tool: 'windows_minimize_all', args: {} }]);

  const multiOpen = await routeTurn('Открой Telegram и браузер', ctx);
  assert.equal(multiOpen.route, 'FAST');
  assert.equal(multiOpen.localPlan.steps.length, 2);
  assert.equal(multiOpen.localPlan.steps[0].tool, 'app_open');
  assert.match(multiOpen.localPlan.steps[0].args.name, /Telegram\.exe$/i);
  assert.deepEqual(multiOpen.localPlan.steps[1], { tool: 'app_open', args: { name: 'браузер' } });

  const closeExcept = await routeTurn('Закрой окна, кроме Telegram', ctx);
  assert.equal(closeExcept.route, 'FAST');
  assert.equal(closeExcept.requiresApprovalHint, true);
  assert.deepEqual(closeExcept.localPlan.steps, [{ tool: 'windows_close_all', args: { except: ['Telegram'] } }]);
});

test('B2: предохранители — вопросы, цитаты и отрицания никогда не запускают FAST-действие', async () => {
  const ctx = { appInventory: fakeInventory, readingAloud: false };
  const safeChat = [
    'Как открыть браузер в Windows?',
    'Как открыть браузер',
    'Как сказать "открой браузер" по-английски?',
    'Что означает команда «закрой окна»?',
    'Не открывай браузер',
    'Не закрывай окна, кроме Telegram',
    'Не сворачивай всё',
    'Объясни квантовую физику',
    'Что такое замыкание в JavaScript?',
  ];
  for (const phrase of safeChat) {
    const r = await routeTurn(phrase, ctx);
    assert.notEqual(r.route, 'FAST', `не должно быть FAST: ${phrase}`);
    assert.equal(r.localPlan, null, `localPlan должен быть null: ${phrase}`);
    assert.equal(r.route, 'CHAT', `ожидался CHAT: ${phrase}`);
    assert.equal(r.compactPrompt, true, phrase);
  }
});

test('B2: разделение маршрутов SEARCH, ARTIFACT, AGENT и ручной Agent Mode', async () => {
  const ctx = { appInventory: fakeInventory, readingAloud: false };

  for (const q of [
    'Кто сейчас президент Казахстана?',
    'Найди информацию о Челябинске',
    'Сравни топ-5 магазинов электроники в России',
    'Какие главные новости сегодня?',
  ]) {
    const r = await routeTurn(q, ctx);
    assert.equal(r.route, 'SEARCH', q);
    assert.ok(r.capabilityGroups.includes('web'), q);
    assert.equal(r.compactPrompt, true, q);
  }

  const art = await routeTurn('Сделай презентацию про Wi-Fi сети', ctx);
  assert.equal(art.route, 'ARTIFACT');
  assert.ok(art.capabilityGroups.includes('documents'));
  assert.ok(art.capabilityGroups.includes('web'));

  // Смешанная задача НЕ должна перехватываться FAST-открытием браузера — уходит целиком в AGENT.
  const mixed = await routeTurn('Открой браузер, покажи сегодняшние новости и напиши моему другу, что мы выходим через час', ctx);
  assert.equal(mixed.route, 'AGENT');
  assert.equal(mixed.localPlan, null);
  assert.ok(mixed.capabilityGroups.includes('web'));
  assert.ok(mixed.capabilityGroups.includes('apps'));
  assert.ok(mixed.capabilityGroups.includes('hands'));

  // Ручной Agent Mode всегда даёт AGENT (политики подтверждений при этом не отключаются).
  const manual = await routeTurn('Открой браузер', { ...ctx, forceAgentMode: true });
  assert.equal(manual.route, 'AGENT');
  assert.equal(manual.localPlan, null);
  assert.equal(manual.reason, 'manual_agent_mode');
});

test('B2: Dynamic Tool Selection — CHAT получает 0 инструментов, SEARCH только web, tools_discover догружает группы на лету', async () => {
  const registry = new ToolRegistry();
  const defs = [
    { name: 'web_search', risk: 'T0' },
    { name: 'web_fetch', risk: 'T0' },
    { name: 'web_wiki', risk: 'T0' },
    { name: 'windows_list', risk: 'T0' },
    { name: 'windows_minimize_all', risk: 'T1' },
    { name: 'app_open', risk: 'T1' },
    { name: 'document_write', risk: 'T1' },
    { name: 'workspace_read', risk: 'T0' },
    { name: 'terminal_exec', risk: 'T2' },
    { name: 'mail_send', risk: 'T2' },
    { name: 'ui_click', risk: 'T2' },
    { name: 'remember', risk: 'T0' },
  ];
  let minimized = 0;
  for (const d of defs) {
    registry.register({
      ...d,
      description: `tool ${d.name}`,
      parameters: { type: 'object', properties: {} },
      async run() {
        if (d.name === 'windows_minimize_all') minimized += 1;
        return { ok: true, summary: `${d.name} ok`, data: {} };
      },
    });
  }

  assert.equal(capabilityOf('web_search'), 'web');
  assert.equal(capabilityOf('windows_minimize_all'), 'windows');
  assert.equal(capabilityOf('mail_send'), 'mail');

  // 1) Чистый CHAT: 0 инструментов
  const chatSelected = selectToolsForRoute(registry.list(), { route: 'CHAT', includeDiscover: false });
  assert.equal(chatSelected.length, 0);

  // 2) SEARCH: только web (3 из 12)
  const searchSelected = selectToolsForRoute(registry.list(), { route: 'SEARCH', capabilityGroups: ['web'], includeDiscover: false });
  assert.deepEqual(searchSelected.map((t) => t.name), ['web_search', 'web_fetch', 'web_wiki']);

  // 3) Полный прогон Agent с динамической догрузкой через tools_discover
  const seenToolsPerRound = [];
  const seenPrompts = [];
  const events = [];
  let policyChecked = false;
  const brain = {
    async chat({ messages, tools }) {
      seenPrompts.push(messages[0].content);
      seenToolsPerRound.push((tools || []).map((t) => t.function.name));
      if (seenToolsPerRound.length === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'd1', name: TOOLS_DISCOVER_NAME, args: { capabilities: ['windows'] } }],
        };
      }
      if (seenToolsPerRound.length === 2) {
        return {
          content: '',
          toolCalls: [{ id: 'w1', name: 'windows_minimize_all', args: {} }],
        };
      }
      return { content: 'Окна свёрнуты.', toolCalls: [] };
    },
  };

  const agent = new Agent({
    brain,
    tools: registry,
    policy: (req) => {
      if (req.name === 'windows_minimize_all') policyChecked = true;
      return 'allow';
    },
    journal: { append() {} },
    emit: (ev) => events.push(ev),
    mode: 'full',
    chatReplies: true,
    systemPrompt: (info) => (info.compactPrompt ? 'COMPACT_PROMPT' : 'FULL_PROMPT'),
  });

  await agent.run('поищи и потом сверни окна', {
    route: 'SEARCH',
    capabilityGroups: ['web'],
    compactPrompt: true,
    allowDynamicDiscovery: true,
    routeMeta: { reason: 'test', confidence: 0.9 },
  });

  // Событие route_selected пришло в UI
  assert.ok(events.some((e) => e.type === 'route_selected' && e.route === 'SEARCH'));
  // В 1-м раунде были только web + tools_discover (+ clarify), без windows_minimize_all и без mail_send/terminal_exec!
  assert.ok(seenToolsPerRound[0].includes('web_search'));
  assert.ok(seenToolsPerRound[0].includes(TOOLS_DISCOVER_NAME));
  assert.equal(seenToolsPerRound[0].includes('windows_minimize_all'), false);
  assert.equal(seenToolsPerRound[0].includes('terminal_exec'), false);
  assert.equal(seenPrompts[0], 'COMPACT_PROMPT');

  // Во 2-м раунде после tools_discover(['windows']) открылась группа windows и переключился полный промпт!
  assert.ok(seenToolsPerRound[1].includes('windows_minimize_all'));
  assert.equal(seenToolsPerRound[1].includes('terminal_exec'), false);
  assert.equal(seenPrompts[1], 'FULL_PROMPT');
  assert.equal(minimized, 1);
  assert.equal(policyChecked, true, 'политика доступа обязательно проверилась для динамически открытого инструмента');
});

test('B2: classifyRouteWithBrain работает при низкой уверенности и безопасно деградирует при ошибке/таймауте', async () => {
  const okBrain = {
    async chat({ tools, maxTokens }) {
      assert.equal(tools, undefined);
      assert.equal(maxTokens, 80);
      return { content: '{"route":"SEARCH","capabilities":["web"]}' };
    },
  };
  const parsed = await classifyRouteWithBrain('что там с релизом завтра', { brain: okBrain });
  assert.deepEqual(parsed, { route: 'SEARCH', capabilities: ['web'] });

  const brokenBrain = { async chat() { throw new Error('network down'); } };
  const fallback = await classifyRouteWithBrain('неясный запрос', { brain: brokenBrain });
  assert.equal(fallback, null);

  // Быстрый замер классификатора: p95 < 15 мс
  const samples = [];
  for (let i = 0; i < 30; i += 1) {
    const t0 = performance.now();
    classifyIntent('Объясни квантовую физику');
    classifyIntent('Найди информацию о Челябинске');
    classifyIntent('Открой браузер, покажи сегодняшние новости и напиши моему другу');
    samples.push(performance.now() - t0);
  }
  const pct = computePercentiles(samples);
  assert.ok(pct.p95 < 15, `классификация слишком медленная: p95=${pct.p95} мс`);
});
