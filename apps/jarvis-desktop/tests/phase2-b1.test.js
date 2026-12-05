'use strict';

// Phase II — Этап B1 (P-01): тесты исправлений reasoning:off, музыки/SMTC-first,
// контекстной паузы, выбора системного браузера Windows, быстрых окон с except и TurnTimer.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { DeepSeekClient } = require('../src/brain/deepseek');
const { createRouter } = require('../src/brain/tiers');
const { DEFAULT_MODELS } = require('../../nox-server/models');
const { isMusicRequest, isResumeMusicRequest } = require('../src/music/intent');
const { isContextualMusicQuery, pickMusicPlan } = require('../src/music/context');
const { parseOffline } = require('../src/shortcuts/offline');
const { resolveLocalTurnAsync } = require('../src/shortcuts/scenarios');
const { parseLine, probeMediaSession } = require('../src/tools/media');
const { detectDefaultBrowserExe, findBrowserExe, clearBrowserCache } = require('../src/tools/system');
const { desktopToolsFactory, expandExceptTokens } = require('../src/tools/desktop');
const { windowsCloseTools } = require('../src/tools/windows-close');
const { createPsHost } = require('../src/tools/ps-host');
const { TurnTimer, computePercentiles } = require('../src/perf/metrics');

test('B1: reasoning:off реально отправляется при fast/low (пустой levelFields: {}) и фиксируется ttftMs', async () => {
  const bodies = [];
  const fetchImpl = async (_u, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'готово' } }] }), { status: 200 });
  };
  const fast = new DeepSeekClient({ baseUrl: 'https://api.deepinfra.com/v1/openai', apiKey: 'k', model: 'm-fast', reasoning: 'off', fetchImpl });
  const smart = new DeepSeekClient({ baseUrl: 'https://api.deepinfra.com/v1/openai', apiKey: 'k', model: 'm-smart', reasoning: 'off', fetchImpl });
  const router = createRouter({ clients: { fast, smart }, getSettings: () => ({ modelTier: 'fast', thinking: 'low' }) });

  const resFast = await router.chat({ messages: [{ role: 'user', content: 'привет' }] });
  assert.equal(bodies[0].reasoning_effort, 'none');
  assert.deepEqual(bodies[0].chat_template_kwargs, { thinking: false });
  assert.equal(typeof resFast.stats.ttftMs, 'number');
  assert.ok(resFast.stats.ttftMs >= 0);

  // При явном thinking: 'medium' явные поля уровня имеют приоритет и не перебиваются reasoning:off.
  await router.chat({ messages: [{ role: 'user', content: 'сложно' }], tier: 'fast', thinking: 'medium' });
  assert.equal(bodies[1].reasoning_effort, 'medium');
  assert.equal(bodies[1].chat_template_kwargs, undefined);

  // На сервере Nox модель fast/low также отключает лишние размышления.
  assert.equal(DEFAULT_MODELS.fast.levels.low.reasoning_effort, 'none');
  assert.deepEqual(DEFAULT_MODELS.fast.levels.low.chat_template_kwargs, { thinking: false });
});

test('B1: повелительные музыкальные фразы и «продолжи плейлист» распознаются, вопросы и отрицания — нет', () => {
  for (const phrase of ['Включи музыку', 'включай музыку', 'запусти музыку', 'продолжи плейлист', 'возобнови музыку', 'вруби музыку']) {
    assert.equal(isMusicRequest(phrase), true, `ожидалось true для: ${phrase}`);
    assert.equal(isContextualMusicQuery(phrase), true, `контекстная музыка: ${phrase}`);
  }
  assert.equal(isResumeMusicRequest('продолжи плейлист'), true);
  assert.equal(isResumeMusicRequest('возобнови музыку'), true);
  assert.equal(isResumeMusicRequest('сними с паузы'), true);

  for (const nope of ['как включить музыку', 'как включить музыку?', 'не включай музыку', 'не продолжай плейлист', 'выключи музыку']) {
    assert.equal(isMusicRequest(nope), false, `ожидалось false для: ${nope}`);
  }
});

test('B1: SMTC-first возобновляет текущий плеер на паузе за 1 шаг media_control, а без сессии — идёт в сервис', async () => {
  const pausedSession = { ok: true, session: true, status: 'Paused', app: 'Spotify.exe' };
  const plan = pickMusicPlan({ phrase: 'Включи музыку', mediaSession: pausedSession, musicService: 'youtube' });
  assert.equal(plan.resumedPlayer, true);
  assert.deepEqual(plan.steps, [{ tool: 'media_control', args: { action: 'play' } }]);
  assert.match(plan.summaryReply, /Spotify/);

  const resumePlan = await resolveLocalTurnAsync('продолжи плейлист', { mediaSession: pausedSession, readingAloud: false });
  assert.ok(resumePlan);
  assert.equal(resumePlan.source, 'music-context');
  assert.deepEqual(resumePlan.steps, [{ tool: 'media_control', args: { action: 'play' } }]);

  // Если пользователь явно просит другое настроение — SMTC не перебивает новый подбор.
  const moodPlan = pickMusicPlan({ phrase: 'включи бодрую музыку для тренировки', mediaSession: pausedSession, musicService: 'youtube' });
  assert.equal(moodPlan.mood, 'workout_energy');
  assert.equal(moodPlan.steps[0].tool, 'youtube_play');

  // Без активной SMTC-сессии — штатный fallback на предпочитаемый сервис.
  const noSessionPlan = pickMusicPlan({ phrase: 'Включи музыку', mediaSession: { ok: true, session: false }, musicService: 'yandex' });
  assert.equal(noSessionPlan.steps[0].tool, 'url_open');
  assert.match(noSessionPlan.steps[0].args.url, /music\.yandex\.ru/);
});

test('B1: «поставь на паузу» и «пауза» выбирают media_control, когда читалка не активна', async () => {
  assert.deepEqual(parseOffline('поставь на паузу', { readingAloud: false }).steps, [{ tool: 'media_control', args: { action: 'pause', allowNoSession: true } }]);
  assert.deepEqual(parseOffline('пауза', { readingAloud: false }).steps, [{ tool: 'media_control', args: { action: 'pause', allowNoSession: true } }]);
  assert.deepEqual(parseOffline('поставь на паузу', { readingAloud: true }).steps, [{ tool: 'read_clipboard_aloud', args: { action: 'pause' } }]);
  assert.deepEqual(parseOffline('пауза', { readingAloud: true }).steps, [{ tool: 'read_clipboard_aloud', args: { action: 'pause' } }]);

  const localPause = await resolveLocalTurnAsync('поставь на паузу', { readingAloud: false });
  assert.ok(localPause);
  assert.deepEqual(localPause.steps, [{ tool: 'media_control', args: { action: 'pause', allowNoSession: true } }]);
});

test('B1: parseLine и probeMediaSession извлекают статус и имя плеера', async () => {
  assert.deepEqual(parseLine('STATUS=Paused APP=Spotify.exe'), { session: true, ok: true, status: 'Paused', app: 'Spotify.exe' });
  const probed = await probeMediaSession({
    runner: async () => ({ ok: true, data: { stdout: 'STATUS=Playing APP=msedge.exe\n' } }),
  });
  assert.deepEqual(probed, { ok: true, session: true, status: 'Playing', app: 'msedge.exe' });
});

test('B1: detectDefaultBrowserExe читает UserChoice ProgId и выбирает системный браузер вместо жёсткого списка', () => {
  clearBrowserCache();
  const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const queryReg = (key, valueName) => {
    if (key.endsWith('UserChoice') && valueName === 'ProgId') return '    ProgId    REG_SZ    MSEdgeHTM\r\n';
    if (key.includes('MSEdgeHTM\\shell\\open\\command')) return `    (Default)    REG_SZ    "${edgeExe}" --single-argument %1\r\n`;
    return '';
  };
  const found = detectDefaultBrowserExe({
    exists: (p) => p === edgeExe,
    queryReg,
    bypassCache: true,
  });
  assert.equal(found, edgeExe);

  // Живая проверка на Windows: findBrowserExe возвращает существующий путь (на машине с Edge по умолчанию — msedge.exe).
  if (process.platform === 'win32') {
    const live = findBrowserExe();
    assert.ok(live && path.isAbsolute(live), `ожидался абсолютный путь браузера, получено: ${live}`);
  }
});

test('B1: windows_minimize_all и windows_close_all поддерживают параметр except с алиасами', async () => {
  const tokens = expandExceptTokens(['Телеграм', 'браузер']);
  assert.ok(tokens.includes('telegram'));
  assert.ok(tokens.includes('msedge'));
  assert.ok(tokens.includes('chrome'));

  let minEnv = null;
  const dTools = desktopToolsFactory({
    keepPids: () => [100, 101],
    runner: async (_script, env) => {
      minEnv = env;
      return { ok: true, summary: 'ok', data: { stdout: JSON.stringify({ checked: 2, open: 0, own: 1, ownOpen: 0, kept: 1 }) } };
    },
  });
  const min = dTools.find((t) => t.name === 'windows_minimize_all');
  const minRes = await min.run({ except: ['Telegram'] });
  assert.equal(minRes.ok, true);
  assert.equal(minEnv.NOX_KEEP_PIDS, '100,101');
  assert.match(minEnv.NOX_EXCEPT, /telegram/);
  const minVer = await min.verify({ except: ['Telegram'] }, minRes);
  assert.equal(minVer.status, 'confirmed');
  assert.match(minVer.evidence, /оставлены открытыми: 1/);

  let closeEnv = null;
  const [closeAll] = windowsCloseTools({
    keepPids: () => [100, 101],
    fastKeep: true,
    runner: async (_script, env) => {
      closeEnv = env;
      return { ok: true, summary: 'ok', data: { stdout: '[]' } };
    },
  });
  assert.equal(closeAll.risk, 'T2');
  assert.match(closeAll.explain({ except: ['Telegram'] }), /кроме Telegram/);
  const closeRes = await closeAll.run({ except: ['Telegram'] });
  assert.equal(closeRes.ok, true);
  assert.equal(closeEnv.JARVIS_KEEP_FAST, '1');
  assert.match(closeEnv.JARVIS_EXCEPT_TOKENS, /telegram/);
});

test('B1: windows_minimize_all (dry-run) на тёплом psHost исполняется повторно без ошибок Add-Type и быстрее 150 мс', { skip: process.platform !== 'win32' }, async (t) => {
  const host = createPsHost({ idleMs: 5000 });
  t.after(() => host.close());
  const dTools = desktopToolsFactory({ runner: host.run, keepPids: () => [process.pid, process.ppid] });
  const min = dTools.find((x) => x.name === 'windows_minimize_all');
  process.env.NOX_MINIMIZE_DRY = '1';
  try {
    // Первый вызов прогревает psHost и Add-Type
    const warm = await min.run({ except: ['Telegram'] });
    assert.equal(warm.ok, true, warm.summary);
    // Повторные вызовы не должны падать с "type already exists" и должны быть быстрыми
    const samples = [];
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      const res = await min.run({ except: ['Telegram'] });
      samples.push(performance.now() - start);
      assert.equal(res.ok, true, res.summary);
      const parsed = JSON.parse(res.data.stdout);
      assert.equal(parsed.dry, true);
    }
    const stats = computePercentiles(samples);
    assert.ok(stats.p50 < 150, `ожидалось p50 < 150 мс на тёплом psHost без WMI, получено ${stats.p50} мс`);
  } finally {
    delete process.env.NOX_MINIMIZE_DRY;
  }
});

test('B1: TurnTimer и computePercentiles точно считают стадии и перцентили p50/p95/p99', () => {
  const timer = new TurnTimer(1000);
  timer.mark('route_selected', 1008);
  timer.toolStart('t1', 'media_control', 1010);
  timer.toolEnd('t1', { verifyMs: 5, ok: true }, 1035);
  timer.mark('first_meaningful_output', 1040);
  const out = timer.finish(1045);
  assert.deepEqual(out, {
    routeMs: 8,
    firstOutputMs: 40,
    firstToolMs: 10,
    toolResultMs: 35,
    toolWallMs: 25,
    verifyMs: 5,
    totalMs: 45,
    toolCalls: 1,
  });

  const pct = computePercentiles([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  assert.equal(pct.count, 10);
  assert.equal(pct.min, 10);
  assert.equal(pct.p50, 50);
  assert.equal(pct.p95, 100);
  assert.equal(pct.p99, 100);
  assert.equal(pct.max, 100);
});
