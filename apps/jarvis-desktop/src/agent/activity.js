'use strict';

// Версионированный поток событий активности (ActivityEvent v1) и безопасная схема
// адаптивных UI-блоков ответа (Adaptive Answer Engine).
// События исходят только от реального исполнения runtime, маскируют секреты и не содержат
// скрытых рассуждений модели. Блоки строго типизированы — произвольный HTML/JS запрещён.

const { maskSecretText } = require('../memory/secrets');

const ACTIVITY_VERSION = 1;

const ACTIVITY_KINDS = Object.freeze([
  'accepted',
  'route.selected',
  'search.started',
  'search.results',
  'page.read',
  'images.ready',
  'tool.started',
  'tool.completed',
  'tool.failed',
  'approval.required',
  'artifact.ready',
  'answer.delta',
  'answer.block',
  'task.completed',
  'task.failed',
  'task.cancelled',
]);

const ACTIVITY_KIND_SET = new Set(ACTIVITY_KINDS);
const TERMINAL_KINDS = new Set(['task.completed', 'task.failed', 'task.cancelled']);

const SAFE_THUMB_ID_RE = /^(?:[a-f0-9]{64}|cyrus-cylinder|crab-nebula)$/;

function safeThumbId(value) {
  const s = String(value ?? '').trim();
  return SAFE_THUMB_ID_RE.test(s) ? s : '';
}

function safeStr(value, maxLen = 220) {
  const masked = maskSecretText(String(value ?? '')).replace(/\s+/g, ' ').trim();
  return masked.length > maxLen ? `${masked.slice(0, maxLen - 1)}…` : masked;
}

function safeUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return u.href.slice(0, 2048);
  } catch {
    return null;
  }
}

function sanitizePayload(kind, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  switch (kind) {
    case 'route.selected':
      return {
        route: safeStr(payload.route || '', 24),
        reason: payload.reason ? safeStr(payload.reason, 64) : undefined,
        manual: Boolean(payload.manual),
      };
    case 'search.started':
      return {
        query: safeStr(payload.query || '', 160),
        news: Boolean(payload.news),
      };
    case 'search.results': {
      const items = Array.isArray(payload.items) ? payload.items.slice(0, 6).map((it) => ({
        title: safeStr(it && it.title, 140),
        url: safeUrl(it && it.url),
        host: safeStr(it && it.host, 80),
        snippet: it && it.snippet ? safeStr(it.snippet, 180) : '',
        publishedAt: it && it.publishedAt ? safeStr(it.publishedAt, 40) : null,
      })).filter((it) => it.title) : [];
      return { count: Number(payload.count) || items.length, items };
    }
    case 'page.read':
      return {
        completed: Number.isInteger(payload.completed) ? payload.completed : undefined,
        total: Number.isInteger(payload.total) ? payload.total : undefined,
        title: payload.title ? safeStr(payload.title, 140) : undefined,
        host: payload.host ? safeStr(payload.host, 80) : undefined,
      };
    case 'images.ready': {
      const items = Array.isArray(payload.items) ? payload.items.slice(0, 6).map((c) => ({
        id: safeThumbId(c && c.id),
        caption: safeStr(c && c.caption, 140),
        author: safeStr(c && c.author, 100),
        license: safeStr(c && c.license, 60),
        licenseUrl: safeUrl(c && c.licenseUrl),
        sourceUrl: safeUrl(c && c.sourceUrl),
      })).filter((c) => c.id) : [];
      return { count: items.length, items };
    }
    case 'artifact.ready':
      return {
        path: safeStr(payload.path || '', 260),
        name: safeStr(payload.name || '', 120),
        size: Number.isFinite(Number(payload.size)) ? Number(payload.size) : 0,
      };
    case 'answer.block': {
      const valid = validateAdaptiveBlock(payload);
      return valid || undefined;
    }
    default: {
      const out = {};
      for (const key of ['tool', 'status', 'verified', 'count', 'route']) {
        if (payload[key] !== undefined) {
          out[key] = typeof payload[key] === 'number' || typeof payload[key] === 'boolean'
            ? payload[key]
            : safeStr(payload[key], 120);
        }
      }
      return Object.keys(out).length ? out : undefined;
    }
  }
}

function createActivityEmitter(taskId, emitFn) {
  const id = String(taskId || 'task');
  let seq = 0;
  let closed = false;

  function emit(kind, { stepId, summary, evidenceIds, payload } = {}) {
    if (closed || !ACTIVITY_KIND_SET.has(kind)) return null;
    seq += 1;
    const event = {
      version: ACTIVITY_VERSION,
      taskId: id,
      seq,
      eventId: `${id}:${seq}`,
      timestamp: Date.now(),
      kind,
      ...(stepId ? { stepId: safeStr(stepId, 64) } : {}),
      ...(summary ? { summary: safeStr(summary, 220) } : {}),
      ...(Array.isArray(evidenceIds) && evidenceIds.length
        ? { evidenceIds: evidenceIds.slice(0, 12).map((x) => safeStr(x, 64)).filter(Boolean) }
        : {}),
    };
    const cleanPayload = sanitizePayload(kind, payload);
    if (cleanPayload !== undefined) event.payload = cleanPayload;
    if (TERMINAL_KINDS.has(kind)) closed = true;
    if (typeof emitFn === 'function') {
      emitFn({ type: 'activity', runId: id, event });
    }
    return event;
  }

  return {
    emit,
    get seq() { return seq; },
    get closed() { return closed; },
  };
}

// ── Безопасная типизированная схема адаптивных блоков ответа ──────────────────
function validateAdaptiveBlock(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = String(raw.type || '').trim();
  switch (type) {
    case 'fact_table': {
      const columns = Array.isArray(raw.columns)
        ? raw.columns.slice(0, 6).map((c) => safeStr(c, 80)).filter(Boolean)
        : [];
      const rows = Array.isArray(raw.rows)
        ? raw.rows.slice(0, 40)
          .filter((r) => Array.isArray(r) && r.length >= 2)
          .map((r) => r.slice(0, columns.length || 6).map((cell) => safeStr(cell, 260)))
        : [];
      // Не создаём таблицу из единственного факта (минимум 2 строки, 2 колонки).
      if (columns.length < 2 || rows.length < 2) return null;
      return {
        version: 1,
        type: 'fact_table',
        ...(raw.title ? { title: safeStr(raw.title, 120) } : {}),
        columns,
        rows,
      };
    }
    case 'pros_cons': {
      const pros = Array.isArray(raw.pros) ? raw.pros.slice(0, 12).map((s) => safeStr(s, 200)).filter(Boolean) : [];
      const cons = Array.isArray(raw.cons) ? raw.cons.slice(0, 12).map((s) => safeStr(s, 200)).filter(Boolean) : [];
      if (!pros.length && !cons.length) return null;
      return {
        version: 1,
        type: 'pros_cons',
        ...(raw.title ? { title: safeStr(raw.title, 120) } : {}),
        pros,
        cons,
      };
    }
    case 'image_gallery': {
      const items = Array.isArray(raw.items) ? raw.items.slice(0, 6).map((c) => {
        if (!c || typeof c !== 'object') return null;
        const id = safeThumbId(c.id || '');
        if (!id) return null;
        return {
          id,
          caption: safeStr(c.caption || '', 160),
          author: safeStr(c.author || '', 120),
          license: safeStr(c.license || '', 80),
          licenseUrl: safeUrl(c.licenseUrl),
          sourceUrl: safeUrl(c.sourceUrl),
        };
      }).filter(Boolean) : [];
      if (!items.length) return null;
      const layout = ['bento', 'strip', 'single'].includes(raw.layout)
        ? raw.layout
        : (items.length >= 3 ? 'bento' : items.length === 2 ? 'strip' : 'single');
      const totalCount = Number.isInteger(raw.totalCount) && raw.totalCount >= items.length ? raw.totalCount : items.length;
      return { version: 1, type: 'image_gallery', layout, items, totalCount };
    }
    case 'callout': {
      const text = safeStr(raw.text || '', 600);
      if (!text) return null;
      const tone = ['info', 'note', 'warn'].includes(raw.tone) ? raw.tone : 'info';
      return {
        version: 1,
        type: 'callout',
        tone,
        ...(raw.title ? { title: safeStr(raw.title, 100) } : {}),
        text,
      };
    }
    default:
      return null;
  }
}

// Извлечение опциональных типизированных блоков ```nox-block ... ``` из ответа модели.
// Любой невалидный JSON или неизвестный тип безопасно отбрасывается без падения и без HTML-инъекций.
const NOX_BLOCK_RE = /```nox-block\s*\r?\n([\s\S]*?)```/gi;

function parseAdaptiveBlocksFromText(text) {
  const src = String(text || '');
  if (!src.includes('```nox-block')) return { text: src, blocks: [] };
  const blocks = [];
  const cleaned = src.replace(NOX_BLOCK_RE, (full, inner) => {
    try {
      const parsed = JSON.parse(String(inner || '').trim());
      const valid = validateAdaptiveBlock(parsed);
      if (valid) {
        blocks.push(valid);
        return '';
      }
    } catch {
      // невалидный блок — оставляем безопасный fallback (убираем только пустую обёртку)
    }
    return full;
  }).replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleaned, blocks };
}

function buildAdaptiveBlocks({ text = '', illustrations = [] } = {}) {
  const parsed = parseAdaptiveBlocksFromText(text);
  const blocks = [...parsed.blocks];
  if (Array.isArray(illustrations) && illustrations.length >= 2 && !blocks.some((b) => b.type === 'image_gallery')) {
    const gallery = validateAdaptiveBlock({
      type: 'image_gallery',
      layout: illustrations.length >= 3 ? 'bento' : 'strip',
      items: illustrations,
      totalCount: illustrations.length,
    });
    if (gallery) blocks.unshift(gallery);
  }
  return { text: parsed.text, blocks };
}

module.exports = {
  ACTIVITY_VERSION,
  ACTIVITY_KINDS,
  createActivityEmitter,
  validateAdaptiveBlock,
  parseAdaptiveBlocksFromText,
  buildAdaptiveBlocks,
};
