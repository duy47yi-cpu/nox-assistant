'use strict';

// Модульные провайдеры поиска для Nox Assistant:
// - Brave Search API (web / news / images) — при наличии BRAVE_SEARCH_API_KEY
// - SearXNG JSON API (general / news / images) — при наличии NOX_SEARXNG_URL
// - LLM-native search адаптер (provider-neutral интерфейс)
// - Google News RSS (бесплатный, без ключа, RU/EN новости и актуальные события с датами)
// - Wikipedia MediaWiki Search API (бесплатный, без ключа, RU/EN энциклопедические факты)
// - Wikimedia Commons Image Search API (бесплатный, без ключа, лицензии и авторство)

const crypto = require('crypto');
const { parseRss } = require('../news/rss');

const SEARCH_UA = 'NoxAssistant/0.1 (Windows; +https://github.com/nox-assistant)';
const MAX_RESULTS_DEFAULT = 6;
const MAX_BODY_BYTES = 512 * 1024;

class ProviderError extends Error {
  constructor(message, { code = 'error', status = null, retryable = true, backoffMs = 0 } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.backoffMs = backoffMs;
  }
}

function detectLanguage(query) {
  return /[а-яё]/i.test(String(query || '')) ? 'ru' : 'en';
}

function cleanText(raw, maxLen = 400) {
  const s = String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function normalizeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    u.hash = '';
    if (u.href.length > 2048) return null;
    return u.href;
  } catch {
    return null;
  }
}

function normalizeDate(raw) {
  if (!raw) return null;
  const ts = Date.parse(String(raw));
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

function stableId(url) {
  return crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 12);
}

function makeNormalizedResult({
  url,
  title,
  snippet = '',
  provider,
  publishedAt = null,
  sourceType = 'web',
  evidence = '',
  sourceName = '',
  extra = {},
}) {
  const cleanUrl = normalizeHttpUrl(url);
  if (!cleanUrl) return null;
  const cleanTitle = cleanText(title, 220) || new URL(cleanUrl).hostname;
  const cleanSnippet = cleanText(snippet, 420);
  const pub = normalizeDate(publishedAt);
  const fetchedAt = new Date().toISOString();
  return {
    id: stableId(cleanUrl),
    url: cleanUrl,
    title: cleanTitle,
    snippet: cleanSnippet,
    provider: String(provider || 'unknown'),
    publishedAt: pub,
    ...(pub ? { published: pub } : {}),
    fetchedAt,
    sourceType,
    evidence: evidence || `${provider}${sourceName ? ` (${sourceName})` : ''}${pub ? `, ${pub.slice(0, 10)}` : ''}`,
    ...(sourceName ? { sourceName } : {}),
    ...extra,
  };
}

async function fetchJsonOrText(fetchImpl, url, { headers = {}, signal, timeoutMs = 5000, expectJson = true } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) { clearTimeout(timer); throw new ProviderError('остановлено', { code: 'aborted', retryable: false }); }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': SEARCH_UA, ...headers },
      signal: controller.signal,
    });
    if (res.status === 429) throw new ProviderError('превышен лимит запросов (HTTP 429)', { code: 'rate_limit', status: 429, backoffMs: 120000 });
    if (res.status === 202 || res.status === 403) throw new ProviderError(`доступ ограничен (HTTP ${res.status})`, { code: 'blocked', status: res.status, backoffMs: 120000 });
    if (res.status === 401) throw new ProviderError('неверный ключ API (HTTP 401)', { code: 'auth', status: 401, retryable: false, backoffMs: 300000 });
    if (!res.ok) throw new ProviderError(`HTTP ${res.status}`, { code: 'http', status: res.status });
    const raw = await res.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES * 4) {
      throw new ProviderError('слишком большой ответ провайдера', { code: 'too_large' });
    }
    return expectJson ? JSON.parse(raw) : raw;
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    if (signal && signal.aborted) throw new ProviderError('остановлено', { code: 'aborted', retryable: false });
    if (err && err.name === 'AbortError') throw new ProviderError('таймаут провайдера', { code: 'timeout' });
    throw new ProviderError(err && err.message ? err.message : 'сетевой сбой', { code: 'network' });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// ── 1. Brave Search API (web, news, images) ──────────────────────────────────
function createBraveProvider({ apiKey = '', fetchImpl = globalThis.fetch } = {}) {
  const key = String(apiKey || '').trim();
  const enabled = Boolean(key);
  return {
    name: 'brave',
    kinds: ['web', 'news', 'images'],
    priority: 100,
    enabled,
    cost: 'api_key',
    privacy: 'Brave Search API (без пользовательских cookies)',
    async search(query, { kind = 'web', limit = MAX_RESULTS_DEFAULT, lang, signal, timeoutMs = 5000 } = {}) {
      if (!enabled) throw new ProviderError('BRAVE_SEARCH_API_KEY не задан', { code: 'unconfigured', retryable: false });
      const resolvedLang = lang || detectLanguage(query);
      const endpoint = kind === 'news'
        ? 'https://api.search.brave.com/res/v1/news/search'
        : kind === 'images'
          ? 'https://api.search.brave.com/res/v1/images/search'
          : 'https://api.search.brave.com/res/v1/web/search';
      const url = new URL(endpoint);
      url.searchParams.set('q', query);
      url.searchParams.set('count', String(Math.min(10, Math.max(1, limit))));
      if (kind !== 'images') url.searchParams.set('search_lang', resolvedLang);
      const json = await fetchJsonOrText(fetchImpl, url.href, {
        headers: { Accept: 'application/json', 'X-Subscription-Token': key },
        signal,
        timeoutMs,
        expectJson: true,
      });
      if (kind === 'images') {
        const list = Array.isArray(json.results) ? json.results : [];
        return list.slice(0, limit).map((item) => makeNormalizedResult({
          url: item.url || item.source,
          title: item.title,
          snippet: item.description || item.title || '',
          provider: 'brave',
          sourceType: 'image',
          sourceName: item.source || '',
          extra: {
            imageUrl: normalizeHttpUrl(item.properties && item.properties.url) || normalizeHttpUrl(item.url),
            thumbUrl: normalizeHttpUrl(item.thumbnail && item.thumbnail.src) || normalizeHttpUrl(item.properties && item.properties.url),
            width: Number(item.properties && item.properties.width) || null,
            height: Number(item.properties && item.properties.height) || null,
            license: 'Веб-поиск изображений',
            author: cleanText(item.source || '', 120),
          },
        })).filter((r) => r && r.thumbUrl);
      }
      const list = kind === 'news'
        ? (Array.isArray(json.results) ? json.results : [])
        : (Array.isArray(json.web && json.web.results) ? json.web.results : []);
      return list.slice(0, limit).map((item) => makeNormalizedResult({
        url: item.url,
        title: item.title,
        snippet: item.description || (Array.isArray(item.extra_snippets) ? item.extra_snippets[0] : ''),
        provider: 'brave',
        publishedAt: item.page_age || item.age || null,
        sourceType: kind === 'news' ? 'news' : 'web',
        sourceName: (item.meta_url && item.meta_url.hostname) || '',
      })).filter(Boolean);
    },
  };
}

// ── 2. SearXNG JSON Search API (general, news, images) ───────────────────────
function createSearxngProvider({ baseUrl = '', fetchImpl = globalThis.fetch } = {}) {
  const rawBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  let validBase = '';
  if (rawBase) {
    try {
      const u = new URL(rawBase);
      if (u.protocol === 'http:' || u.protocol === 'https:') validBase = u.href.replace(/\/+$/, '');
    } catch { /* невалидный URL */ }
  }
  const enabled = Boolean(validBase);
  return {
    name: 'searxng',
    kinds: ['web', 'news', 'images'],
    priority: 95,
    enabled,
    cost: 'self_hosted_free',
    privacy: 'Собственный/доверенный экземпляр SearXNG без трекинга',
    async search(query, { kind = 'web', limit = MAX_RESULTS_DEFAULT, lang, signal, timeoutMs = 5000 } = {}) {
      if (!enabled) throw new ProviderError('NOX_SEARXNG_URL не задан', { code: 'unconfigured', retryable: false });
      const resolvedLang = lang || detectLanguage(query);
      const url = new URL(`${validBase}/search`);
      url.searchParams.set('q', query);
      url.searchParams.set('format', 'json');
      url.searchParams.set('categories', kind === 'news' ? 'news' : kind === 'images' ? 'images' : 'general');
      url.searchParams.set('language', resolvedLang === 'ru' ? 'ru-RU' : 'en-US');
      const json = await fetchJsonOrText(fetchImpl, url.href, {
        headers: { Accept: 'application/json' },
        signal,
        timeoutMs,
        expectJson: true,
      });
      const list = Array.isArray(json.results) ? json.results : [];
      if (kind === 'images') {
        return list.slice(0, limit).map((item) => makeNormalizedResult({
          url: item.url || item.img_src,
          title: item.title,
          snippet: item.content || item.title || '',
          provider: 'searxng',
          sourceType: 'image',
          sourceName: item.engine || '',
          extra: {
            imageUrl: normalizeHttpUrl(item.img_src),
            thumbUrl: normalizeHttpUrl(item.thumbnail_src || item.img_src),
            width: null,
            height: null,
            license: item.engine ? `SearXNG (${item.engine})` : 'SearXNG',
            author: cleanText(item.author || item.engine || '', 120),
          },
        })).filter((r) => r && r.thumbUrl);
      }
      return list.slice(0, limit).map((item) => makeNormalizedResult({
        url: item.url,
        title: item.title,
        snippet: item.content || '',
        provider: 'searxng',
        publishedAt: item.publishedDate || null,
        sourceType: kind === 'news' ? 'news' : 'web',
        sourceName: Array.isArray(item.engines) ? item.engines.join(', ') : (item.engine || ''),
      })).filter(Boolean);
    },
  };
}

// ── 3. Provider-neutral LLM Native Web Search адаптер ────────────────────────
function createLlmNativeProvider({ searchFn = null, name = 'llm_native' } = {}) {
  const enabled = typeof searchFn === 'function';
  return {
    name,
    kinds: ['web', 'news'],
    priority: 90,
    enabled,
    cost: 'provider_included',
    privacy: 'Встроенный поиск настроенного провайдера ИИ',
    async search(query, opts = {}) {
      if (!enabled) throw new ProviderError('встроенный поиск провайдера не подключён', { code: 'unconfigured', retryable: false });
      const raw = await searchFn(query, opts);
      const list = Array.isArray(raw) ? raw : [];
      return list.slice(0, opts.limit || MAX_RESULTS_DEFAULT).map((item) => makeNormalizedResult({
        url: item.url,
        title: item.title,
        snippet: item.snippet || item.description || '',
        provider: name,
        publishedAt: item.publishedAt || item.published || null,
        sourceType: opts.kind === 'news' ? 'news' : 'web',
        sourceName: item.sourceName || '',
      })).filter(Boolean);
    },
  };
}

// ── 4. Google News RSS (бесплатный, без ключа, RU/EN, проверен вживую ~996 мс)
function createGoogleNewsProvider({ fetchImpl = globalThis.fetch } = {}) {
  return {
    name: 'google_news',
    kinds: ['news', 'web'],
    priority: 70,
    enabled: true,
    cost: 'free_keyless',
    privacy: 'Публичный RSS без аккаунта и cookies',
    async search(query, { kind = 'news', limit = MAX_RESULTS_DEFAULT, lang, signal, timeoutMs = 5000 } = {}) {
      const resolvedLang = lang || detectLanguage(query);
      const hl = resolvedLang === 'ru' ? 'ru' : 'en-US';
      const gl = resolvedLang === 'ru' ? 'RU' : 'US';
      const ceid = resolvedLang === 'ru' ? 'RU:ru' : 'US:en';
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;
      const xml = await fetchJsonOrText(fetchImpl, url, {
        headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
        signal,
        timeoutMs,
        expectJson: false,
      });
      const parsed = parseRss(xml, { limit: Math.min(20, limit * 2) });
      if (!parsed.ok) throw new ProviderError('не удалось разобрать RSS новостей', { code: 'parse' });
      const out = [];
      for (const item of parsed.items) {
        if (out.length >= limit) break;
        const titleStr = cleanText(item.title, 220);
        const dashIdx = titleStr.lastIndexOf(' - ');
        const sourceName = dashIdx > 10 ? titleStr.slice(dashIdx + 3).trim() : '';
        const cleanTitle = dashIdx > 10 ? titleStr.slice(0, dashIdx).trim() : titleStr;
        const rec = makeNormalizedResult({
          url: item.link,
          title: cleanTitle,
          snippet: item.summary || cleanTitle,
          provider: 'google_news',
          publishedAt: item.date || null,
          sourceType: 'news',
          sourceName,
        });
        if (rec) out.push(rec);
      }
      return out;
    },
  };
}

// ── 5. Wikipedia MediaWiki Search API (бесплатный, RU/EN, проверен ~616–655 мс)
function createWikipediaProvider({ fetchImpl = globalThis.fetch } = {}) {
  return {
    name: 'wikipedia',
    kinds: ['web'],
    priority: 65,
    enabled: true,
    cost: 'free_keyless',
    privacy: 'Открытый MediaWiki API без аккаунта и cookies',
    async search(query, { limit = MAX_RESULTS_DEFAULT, lang, signal, timeoutMs = 5000 } = {}) {
      const resolvedLang = lang || detectLanguage(query);
      const url = `https://${resolvedLang}.wikipedia.org/w/api.php?action=query&list=search&utf8=1&format=json&srprop=snippet|timestamp&srlimit=${Math.min(8, Math.max(1, limit))}&srsearch=${encodeURIComponent(query)}`;
      const json = await fetchJsonOrText(fetchImpl, url, {
        headers: { Accept: 'application/json' },
        signal,
        timeoutMs,
        expectJson: true,
      });
      const list = Array.isArray(json && json.query && json.query.search) ? json.query.search : [];
      return list.slice(0, limit).map((hit) => {
        const title = String(hit.title || '').trim();
        if (!title) return null;
        const pageUrl = `https://${resolvedLang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
        return makeNormalizedResult({
          url: pageUrl,
          title,
          snippet: cleanText(hit.snippet || '', 360),
          provider: 'wikipedia',
          publishedAt: hit.timestamp || null,
          sourceType: 'encyclopedia',
          sourceName: `Wikipedia (${resolvedLang})`,
        });
      }).filter(Boolean);
    },
  };
}

// ── 6. Wikimedia Commons Image Search API (бесплатный, с лицензиями и авторами)
const BAD_IMAGE_RE = /\.(?:svg|pdf|ogg|ogv|webm|djvu|tif|tiff|ico)$/i;
const BAD_TITLE_RE = /(?:flag of|coat of arms|emblem|logo|icon|map of|locator|diagram|signature|stamp|seal of|герб|флаг|схема|логотип|подпись)/i;

function createWikimediaImagesProvider({ fetchImpl = globalThis.fetch } = {}) {
  return {
    name: 'wikimedia',
    kinds: ['images'],
    priority: 75,
    enabled: true,
    cost: 'free_keyless',
    privacy: 'Wikimedia Commons API (свободные лицензии и атрибуция)',
    async search(query, { limit = 6, signal, timeoutMs = 5000 } = {}) {
      const url = new URL('https://commons.wikimedia.org/w/api.php');
      url.searchParams.set('action', 'query');
      url.searchParams.set('format', 'json');
      url.searchParams.set('generator', 'search');
      url.searchParams.set('gsrnamespace', '6');
      url.searchParams.set('gsrlimit', String(Math.min(18, Math.max(8, limit * 3))));
      url.searchParams.set('gsrsearch', `filetype:bitmap ${query}`);
      url.searchParams.set('prop', 'imageinfo');
      url.searchParams.set('iiprop', 'url|size|mime|extmetadata');
      url.searchParams.set('iiurlwidth', '640');
      const json = await fetchJsonOrText(fetchImpl, url.href, {
        headers: { Accept: 'application/json' },
        signal,
        timeoutMs,
        expectJson: true,
      });
      const pages = Object.values((json && json.query && json.query.pages) || {});
      pages.sort((a, b) => (Number(a.index) || 999) - (Number(b.index) || 999));
      const out = [];
      for (const page of pages) {
        if (out.length >= limit) break;
        const title = String(page.title || '').replace(/^File:/i, '');
        if (!title || BAD_IMAGE_RE.test(title) || BAD_TITLE_RE.test(title)) continue;
        const info = Array.isArray(page.imageinfo) ? page.imageinfo[0] : null;
        if (!info) continue;
        const mime = String(info.mime || '').toLowerCase();
        if (!/^image\/(jpeg|jpg|png|webp)$/.test(mime)) continue;
        const width = Number(info.thumbwidth || info.width) || 0;
        const height = Number(info.thumbheight || info.height) || 0;
        if (width < 220 || height < 140) continue;
        const meta = info.extmetadata || {};
        const license = cleanText(meta.LicenseShortName && meta.LicenseShortName.value, 80) || 'Wikimedia Commons';
        const author = cleanText(meta.Artist && meta.Artist.value, 120);
        const description = cleanText(meta.ImageDescription && meta.ImageDescription.value, 220);
        const thumbUrl = normalizeHttpUrl(info.thumburl || info.url);
        const imageUrl = normalizeHttpUrl(info.url || info.thumburl);
        const descUrl = normalizeHttpUrl(info.descriptionurl || info.url);
        if (!thumbUrl || !descUrl) continue;
        const rec = makeNormalizedResult({
          url: descUrl,
          title: title.replace(/\.[^.]+$/, '').replace(/_/g, ' '),
          snippet: description || title,
          provider: 'wikimedia',
          sourceType: 'image',
          sourceName: 'Wikimedia Commons',
          evidence: `Wikimedia Commons · ${license}${author ? ` · ${author}` : ''}`,
          extra: {
            imageUrl,
            thumbUrl,
            width,
            height,
            mime,
            license,
            author,
            description,
          },
        });
        if (rec) out.push(rec);
      }
      return out;
    },
  };
}

module.exports = {
  ProviderError,
  detectLanguage,
  cleanText,
  normalizeHttpUrl,
  normalizeDate,
  makeNormalizedResult,
  createBraveProvider,
  createSearxngProvider,
  createLlmNativeProvider,
  createGoogleNewsProvider,
  createWikipediaProvider,
  createWikimediaImagesProvider,
};
