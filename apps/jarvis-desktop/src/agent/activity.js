'use strict';

// Версионированный поток событий активности (ActivityEvent v1) и безопасная схема
// адаптивных UI-блоков ответа (Adaptive Answer Engine).
// События исходят только от реального исполнения runtime, маскируют секреты и не содержат
// скрытых рассуждений модели. Блоки строго типизированы — произвольный HTML/JS запрещён.

const path = require('path');
const { maskSecretText } = require('../memory/secrets');

const ACTIVITY_VERSION = 1;

const ACTIVITY_KINDS = Object.freeze([
  'accepted',
  'route.selected',
  'stage.updated',
  'memory.recalled',
  'search.started',
  'search.results',
  'page.read',
  'images.ready',
  'tool.started',
  'tool.verifying',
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
const MAX_ACTIVITY_HISTORY = 24;

function shortHost(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function shortBaseName(raw) {
  const s = safeStr(raw || '', 160);
  if (!s) return '';
  const base = path.basename(s.replace(/\\/g, '/'));
  return base && base !== '.' && base !== '/' ? base.slice(0, 64) : '';
}

function isCodeCheckCommand(cmd) {
  return /\b(?:node\s+--test|npm\s+(?:test|run\s+(?:test|lint|check|typecheck))|npx\s+(?:tsc|eslint|vitest|jest)|pytest|cargo\s+(?:test|check|clippy)|go\s+test|tsc\b|eslint\b|flake8\b|mypy\b|ruff\b)/i.test(String(cmd || ''));
}

function describeToolActivity(toolName, args = {}, phase = 'start', result = null) {
  const name = String(toolName || '').trim();
  const a = args && typeof args === 'object' ? args : {};
  const q = safeStr(a.query || (Array.isArray(a.queries) && a.queries[0]) || a.title || '', 80);
  const host = shortHost(a.url || result?.data?.url || '');
  const file = shortBaseName(a.path || a.file || a.to || result?.data?.path || '');

  if (phase === 'verifying') {
    return { kind: 'tool.verifying', icon: 'check', summary: 'Проверяю результат…', detail: file || host || '' };
  }
  if (phase === 'approval') {
    const target = file || host || safeStr(a.app || a.window || '', 60);
    return {
      kind: 'approval.required',
      icon: 'shield',
      summary: 'Ожидаю подтверждения…',
      detail: target,
    };
  }

  if (phase === 'start') {
    if (name === 'web_search' || name === 'web_research' || name === 'web_wiki') {
      return {
        kind: 'search.started',
        icon: 'search',
        summary: q ? `Ищу: ${q}…` : 'Ищу информацию…',
        detail: q,
      };
    }
    if (name === 'web_fetch' || name === 'browser_read' || name === 'browser_tab_read' || name === 'browser_open') {
      return {
        kind: 'page.read',
        icon: 'book',
        summary: host ? `Читаю страницу ${host}…` : 'Изучаю страницу…',
        detail: host,
      };
    }
    if (name === 'recall' || name === 'memory_about') {
      return {
        kind: 'memory.recalled',
        icon: 'book',
        summary: q ? `Вспоминаю: ${q}…` : 'Вспоминаю предыдущие поручения…',
        detail: q,
      };
    }
    if (name === 'remember') {
      return { kind: 'tool.started', icon: 'book', summary: 'Сохраняю в память…', detail: '' };
    }
    if (name === 'forget') {
      return { kind: 'tool.started', icon: 'book', summary: 'Удаляю запись из памяти…', detail: '' };
    }
    if (name === 'fs_grep' || name === 'fs_glob' || name === 'workspace_search') {
      const pat = safeStr(a.query || a.pattern || '', 70);
      return {
        kind: 'tool.started',
        icon: 'search',
        summary: pat ? `Ищу в файлах: ${pat}…` : 'Ищу в файлах проекта…',
        detail: pat,
      };
    }
    if (name === 'code_read' || name === 'fs_read_lines' || name === 'workspace_read' || name === 'document_read' || name === 'document_batch') {
      return {
        kind: 'tool.started',
        icon: 'file',
        summary: file ? `Читаю файл ${file}…` : 'Читаю документ…',
        detail: file,
      };
    }
    if (name === 'fs_edit' || name === 'code_edit' || name === 'workspace_write') {
      return {
        kind: 'tool.started',
        icon: 'file',
        summary: file ? `Редактирую ${file}…` : 'Вношу изменения в файл…',
        detail: file,
      };
    }
    if (name === 'document_write' || name === 'docx_fill') {
      return {
        kind: 'tool.started',
        icon: 'file',
        summary: file ? `Подготавливаю документ ${file}…` : 'Подготавливаю документ…',
        detail: file,
      };
    }
    if (name === 'pptx_create' || name === 'presentation_create') {
      return {
        kind: 'tool.started',
        icon: 'layers',
        summary: file ? `Создаю презентацию ${file}…` : 'Создаю презентацию…',
        detail: file,
      };
    }
    if (name === 'project_diagnostics' || name === 'code_test') {
      return { kind: 'tool.started', icon: 'commands', summary: 'Проверяю код на ошибки…', detail: '' };
    }
    if (name === 'terminal_exec' || name === 'shell_run' || name === 'terminal_start') {
      const checking = isCodeCheckCommand(a.command);
      return {
        kind: 'tool.started',
        icon: 'commands',
        summary: checking ? 'Проверяю код на ошибки…' : 'Выполняю команду…',
        detail: '',
      };
    }
    if (name === 'study_calculation') {
      return { kind: 'tool.started', icon: 'commands', summary: 'Выполняю расчёты…', detail: '' };
    }
    if (name === 'currency_rate') {
      return { kind: 'tool.started', icon: 'search', summary: 'Проверяю курс валют…', detail: '' };
    }
    if (name === 'weather_now') {
      return { kind: 'tool.started', icon: 'search', summary: 'Проверяю погоду…', detail: '' };
    }
    if (name === 'calendar_upcoming' || name === 'calendar_briefing' || name === 'calendar_prep') {
      return { kind: 'tool.started', icon: 'clock', summary: 'Проверяю расписание…', detail: '' };
    }
    if (name === 'mail_unread') {
      return { kind: 'tool.started', icon: 'book', summary: 'Проверяю почту…', detail: '' };
    }
    if (name === 'screen_look' || name === 'desktop_observe' || name === 'ui_elements' || name === 'ui_windows') {
      return { kind: 'tool.started', icon: 'search', summary: 'Анализирую содержимое экрана…', detail: '' };
    }
    if (name === 'app_open') {
      const appName = shortBaseName(a.app || a.name || a.target || '');
      return { kind: 'tool.started', icon: 'commands', summary: appName ? `Открываю ${appName}…` : 'Открываю приложение…', detail: appName };
    }
    return { kind: 'tool.started', icon: 'commands', summary: 'Выполняю шаг…', detail: file || host || '' };
  }

  // Completion / failure phases
  const failed = phase === 'failed' || (result && result.ok === false);
  if (failed) {
    if (name === 'web_search' || name === 'web_research' || name === 'web_wiki') {
      return { kind: 'tool.failed', icon: 'alert', summary: 'Не удалось выполнить поиск', detail: q };
    }
    if (name === 'document_write' || name === 'docx_fill' || name === 'pptx_create') {
      return { kind: 'tool.failed', icon: 'alert', summary: 'Не удалось подготовить документ', detail: file };
    }
    if (name === 'project_diagnostics' || name === 'code_test' || (name === 'terminal_exec' && isCodeCheckCommand(a.command))) {
      return { kind: 'tool.failed', icon: 'alert', summary: 'Проверка кода завершилась с ошибкой', detail: '' };
    }
    return { kind: 'tool.failed', icon: 'alert', summary: 'Шаг не выполнен', detail: file || host || '' };
  }

  if (name === 'recall' || name === 'memory_about') {
    const items = Array.isArray(result?.data?.items) ? result.data.items : Array.isArray(result?.data?.results) ? result.data.results : null;
    const count = items ? items.length : null;
    return {
      kind: 'memory.recalled',
      icon: 'book',
      summary: count !== null && count > 0 ? `Найдено в памяти: ${count}` : 'Память проверена',
      detail: q,
    };
  }
  if (name === 'document_write' || name === 'docx_fill' || name === 'pptx_create') {
    return {
      kind: 'artifact.ready',
      icon: 'file',
      summary: file ? `Документ готов: ${file}` : 'Документ готов',
      detail: file,
    };
  }
  if (name === 'project_diagnostics' || name === 'code_test' || (name === 'terminal_exec' && isCodeCheckCommand(a.command))) {
    return { kind: 'tool.completed', icon: 'check', summary: 'Проверка кода завершена', detail: '' };
  }
  if (name === 'study_calculation') {
    return { kind: 'tool.completed', icon: 'check', summary: 'Расчёты выполнены', detail: '' };
  }
  if (name === 'fs_edit' || name === 'code_edit' || name === 'workspace_write') {
    return { kind: 'tool.completed', icon: 'check', summary: file ? `Изменения сохранены: ${file}` : 'Изменения сохранены', detail: file };
  }
  return { kind: 'tool.completed', icon: 'check', summary: 'Шаг выполнен', detail: file || host || '' };
}

function describeModelStage({ round = 1, answerOnly = false, hadSearch = false, hadCode = false, hadTools = false, phase = 'start' } = {}) {
  if (phase === 'reasoning') return 'Обдумываю решение…';
  if (phase === 'answering') return 'Пишу ответ…';
  if (round <= 1 && !hadTools) return 'Анализирую запрос…';
  if (answerOnly) return 'Формулирую ответ…';
  if (hadSearch) return 'Сравниваю найденные данные…';
  if (hadCode) return 'Анализирую результаты проверки кода…';
  if (hadTools) return 'Обрабатываю полученные результаты…';
  return 'Ожидаю ответ модели…';
}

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
      for (const key of ['tool', 'status', 'verified', 'count', 'route', 'phase', 'icon', 'detail']) {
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

function createActivityEmitter(taskId, emitFn, { chatId = null } = {}) {
  const id = String(taskId || 'task');
  const scopedChatId = chatId ? safeStr(chatId, 80) : null;
  let seq = 0;
  let closed = false;
  let lastDedupKey = '';
  const history = [];

  function emit(kind, { stepId, summary, evidenceIds, payload } = {}) {
    if (closed || !ACTIVITY_KIND_SET.has(kind)) return null;
    const cleanStepId = stepId ? safeStr(stepId, 64) : '';
    const cleanSummary = summary ? safeStr(summary, 220) : '';
    const isTerminal = TERMINAL_KINDS.has(kind);
    const dedupKey = `${kind}|${cleanStepId}|${cleanSummary}`;
    if (!isTerminal && kind !== 'page.read' && dedupKey === lastDedupKey) {
      return null;
    }
    lastDedupKey = dedupKey;
    seq += 1;
    const event = {
      version: ACTIVITY_VERSION,
      taskId: id,
      ...(scopedChatId ? { chatId: scopedChatId } : {}),
      seq,
      eventId: `${id}:${seq}`,
      timestamp: Date.now(),
      kind,
      ...(cleanStepId ? { stepId: cleanStepId } : {}),
      ...(cleanSummary ? { summary: cleanSummary } : {}),
      ...(Array.isArray(evidenceIds) && evidenceIds.length
        ? { evidenceIds: evidenceIds.slice(0, 12).map((x) => safeStr(x, 64)).filter(Boolean) }
        : {}),
    };
    const cleanPayload = sanitizePayload(kind, payload);
    if (cleanPayload !== undefined) event.payload = cleanPayload;
    if (!isTerminal && kind !== 'accepted' && kind !== 'route.selected' && kind !== 'answer.delta' && kind !== 'answer.block' && cleanSummary) {
      history.push({
        id: event.eventId,
        kind,
        ...(cleanStepId ? { stepId: cleanStepId } : {}),
        icon: (cleanPayload && cleanPayload.icon) || (kind === 'search.started' ? 'search' : kind === 'search.results' || kind === 'page.read' || kind === 'memory.recalled' ? 'book' : kind === 'artifact.ready' ? 'file' : kind === 'approval.required' ? 'shield' : kind === 'tool.failed' ? 'alert' : 'commands'),
        label: cleanSummary,
        detail: (cleanPayload && (cleanPayload.detail || cleanPayload.query || cleanPayload.host || cleanPayload.name)) || '',
        status: kind === 'tool.failed' ? 'failed' : kind === 'approval.required' ? 'waiting' : 'done',
      });
      if (history.length > MAX_ACTIVITY_HISTORY) history.splice(0, history.length - MAX_ACTIVITY_HISTORY);
    }
    if (isTerminal) closed = true;
    if (typeof emitFn === 'function') {
      emitFn({ type: 'activity', runId: id, ...(scopedChatId ? { chatId: scopedChatId } : {}), event });
    }
    return event;
  }

  return {
    emit,
    getHistory() { return history.slice(); },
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
  describeToolActivity,
  describeModelStage,
  validateAdaptiveBlock,
  parseAdaptiveBlocksFromText,
  buildAdaptiveBlocks,
};
