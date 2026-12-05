'use strict';

// Модульный поисковый движок Nox:
// - разделение Web Search / News Search / Image Search
// - параллельный опрос активных провайдеров с таймаутами и отменой
// - ограниченный TTL-кэш, дедупликация, рейтинг свежести и честная диагностика ошибок
// - per-provider backoff при 429/403/202 без обхода антибот-механизмов

const {
  ProviderError,
  detectLanguage,
  createBraveProvider,
  createSearxngProvider,
  createLlmNativeProvider,
  createGoogleNewsProvider,
  createWikipediaProvider,
  createWikimediaImagesProvider,
} = require('./providers');

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_CACHE_MAX = 120;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_BACKOFF_MS = 2 * 60 * 1000;

function canonicalUrlKey(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${host}${pathname}${u.search}`;
  } catch {
    return String(rawUrl || '').toLowerCase();
  }
}

class SearchEngine {
  constructor({
    providers = [],
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    cacheMax = DEFAULT_CACHE_MAX,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    now = () => Date.now(),
  } = {}) {
    this.providers = Array.isArray(providers) ? providers : [];
    this.cacheTtlMs = cacheTtlMs;
    this.cacheMax = cacheMax;
    this.timeoutMs = timeoutMs;
    this.now = now;
    this._cache = new Map();
    this._backoffUntil = new Map();
  }

  providersInfo() {
    const current = this.now();
    return this.providers.map((p) => ({
      name: p.name,
      kinds: p.kinds,
      priority: p.priority,
      enabled: Boolean(p.enabled),
      cost: p.cost || 'unknown',
      privacy: p.privacy || '',
      backedOff: (this._backoffUntil.get(p.name) || 0) > current,
    }));
  }

  clearCache() {
    this._cache.clear();
  }

  _cacheGet(key) {
    const entry = this._cache.get(key);
    if (!entry) return null;
    if (this.now() - entry.at > this.cacheTtlMs) {
      this._cache.delete(key);
      return null;
    }
    return entry.value;
  }

  _cacheSet(key, value) {
    if (this.cacheTtlMs <= 0 || this.cacheMax <= 0) return;
    if (this._cache.size >= this.cacheMax) {
      const oldestKey = this._cache.keys().next().value;
      if (oldestKey !== undefined) this._cache.delete(oldestKey);
    }
    this._cache.set(key, { at: this.now(), value });
  }

  _pickProviders(kind) {
    const current = this.now();
    const active = this.providers
      .filter((p) => p && p.enabled && Array.isArray(p.kinds) && p.kinds.includes(kind))
      .filter((p) => (this._backoffUntil.get(p.name) || 0) <= current)
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));
    return active;
  }

  async _runKind(kind, rawQuery, { limit = 6, lang, signal, timeoutMs, skipCache = false, earlyReturnMs = 0 } = {}) {
    const query = String(rawQuery || '').trim();
    if (!query) {
      return { ok: false, kind, query: '', summary: 'пустой поисковый запрос', results: [], providers: [] };
    }
    if (signal && signal.aborted) {
      return { ok: false, kind, query, summary: 'поиск остановлен', results: [], providers: [], cancelled: true };
    }

    const resolvedLang = lang || detectLanguage(query);
    const cacheKey = `${kind}|${resolvedLang}|${limit}|${query.toLowerCase()}`;
    if (!skipCache) {
      const cached = this._cacheGet(cacheKey);
      if (cached) return { ...cached, cached: true };
    }

    const active = this._pickProviders(kind);
    if (!active.length) {
      return {
        ok: false,
        kind,
        query,
        summary: 'поисковые провайдеры временно недоступны или ограничены',
        results: [],
        providers: this.providersInfo().filter((p) => p.kinds.includes(kind)),
      };
    }

    // При наличии премиум-провайдера (Brave/SearXNG/LLM) всё равно держим параллелизм ограниченным (до 3),
    // чтобы не спамить сетью, но быстро подстраховывать на случай сбоя.
    const selected = active.slice(0, 3);
    const effTimeout = Math.max(1000, timeoutMs || this.timeoutMs);
    const earlyWindow = Number.isFinite(Number(earlyReturnMs)) && Number(earlyReturnMs) > 0 ? Number(earlyReturnMs) : 0;
    const earlyAbort = earlyWindow > 0 && selected.length > 1 ? new AbortController() : null;
    const providerSignal = earlyAbort
      ? (signal ? AbortSignal.any([signal, earlyAbort.signal]) : earlyAbort.signal)
      : signal;
    let earlyTimer = null;

    const armEarlyReturn = (itemsCount) => {
      if (!earlyAbort || earlyTimer || itemsCount < 3) return;
      earlyTimer = setTimeout(() => {
        earlyAbort.abort();
      }, earlyWindow);
      if (earlyTimer.unref) earlyTimer.unref();
    };

    const settled = await Promise.all(selected.map(async (provider) => {
      const t0 = this.now();
      try {
        const items = await provider.search(query, { kind, limit, lang: resolvedLang, signal: providerSignal, timeoutMs: effTimeout });
        const list = Array.isArray(items) ? items : [];
        armEarlyReturn(list.length);
        return {
          name: provider.name,
          priority: provider.priority || 0,
          ok: true,
          ms: Math.max(0, this.now() - t0),
          count: list.length,
          items: list,
        };
      } catch (err) {
        const ms = Math.max(0, this.now() - t0);
        const abortedEarly = Boolean(earlyAbort && earlyAbort.signal.aborted && !(signal && signal.aborted));
        const code = abortedEarly ? 'early_return' : ((err && err.code) || 'error');
        if (!abortedEarly) {
          if (err instanceof ProviderError && err.backoffMs > 0) {
            this._backoffUntil.set(provider.name, this.now() + err.backoffMs);
          } else if (code === 'rate_limit' || code === 'blocked') {
            this._backoffUntil.set(provider.name, this.now() + DEFAULT_BACKOFF_MS);
          }
        }
        return {
          name: provider.name,
          priority: provider.priority || 0,
          ok: false,
          ms,
          count: 0,
          items: [],
          error: abortedEarly ? 'пропущено после быстрого ответа другого источника' : ((err && err.message) || 'ошибка провайдера'),
          code,
        };
      }
    }));
    if (earlyTimer) clearTimeout(earlyTimer);

    if (signal && signal.aborted) {
      return { ok: false, kind, query, summary: 'поиск остановлен', results: [], providers: settled.map(({ items, ...m }) => m), cancelled: true };
    }

    const succeeded = settled.filter((s) => s.ok);
    const providerStats = settled.map(({ items, ...meta }) => meta);

    // Честный отказ: если ни один источник не ответил успешно — НЕ выдаём пустой поиск за успех
    // и не раскрываем пользователю технические названия провайдеров или переменные окружения.
    if (!succeeded.length) {
      return {
        ok: false,
        kind,
        query,
        summary: 'поиск сейчас недоступен: внешние источники не ответили',
        results: [],
        providers: providerStats,
      };
    }

    // Дедупликация и слияние: учитываем приоритет провайдера, разнообразие источников (чтобы один провайдер
    // не вытеснял другой в top-5), взаимное подтверждение и свежесть.
    const isFreshQuery = /(?:новост|сегодня|сейчас|202\d|последн|актуальн|президент|курс)/i.test(query);
    const byUrl = new Map();
    for (const run of succeeded) {
      const effectivePriority = kind === 'web' && !isFreshQuery && run.name === 'wikipedia'
        ? (run.priority || 0) + 12
        : (run.priority || 0);
      run.items.forEach((item, rank) => {
        const key = canonicalUrlKey(item.url);
        const existing = byUrl.get(key);
        const freshnessBonus = (kind === 'news' || isFreshQuery) && item.publishedAt ? 25 : 0;
        // Штраф за глубокий ранг у того же провайдера обеспечивает естественное чередование справочника и новостей.
        const score = effectivePriority * 10 - rank * 45 + freshnessBonus;
        if (!existing) {
          byUrl.set(key, { item: { ...item, corroboratedBy: [run.name] }, score });
        } else {
          if (!existing.item.corroboratedBy.includes(run.name)) {
            existing.item.corroboratedBy.push(run.name);
            existing.score += 120; // подтверждено несколькими источниками
          }
          if (!existing.item.publishedAt && item.publishedAt) {
            existing.item.publishedAt = item.publishedAt;
            existing.item.published = item.publishedAt;
          }
          if ((item.snippet || '').length > (existing.item.snippet || '').length) {
            existing.item.snippet = item.snippet;
          }
        }
      });
    }

    const merged = [...byUrl.values()]
      .sort((a, b) => {
        if (kind === 'news') {
          const ta = a.item.publishedAt ? Date.parse(a.item.publishedAt) : 0;
          const tb = b.item.publishedAt ? Date.parse(b.item.publishedAt) : 0;
          if (tb !== ta) return tb - ta;
        }
        return b.score - a.score;
      })
      .slice(0, limit)
      .map((entry) => entry.item);

    const out = {
      ok: true,
      kind,
      query,
      summary: merged.length ? `найдено: ${merged.length}` : 'ничего не найдено',
      results: merged,
      providers: providerStats,
      cached: false,
    };
    if (merged.length > 0) this._cacheSet(cacheKey, out);
    return out;
  }

  webSearch(query, opts = {}) {
    return this._runKind('web', query, opts);
  }

  newsSearch(query, opts = {}) {
    return this._runKind('news', query, opts);
  }

  imageSearch(query, opts = {}) {
    return this._runKind('images', query, opts);
  }
}

function createSearchEngine({
  braveApiKey = '',
  searxngUrl = '',
  llmNativeSearch = null,
  fetchImpl = globalThis.fetch,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = () => Date.now(),
} = {}) {
  const providers = [
    createBraveProvider({ apiKey: braveApiKey, fetchImpl }),
    createSearxngProvider({ baseUrl: searxngUrl, fetchImpl }),
    createLlmNativeProvider({ searchFn: llmNativeSearch }),
    createGoogleNewsProvider({ fetchImpl }),
    createWikipediaProvider({ fetchImpl }),
    createWikimediaImagesProvider({ fetchImpl }),
  ];
  return new SearchEngine({ providers, cacheTtlMs, timeoutMs, now });
}

module.exports = { SearchEngine, createSearchEngine, canonicalUrlKey };
