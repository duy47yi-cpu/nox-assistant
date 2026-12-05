'use strict';

// Phase II — Этап B3 (P-03): модульный поиск (Brave / SearXNG / LLM-native / Google News / Wikipedia / Wikimedia),
// кэширование, backoff при 429/403, честные ошибки, отмена и авто-выгрузка BrowserPage по простою.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { SearchEngine, createSearchEngine } = require('../src/search/engine');
const {
  createBraveProvider,
  createSearxngProvider,
  createLlmNativeProvider,
  createGoogleNewsProvider,
  createWikipediaProvider,
  createWikimediaImagesProvider,
} = require('../src/search/providers');
const { webTools } = require('../src/tools/web');
const { BrowserPage, browserTools } = require('../src/tools/browser');

function mockRes({ status = 200, body = '' } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: { get: () => 'application/json' }, text: async () => text };
}

test('B3: Brave, SearXNG и LLM-native адаптеры возвращают нормализованную схему и поддерживают web/news/images', async () => {
  const braveCalls = [];
  const brave = createBraveProvider({
    apiKey: 'test-key',
    fetchImpl: async (url, init) => {
      braveCalls.push({ url, headers: init.headers });
      if (url.includes('/images/search')) {
        return mockRes({
          body: {
            results: [{
              url: 'https://example.org/chelyabinsk',
              title: 'Челябинск на закате',
              source: 'example.org',
              thumbnail: { src: 'https://img.example.org/thumb.jpg' },
              properties: { url: 'https://img.example.org/full.jpg', width: 800, height: 600 },
            }],
          },
        });
      }
      return mockRes({
        body: {
          web: {
            results: [{
              url: 'https://example.org/wiki#frag',
              title: 'Челябинск',
              description: 'Город на Южном Урале',
              page_age: '2026-11-20T10:00:00Z',
              meta_url: { hostname: 'example.org' },
            }],
          },
        },
      });
    },
  });
  assert.equal(brave.enabled, true);
  const bWeb = await brave.search('Челябинск', { kind: 'web', limit: 3 });
  assert.equal(braveCalls[0].headers['X-Subscription-Token'], 'test-key');
  assert.equal(bWeb.length, 1);
  assert.equal(bWeb[0].url, 'https://example.org/wiki');
  assert.equal(bWeb[0].provider, 'brave');
  assert.equal(bWeb[0].publishedAt, '2026-11-20T10:00:00.000Z');
  assert.ok(bWeb[0].id && bWeb[0].fetchedAt && bWeb[0].evidence);

  const bImg = await brave.search('Челябинск', { kind: 'images', limit: 2 });
  assert.equal(bImg[0].sourceType, 'image');
  assert.equal(bImg[0].thumbUrl, 'https://img.example.org/thumb.jpg');

  const searx = createSearxngProvider({
    baseUrl: 'http://127.0.0.1:8888/',
    fetchImpl: async (url) => {
      assert.match(url, /format=json/);
      assert.match(url, /categories=news/);
      return mockRes({
        body: {
          results: [{
            url: 'https://news.example/1',
            title: 'Свежая новость',
            content: 'Детали события',
            publishedDate: '2026-12-05T08:00:00Z',
            engines: ['google news'],
          }],
        },
      });
    },
  });
  const sNews = await searx.search('новости', { kind: 'news', limit: 3 });
  assert.equal(sNews[0].provider, 'searxng');
  assert.equal(sNews[0].sourceType, 'news');
  assert.equal(sNews[0].publishedAt, '2026-12-05T08:00:00.000Z');

  const llmNative = createLlmNativeProvider({
    searchFn: async (q) => [{ url: 'https://native.example/a', title: `Ответ по ${q}`, snippet: 'Факт' }],
  });
  const lWeb = await llmNative.search('Wi-Fi 7', { kind: 'web' });
  assert.equal(lWeb[0].provider, 'llm_native');
  assert.equal(lWeb[0].title, 'Ответ по Wi-Fi 7');
});

test('B3: SearchEngine — дедупликация, TTL-кэш, backoff при 429, честный отказ при сбое всех и отмена', async () => {
  let hitsA = 0;
  let hitsB = 0;
  let nowMs = 1_000_000;

  const pA = {
    name: 'provA',
    kinds: ['web'],
    priority: 100,
    enabled: true,
    async search() {
      hitsA += 1;
      if (hitsA === 1) {
        const err = new Error('429');
        err.code = 'rate_limit';
        throw err;
      }
      return [];
    },
  };
  const pB = {
    name: 'provB',
    kinds: ['web'],
    priority: 50,
    enabled: true,
    async search(q) {
      hitsB += 1;
      return [
        { id: '1', url: 'https://example.org/city/', title: q, snippet: 'Факт о городе', provider: 'provB', publishedAt: null, fetchedAt: new Date().toISOString(), sourceType: 'web', evidence: 'provB' },
        { id: '2', url: 'https://www.example.org/city', title: q, snippet: 'Более подробный факт о городе', provider: 'provB', publishedAt: '2026-12-01T00:00:00.000Z', fetchedAt: new Date().toISOString(), sourceType: 'web', evidence: 'provB' },
      ];
    },
  };

  const engine = new SearchEngine({ providers: [pA, pB], cacheTtlMs: 60000, now: () => nowMs });
  const r1 = await engine.webSearch('Челябинск');
  assert.equal(r1.ok, true);
  assert.equal(r1.cached, false);
  // Дубликаты (example.org/city/ и www.example.org/city) сливаются в один более полный результат
  assert.equal(r1.results.length, 1);
  assert.equal(r1.results[0].publishedAt, '2026-12-01T00:00:00.000Z');
  assert.match(r1.results[0].snippet, /подробный/);

  // Второй вызов с тем же запросом отдаётся из кэша
  const r2 = await engine.webSearch('Челябинск');
  assert.equal(r2.cached, true);
  assert.equal(hitsB, 1);

  // Новый запрос: provA в backoff и НЕ дёргается!
  const r3 = await engine.webSearch('Казахстан');
  assert.equal(r3.ok, true);
  assert.equal(hitsA, 1, 'провайдер в backoff не должен вызываться повторно');
  assert.equal(hitsB, 2);

  // Отмена через AbortSignal
  const ctrl = new AbortController();
  ctrl.abort();
  const cancelled = await engine.webSearch('отмена', { signal: ctrl.signal });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);

  // Все провайдеры упали -> ЧЕСТНЫЙ ok: false (НЕ фальшивая пустая выдача!)
  const broken = new SearchEngine({
    providers: [{ name: 'down', kinds: ['web'], priority: 10, enabled: true, async search() { throw new Error('offline'); } }],
  });
  const failRes = await broken.webSearch('что-нибудь');
  assert.equal(failRes.ok, false);
  assert.match(failRes.summary, /недоступен/);
});

test('B3: webTools с searchEngine подключает web_images и извлекает publishedAt в web_fetch', async () => {
  const engine = new SearchEngine({
    providers: [
      {
        name: 'mock',
        kinds: ['web', 'news', 'images'],
        priority: 90,
        enabled: true,
        async search(_q, { kind }) {
          if (kind === 'images') {
            return [{ id: 'i1', url: 'https://commons.wikimedia.org/wiki/File:X.jpg', title: 'X', snippet: 'X', provider: 'mock', sourceType: 'image', thumbUrl: 'https://img/x.jpg', imageUrl: 'https://img/x.jpg', license: 'CC BY-SA', evidence: 'mock' }];
          }
          return [{ id: 'w1', url: 'https://example.org/news', title: 'Новость', snippet: 'Текст', provider: 'mock', publishedAt: '2026-12-05T07:00:00.000Z', published: '2026-12-05T07:00:00.000Z', fetchedAt: '2026-12-05T10:00:00.000Z', sourceType: 'news', evidence: 'mock' }];
        },
      },
    ],
  });
  const tools = webTools({
    searchEngine: engine,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      text: async () => '<html><head><title>Статья</title><meta property="article:published_time" content="2026-12-04T15:30:00Z"></head><body><p>Полезный текст статьи.</p></body></html>',
      body: null,
    }),
  });
  const ws = tools.find((t) => t.name === 'web_search');
  const wi = tools.find((t) => t.name === 'web_images');
  const wf = tools.find((t) => t.name === 'web_fetch');
  assert.ok(wi, 'web_images должен быть зарегистрирован при передаче searchEngine');

  const sOut = await ws.run({ query: 'главные новости сегодня', news: true });
  assert.equal(sOut.ok, true);
  assert.equal(sOut.data.results[0].provider, 'mock');

  const iOut = await wi.run({ query: 'Челябинск', limit: 2 });
  assert.equal(iOut.ok, true);
  assert.equal(iOut.data.images[0].license, 'CC BY-SA');

  const fOut = await wf.run({ url: 'https://example.org/news' });
  assert.equal(fOut.ok, true);
  assert.equal(fOut.data.publishedAt, '2026-12-04T15:30:00.000Z');
});

test('B3: BrowserPage автоматически закрывает скрытое окно по idleMs и поддерживает browser_show', async () => {
  let destroyed = 0;
  let shown = 0;
  let visible = false;
  const makeWin = () => {
    const wc = new EventEmitter();
    wc.getURL = () => 'https://example.org/';
    wc.isLoading = () => false;
    wc.loadURL = async () => {};
    wc.stop = () => {};
    wc.setWindowOpenHandler = () => {};
    wc.executeJavaScript = async () => ({ url: 'https://example.org/', title: 'Ex', text: 'ok', textLength: 2, elements: [], moreBelow: false });
    let dead = false;
    return {
      webContents: wc,
      isDestroyed: () => dead,
      isVisible: () => visible,
      showInactive: () => { visible = true; shown += 1; },
      destroy: () => { dead = true; destroyed += 1; },
      close: () => { dead = true; destroyed += 1; },
    };
  };

  const page = new BrowserPage({ createWindow: makeWin, idleMs: 60, settleMs: 0 });
  const tools = browserTools(page, page, { enableReveal: true });
  const open = tools.find((t) => t.name === 'browser_open');
  const show = tools.find((t) => t.name === 'browser_show');
  assert.ok(show, 'browser_show должен быть добавлен при enableReveal: true');

  const res = await open.run({ url: 'https://example.org/' });
  assert.equal(res.ok, true);
  assert.equal(destroyed, 0);

  // Ждём idleMs — скрытое окно должно автоматически уничтожиться и освободить память.
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(destroyed, 1);

  // Повторное открытие + явный show: видимое окно не должно закрыться по suspendIfHidden.
  await open.run({ url: 'https://example.org/' });
  const showRes = await show.run({});
  assert.equal(showRes.ok, true);
  assert.equal(shown, 1);
  assert.equal(page.suspendIfHidden(), false);
  page.close();
  assert.equal(destroyed, 2);
});

test('B3 (LIVE): реальный модульный поиск RU/EN + новости + изображения возвращают живые результаты', async () => {
  const engine = createSearchEngine({ timeoutMs: 6000 });
  const [city, news, enTech, imgs] = await Promise.all([
    engine.webSearch('Челябинск население', { limit: 5 }),
    engine.newsSearch('главные новости сегодня', { limit: 5 }),
    engine.webSearch('Wi-Fi 7 standard', { limit: 5 }),
    engine.imageSearch('Chelyabinsk', { limit: 4 }),
  ]);

  assert.equal(city.ok, true, city.summary);
  assert.ok(city.results.length >= 2, `ожидались живые результаты по Челябинску, получено ${city.results.length}`);
  assert.equal(news.ok, true, news.summary);
  assert.ok(news.results.length >= 3, `ожидались живые новости, получено ${news.results.length}`);
  assert.ok(news.results.some((r) => Boolean(r.publishedAt)), 'у новостей должна быть дата публикации');
  assert.equal(enTech.ok, true, enTech.summary);
  assert.ok(enTech.results.length >= 2);
  assert.equal(imgs.ok, true, imgs.summary);
  assert.ok(imgs.results.length >= 2, `ожидались реальные фото Челябинска, получено ${imgs.results.length}`);
  assert.ok(imgs.results.every((img) => img.thumbUrl && img.license));
});
