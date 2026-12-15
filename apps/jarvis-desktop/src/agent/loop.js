'use strict';

const { randomUUID } = require('crypto');
const path = require('path');
const { decide: defaultDecide, allowKey, isOneShot, BROWSER_TAINT_WRITES } = require('../policy/modes');
const { isTaintSource, isForeignTextSource, isHandsAction, isEgress } = require('../policy/taint');
const { TurnLog } = require('./turnlog');
const { planNote, planBrief, planResumeNote, planResumeAnswer, isResumePhrase, STOP_WORDS } = require('./plan');
const { checkEffect } = require('./effects');
const { makeToolContext } = require('./tool-context');
const { uniqueSearchMatch } = require('../tools/install');
const { collectSearchSources } = require('./sources');
const { CLARIFY_SPEC, clarificationFrom, artifactFrom, actionReport, partialReport, verifiedReceipt, isReadOnlyStatusTool, stripServiceTokens, stripButtonLocationTail } = require('./chat-reply');
const { TOOLS_DISCOVER_NAME, createDiscoverTool, selectToolsForRoute } = require('../tools/discovery');
const { createActivityEmitter, describeToolActivity, describeModelStage, buildAdaptiveBlocks } = require('./activity');
const { planRoundBatches, createIdempotencyGuard } = require('./orchestrator');
const {
  createPolicyEpoch,
  createApprovalSnapshot,
  authorizeExecution,
  isSafeParallelRead,
} = require('../policy/exec-gate');

// Лимит вызовов инструментов за один ход: защита от зацикливания модели.
const MAX_TOOL_STEPS = 12;
// Сколько раз за ход можно выполнить один и тот же вызов с теми же аргументами.
const MAX_REPEATS = 2;
// Сколько ждём действие после остановки хода. Дольше — ход закрывается с честным «исход неизвестен»,
// иначе зависший инструмент навсегда занял бы агента: следующий ход не начался бы.
const STOP_GRACE_MS = 5000;
const HUNG = Symbol('hung');
// Зависшее действие рук переживает смену хода и агента: пока оно не завершилось,
// новые действия на рабочем столе не начинаются (E-3). Общий на процесс.
let hungHands = null;
// Внешние действия рук: их незакрытая неизвестность в журнале блокирует новый ход до чтения состояния (C-2).
const EXTERNAL_HANDS = new Set(['ui_click', 'ui_type', 'ui_keys', 'desktop_click', 'desktop_type', 'mouse_click', 'ui_set_toggle', 'ui_close_window']);
// Чтение живого состояния рабочего стола: тот же вызов через шаг даёт другой ответ, это не зацикливание (предел — maxSteps).
// desktop_observe — снимок сцены для экранного цикла: окно пересматривается на каждом шаге, как ui_elements.
const LIVE_STATE_READS = new Set(['desktop_observe', 'ui_windows', 'ui_elements', 'windows_list', 'workspace_list', 'ui_wait', 'wait_for']);
const WEB_LOOKUPS = new Set(['web_search', 'web_fetch', 'web_wiki', 'web_research']);
// Прошлые ходы уходят в модель в сжатом виде: длинные ответы инструментов и размышления
// там уже не нужны целиком, а каждый символ замедляет запрос.
const OLD_TOOL_CHARS = 1500;
const OLD_REASONING_CHARS = 200;
// Ответ, если модель после зацикливания так и не дала текста.
const NEEDS_HUMAN_TEXT = 'Нужен человек: сайт просит подтверждение (капча или второй вход), сам я его не прохожу. Окно браузера показано на экране — разберись в нём и напиши мне, тогда продолжу.';
const LOOP_FALLBACK ='Не получилось довести дело до конца: инструмент возвращал один и тот же результат. Скажите, как поступить.';
// Чтение настоящего состояния. Успешный вызов снимает пометку «исход неизвестен», и действие можно повторить.
const STATE_READERS = new Set(['desktop_observe', 'screen_look', 'ui_elements', 'ui_windows', 'windows_list', 'browser_read', 'workspace_list', 'workspace_read']);

// ── Событие прогресса ────────────────────────────────────────────────────────
// Действующий протокол не переименовывается: тип события (status/tool_start/tool_result/approval_request/
// error/done) и поле state остаются прежними. События расширяются полями прогресса, которые окно может
// игнорировать: runId (один на запуск), step (порядковый номер шага), status (planning/running/
// awaiting_approval/verifying/succeeded/unverified/failed/cancelled), label (без текста модели и
// без секретов), target (только безопасные поля аргументов), verification (итог проверки инструмента).
// Итог всего запуска приходит в done: {runId, outcome, status, verification, history}.
const PROGRESS_STATUSES = new Set(['planning', 'running', 'awaiting_approval', 'verifying', 'succeeded', 'answered', 'unverified', 'failed', 'cancelled']);
// Только эти аргументы попадают в событие как цель: текст, команды, содержимое и прочее не уходят.
const SAFE_TARGET_KEYS = ['path', 'url', 'file', 'name', 'window', 'app', 'query', 'id', 'to', 'minutes'];
const SAFE_TARGET_CHARS = 120;

// Безопасная цель шага: из аргументов берутся лишь явно разрешённые поля, длинные значения обрезаются.
function safeTarget(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const out = {};
  for (const key of SAFE_TARGET_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(args, key)) continue;
    const value = args[key];
    if (typeof value === 'string' && value.trim()) {
      out[key] = value.length > SAFE_TARGET_CHARS ? `${value.slice(0, SAFE_TARGET_CHARS - 1)}…` : value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

// В окно уходят только карточки источников, а не текст страниц, фрагменты и служебные поля ответа.
// Это отдельный маленький вид для чата; модель по-прежнему получает полный result.data.
function sourcesForWindow(result) {
  const data = result && result.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const input = Array.isArray(data.sources) ? data.sources
    : Array.isArray(data.results) ? data.results
      : typeof data.url === 'string' ? [data] : [];
  const out = [];
  const seen = new Set();
  for (const item of input) {
    if (!item || typeof item !== 'object' || typeof item.url !== 'string' || item.url.length > 2048) continue;
    let url;
    try { url = new URL(item.url); } catch { continue; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    url.username = '';
    url.password = '';
    url.hash = '';
    const href = url.href;
    if (seen.has(href)) continue;
    seen.add(href);
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 300) : url.hostname;
    out.push({
      title, url: href, host: url.hostname,
      ...(item.status === 'read' || item.status === 'unavailable' ? { status: item.status } : {}),
    });
    if (out.length === 20) break;
  }
  return out.length ? out : undefined;
}

// Что человекочитаемо сказать о шаге: только статус и имя инструмента, без summary и аргументов.
const STEP_WORDS = {
  running: 'выполняю действие',
  awaiting_approval: 'жду вашего решения',
  verifying: 'проверяю результат',
  succeeded: 'шаг выполнен',
  unverified: 'шаг выполнен, но не проверен',
  failed: 'шаг не выполнен',
  cancelled: 'шаг остановлен',
};

// Наблюдение должно относиться к области действия: просмотр другой папки или другого окна
// не позволяет повторить действие с неизвестным исходом.
function relevantObservation(reader, readArgs, action, actionArgs, workspace) {
  const r = readArgs || {};
  const a = actionArgs || {};
  if (reader === 'screen_look') return /^(ui_|mouse_|windows_|desktop_)/.test(action);
  // Снимок сцены снимает и неизвестность после составных рук: desktop_click/desktop_type.
  if (reader === 'desktop_observe') return /^(ui_|mouse_|windows_|desktop_)/.test(action);
  if (reader === 'ui_elements') {
    return /^ui_/.test(action) && typeof r.window === 'string' && typeof a.window === 'string'
      && r.window.trim().toLocaleLowerCase() === a.window.trim().toLocaleLowerCase();
  }
  if (reader === 'ui_windows' || reader === 'windows_list') return /^(windows_|ui_focus)/.test(action);
  if (reader === 'browser_read') return /^browser_/.test(action);
  if (!['workspace_read', 'workspace_list'].includes(reader)) return false;
  if (!/^(workspace_|document_)/.test(action)) return false;
  const targets = [a.path, a.from, a.to].filter((p) => typeof p === 'string' && p.trim());
  if (!targets.length || (reader === 'workspace_read' && targets.length !== 1)) return false;
  const key = (p) => {
    const resolved = path.resolve(workspace, p);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  if (reader === 'workspace_read') return typeof r.path === 'string' && key(r.path) === key(targets[0]);
  const parent = key(typeof r.path === 'string' ? r.path : '.');
  return targets.every((target) => key(path.dirname(key(target))) === parent);
}

function errText(err) {
  return (err && err.message) || String(err);
}

// Метка ошибки для журнала ходов. Сетевой сбой приходит как TypeError «fetch failed»,
// а причина (ECONNRESET, UND_ERR_CONNECT_TIMEOUT и т.п.) лежит в err.cause.
function errLabel(err) {
  const base = (err && (err.code || err.name)) || 'error';
  const cause = err && err.cause && (err.cause.code || err.cause.name);
  return cause ? `${base}:${cause}` : base;
}

// Вызов инструмента без ответа (сбой посреди хода в прошлом запуске) ломает запрос к модели.
// Дописываем ответ-заглушку сразу после вызова, чтобы история снова была цельной.
function repairToolHistory(history) {
  const out = [];
  for (let i = 0; i < history.length; i += 1) {
    const m = history[i];
    out.push(m);
    if (m.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
    const answered = new Set();
    while (i + 1 < history.length && history[i + 1].role === 'tool') {
      i += 1;
      out.push(history[i]);
      answered.add(history[i].tool_call_id);
    }
    for (const call of m.tool_calls) {
      if (!answered.has(call.id)) {
        // Неизвестный исход, а не «не выполнено»: действие могло сработать до перезапуска (E-4).
        out.push({
          role: 'tool', tool_call_id: call.id,
          content: JSON.stringify({ ok: false, verified: 'unknown', summary: 'нет ответа: ход прервался; успело ли действие — неизвестно, сначала прочитай состояние' }),
        });
      }
    }
  }
  return out;
}

function safeJson(result) {
  try {
    return JSON.stringify(result);
  } catch {
    return JSON.stringify({ ok: Boolean(result.ok), summary: String(result.summary) });
  }
}

// JSON с отсортированными ключами: {a,b} и {b,a} считаются одним и тем же вызовом.
function stableKey(value) {
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableKey(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

// Намерение уровня хода: окно + элемент + жест. id элемента к этому моменту может быть любым (C-1).
// Имя руки не входит в ключ: ui_click и desktop_click по одному элементу — одно намерение.
function intentKey(call) {
  const args = call.args || {};
  const action = String(call.name || '');
  const byScene = require('../policy/modes').resolveSceneTarget(action, args);
  const element = byScene && byScene.element;
  if (element) {
    const win = byScene.scene && byScene.scene.window ? (byScene.scene.window.handle || byScene.scene.window.title) : '';
    const b = element.bounds || {};
    return 'hand:' + win + '|' + (element.role || '') + '|' + (element.automationId || '') + '|' + (element.name || '') + '|' + [b.x, b.y, b.w, b.h].join(',');
  }
  if (action === 'ui_click' || action === 'ui_type') return 'hand:' + (args.window || '') + '|' + (args.name || '');
  return action + ':' + stableKey(args);
}

const declaresPath = (tool) => {
  const props = tool.parameters && tool.parameters.properties;
  return Boolean(props && (props.path || (props.from && props.to)));
};

function toWireToolCall(call) {
  return {
    id: call.id,
    type: 'function',
    function: { name: call.name, arguments: JSON.stringify(call.args || {}) },
  };
}

// Сообщение прошлого хода в сжатом виде. История в памяти не меняется, меняется только копия для запроса.
// reasoning_content у вызовов инструментов оставляем (коротким): часть провайдеров требует его наличия.
function compactOld(m) {
  if (m.role === 'assistant' && m.reasoning_content) {
    const copy = { ...m };
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
      copy.reasoning_content = String(m.reasoning_content).slice(0, OLD_REASONING_CHARS);
    } else {
      delete copy.reasoning_content;
    }
    return copy;
  }
  if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > OLD_TOOL_CHARS) {
    // Сжатие не должно прятать честную пометку проверки: иначе старый шаг выглядит подтверждённым.
    try {
      const parsed = JSON.parse(m.content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const summary = typeof parsed.summary === 'string' ? parsed.summary.slice(0, 300) : undefined;
        // Сохраняем компактный якорь ссылок и путей для контекстной непрерывности («открой второй», «сделай таблицу по ним»).
        const rawList = Array.isArray(parsed.data?.results)
          ? parsed.data.results
          : (Array.isArray(parsed.data?.sources) ? parsed.data.sources : null);
        const links = rawList
          ? rawList
            .filter((item) => item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url))
            .slice(0, 5)
            .map((item) => ({
              title: typeof item.title === 'string' ? item.title.slice(0, 80) : '',
              url: item.url.slice(0, 220),
            }))
          : undefined;
        const filePath = typeof parsed.data?.path === 'string' ? parsed.data.path.slice(0, 200) : undefined;
        const compact = {
          ok: parsed.ok === true,
          ...(summary ? { summary } : {}),
          ...(parsed.verified ? { verified: parsed.verified } : {}),
          ...(links && links.length ? { links } : {}),
          ...(filePath ? { path: filePath } : {}),
          truncated: true,
        };
        return { ...m, content: JSON.stringify(compact) };
      }
    } catch {
      // не JSON: сжимаем как раньше
    }
    return { ...m, content: `${m.content.slice(0, OLD_TOOL_CHARS)} …(обрезано)` };
  }
  return m;
}

// Копия сообщения пользователя с пометкой времени в начале. В историю не попадает.
function stampMessage(m, stamp) {
  if (Array.isArray(m.content)) return { ...m, content: [{ type: 'text', text: stamp }, ...m.content] };
  return { ...m, content: `${stamp}\n${m.content}` };
}

// Прошлый ход кончился неудачным действием, а владелец повторил ту же фразу: модель должна
// сменить объект или спросить, а не повторять вызов вслепую (ловушка «закрой окно» дважды).
// Чтения и наблюдения не считаем: их повтор — это сверка состояния, а не слепое действие.
function repeatFailureHint(history) {
  if (!Array.isArray(history) || history.length < 3) return '';
  const phraseOf = (m) => String(m == null || m.content == null ? '' : m.content).trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?…]+$/u, '');
  let current = history.length - 1;
  while (current >= 0 && (history[current].role !== 'user' || history[current].fromTool)) current -= 1;
  if (current < 0) return '';
  let previous = current - 1;
  while (previous >= 0 && (history[previous].role !== 'user' || history[previous].fromTool)) previous -= 1;
  if (previous < 0) return '';
  const phrase = phraseOf(history[current]);
  if (!phrase || phrase !== phraseOf(history[previous])) return '';
  const names = new Map();
  for (let i = previous; i < current; i += 1) {
    const message = history[i];
    if (!message || message.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue;
    for (const call of message.tool_calls) {
      if (call && call.id && call.function && call.function.name) names.set(call.id, call.function.name);
    }
  }
  let failed = null;
  for (let i = previous + 1; i < current; i += 1) {
    const message = history[i];
    if (!message || message.role !== 'tool' || typeof message.content !== 'string') continue;
    let parsed = null;
    try { parsed = JSON.parse(message.content); } catch { parsed = null; }
    if (!parsed || parsed.ok !== false) continue;
    if (isReadOnlyStatusTool(names.get(message.tool_call_id) || '')) continue;
    failed = String(parsed.summary || '').trim().slice(0, 220);
  }
  if (failed === null) return '';
  const what = failed ? `: ${failed}` : '';
  return `Прошлая попытка того же действия не удалась${what}. Не повторяй тот же вызов вслепую: назови объект по имени (для окон — верхнее окно из списка) или уточни одним вопросом, что именно сделать.`;
}

// Сообщение для запроса. Картинка от инструмента (поле image) уходит модели только в текущем ходу,
// в прошлых ходах остаётся текстом. Поле image в запрос не попадает.
function wireMessage(m, current) {
  const { provenance, searchSources, artifacts, clarification, partial, illustrations, ...base } = m;
  if (!base.image) return current ? base : compactOld(base);
  if (!current) return { role: base.role, content: base.content };
  return {
    role: base.role,
    content: [
      { type: 'text', text: base.content },
      { type: 'image_url', image_url: { url: base.image } },
    ],
  };
}

class Agent {
  constructor({
    brain, tools, policy, approvals, journal, emit,
    mode = 'ask', workspace = process.cwd(), systemPrompt = '', history = [], maxContext = 60,
    turnsLog = null, clock = null, stop = null, maxSteps = MAX_TOOL_STEPS, stream = false, context = null, background = false, closeOnLimit = false, tier = null, thinking = null, lookFirst = false,
    // Потолок времени одного хода в чате: длинная цепочка шагов не должна держать владельца молча.
    // 0 — без потолка (фон, миссии и исполнитель считают время сами).
    turnDeadlineMs = 0,
    stopGraceMs = STOP_GRACE_MS,
    // Потолок времени одного шага (действия): иначе ui_wait на 120 с держит ход. 0 — без потолка шага.
    stepDeadlineMs = 0,
    toolView = null,
    plans = null,
    // Разговор, которому принадлежит план: активный чат и пространство. Строка или функция:
    // чат можно сменить, а агент остаётся тем же. Без них план живёт только в памяти хода.
    chatId = '',
    workspaceId = '',
    // Чат владельца: при лимите с незакрытым планом предложить доделать в фоне.
    backgroundOffer = false,
    chatReplies = false,
    illustrator = null,
    policyEpoch = null,
    idempotency = null,
  } = {}) {
    this.backgroundOffer = Boolean(backgroundOffer);
    this.chatReplies = chatReplies;
    this.illustrator = illustrator;
    this._planRequest = ''; // просьба, с которой начался план
    this._planHands = false; // план уже работал руками: в фон без владельца его не отдаём
    this.toolView = typeof toolView === 'function' ? toolView : null;
    // План хода (TurnPlans): шаги модели и их закрытие. Без хранилища агент работает как раньше.
    this.plans = plans && typeof plans.get === 'function' ? plans : null;
    this.chatId = chatId; // чат и пространство: по ним план сохраняется на диск
    this.workspaceId = workspaceId;
    this._lastPlan = null; // план прошлого хода: по «продолжай» он поднимается в новый ход
    this._planResume = null; // план, поднятый с диска: ответ обязан назвать сделанное
    this.stopGraceMs = Number.isFinite(stopGraceMs) && stopGraceMs >= 0 ? stopGraceMs : STOP_GRACE_MS;
    this.brain = brain;
    // После перезапуска неизвестно, что стало с окнами: действия запрещены, пока не сделан снимок экрана.
    this.lookFirst = Boolean(lookFirst);
    // Шаги кончились: не обрывать ход, а дать модели один ответ текстом с тем, что уже собрано.
    this.closeOnLimit = Boolean(closeOnLimit);
    this.tier = tier; // какая модель нужна этому агенту: уровень решает сервер Nox
    this.thinking = thinking; // null — берётся настройка владельца; фон задаёт низкое явно
    this.background = Boolean(background); // фоновая задача: уступает рабочий стол владельцу
    // Лимит вызовов инструментов за ход. Фоновые задачи получают больше: им не на кого отвлекаться.
    this.maxSteps = maxSteps > 0 ? maxSteps : MAX_TOOL_STEPS;
    // Потолок времени хода: проверяется между шагами, чтобы не оборвать действие на середине.
    this.turnDeadlineMs = Number.isFinite(turnDeadlineMs) && turnDeadlineMs > 0 ? turnDeadlineMs : 0;
    // Потолок времени шага: одно действие не держит ход бесконечно (E-1).
    this.stepDeadlineMs = Number.isFinite(stepDeadlineMs) && stepDeadlineMs > 0 ? stepDeadlineMs : 0;
    // Причина закрытия последнего подтверждения для журнала: timeout | stop | решение владельца (D-2).
    this._approvalOutcome = '';
    // Аварийный стоп (StopSwitch). Без него агент работает как раньше. Имя поля не stop: это метод агента.
    this.stopSwitch = stop;
    this.tools = tools;
    // policy может быть модулем с decide() или самой функцией
    this.policy = typeof policy === 'function' ? null : policy;
    this.decide = typeof policy === 'function' ? policy : (policy && policy.decide) || defaultDecide;
    this.approvals = approvals;
    this.journal = journal;
    this.mode = mode;
    this.workspace = workspace;
    this.systemPrompt = systemPrompt;
    // сообщения user/assistant/tool без system-промпта; history — сохранённый разговор с прошлого запуска
    this.history = Array.isArray(history) ? history : [];
    // В модель уходит только хвост разговора: короче запрос — быстрее ответ.
    this.maxContext = maxContext;
    // Время добавляется к последнему сообщению пользователя, а не к системному промпту: так кэш промпта не сбивается.
    this.clock = typeof clock === 'function' ? clock : null;
    // Показывать ответ модели по мере прихода. Фоновым агентам не нужно: их текст идёт в отчёт целиком.
    this.stream = Boolean(stream);
    // context(текст хода) → короткая справка к сообщению пользователя (память). Как и время, в историю не попадает.
    this.context = typeof context === 'function' ? context : null;
    this._turnContext = '';
    // Журнал скорости (turns.jsonl). Без пути выключен.
    this.turnLog = turnsLog instanceof TurnLog ? turnsLog : new TurnLog(turnsLog);
    this.sessionAllow = new Set(); // имена инструментов, одобренных «на сессию»
    this._policyEpoch = policyEpoch && typeof policyEpoch.current === 'function' ? policyEpoch : createPolicyEpoch();
    this._localPolicyEpoch = !(policyEpoch && typeof policyEpoch.current === 'function');
    // Аварийный стоп отзывает одобрения «на сессию» и обновляет эпоху политики: после «Возобновить» всё спрашивается заново.
    if (stop && typeof stop.onTrigger === 'function') {
      stop.onTrigger(() => {
        this.sessionAllow.clear();
        this._policyEpoch.bump('emergency_stop');
      });
    }
    this._turnCalls = new Map();
    this._unknownCalls = new Map(); // ключ вызова → имя: действия с неизвестным исходом в этом ходу, вслепую не повторяем
    this._unverifiedActionKeys = new Map(); // ключ вызова → действие без подтверждения: снимается подтверждающим чтением
    this._pendingCallIds = new Set();
    this._turn = null; // замеры текущего хода
    this._emitFn = typeof emit === 'function' ? emit : () => {};
    this._agentId = randomUUID();
    this._controller = null; // AbortController идущего хода; null, если хода нет
    this._pendingImages = []; // снимки от инструментов, которые ещё не попали в историю
    // Прогресс запуска: runId = id хода (связывает turns.jsonl, журнал и события окна).
    this._runId = null;
    this._runClosed = false; // итог запуска отправлен: поздние события этого запуска окну не идут
    this._step = 0; // порядковый номер шага (вызова инструмента) в запуске
    this._startedAt = null; // ISO-время начала запуска
    this._calls = []; // безопасная сводка шагов запуска для done.history (без аргументов и текстов)
    this._verification = { confirmed: 0, unverified: 0, failed: 0, reads: 0 };
    this._webLookupFailures = 0;
    this._unverifiedActions = 0; // действия (не чтения и не автоснимки) без подтверждения: понижают итог хода
    this._unverifiedStreak = 0; // сколько действий подряд осталось без подтверждения (для подсказки модели)
    this._idempotency = idempotency && typeof idempotency.acquire === 'function' ? idempotency : createIdempotencyGuard();
    this._sharedIdempotency = Boolean(idempotency && typeof idempotency.acquire === 'function');
  }

  // Первый запрос после простоя в разы медленнее: соединение и кэш промпта холодные. Прогрев тем же началом запроса, один токен ответа.
  async warm() {
    if (this._controller) return false;
    try {
      const system = typeof this.systemPrompt === 'function' ? this.systemPrompt() : this.systemPrompt;
      await this.brain.chat({ messages: [{ role: 'system', content: system }, { role: 'user', content: '.' }], tools: this._toolSpecs(), maxTokens: 1, purpose: 'warmup' });
      return true;
    } catch (err) {
      console.warn(`Прогрев не удался: ${errText(err)}`);
      return false;
    }
  }

  // Смена режима отзывает одобрения «на сессию», обновляет эпоху политики и отменяет
  // ожидающие подтверждения этого агента, выданные при прежнем режиме.
  setMode(mode) {
    const changed = this.mode !== mode;
    this.mode = mode;
    this.sessionAllow.clear();
    if (changed) {
      this._policyEpoch.bump('mode_change');
      if (this.approvals && typeof this.approvals.cancelWhere === 'function') {
        this.approvals.cancelWhere(
          (payload) => payload && payload.agentId === this._agentId && payload.mode !== mode,
          'режим доступа изменён',
        );
      }
    }
  }

  // Ответы, которые дали без модели (музыка), тоже попадают в историю: иначе на следующей реплике модель их не видит.
  remember(userText, assistantText, { artifacts, partial } = {}) {
    // Текст без модели тоже мог пересказать протокол: чистим имена инструментов и «Шаг N».
    const cleaned = stripServiceTokens(String(assistantText), this._toolNames());
    this.history.push({ role: 'user', content: String(userText) }, {
      role: 'assistant', content: cleaned,
      ...(artifacts?.length ? { artifacts } : {}), ...(partial?.length ? { partial } : {}),
    });
  }

  // Имена подключённых инструментов: по ним чистим служебные id из текста ответа.
  _toolNames() {
    return typeof this.tools.list === 'function'
      ? this.tools.list().map((item) => item && item.name).filter(Boolean) : [];
  }

  // Переключились на другой разговор: «продолжай» не должен поднимать план из прежнего.
  forgetPlan() {
    this._lastPlan = null;
    this._planResume = null;
    if (!this._sharedIdempotency) this._idempotency = createIdempotencyGuard();
  }

  // «Продолжай в фоне»: план уходит в долгое поручение. Его надо убрать и из памяти, и с диска,
  // иначе следующий «продолжай» поднимет тот же план заново. Смену разговора делает forgetPlan.
  dropSavedPlan() {
    if (!this.plans || typeof this.plans.drop !== 'function') return false;
    try {
      return this.plans.drop(this._planScope());
    } catch {
      return false;
    }
  }

  // Ключ сохранённого плана: один план на активный чат в пространстве.
  _planScope() {
    const read = (value) => {
      try {
        return typeof value === 'function' ? String(value() ?? '').trim() : String(value ?? '').trim();
      } catch {
        return '';
      }
    };
    return { chatId: read(this.chatId), workspaceId: read(this.workspaceId) || 'default', root: this.workspace };
  }

  // Цель для долгого поручения: просьба владельца и план с отметками сделанного.
  // null — продолжать в фоне нечего или нельзя (план закрыт либо работал руками).
  backgroundGoal() {
    const handoff = this.backgroundPlan();
    if (!handoff) return null;
    return `${handoff.plan.request || this._planRequest.slice(0, 600)}\n${planBrief(handoff.plan)}`.trim().slice(0, 2000);
  }

  planScope() {
    const { chatId, workspaceId } = this._planScope();
    return { chatId, workspaceId };
  }

  backgroundPlan() {
    const scope = this.planScope();
    const plan = this.plans?.load?.(scope) || this._lastPlan;
    if (!plan || this._planHands || !plan.steps.some((step) => step.status !== 'done')) return null;
    return { ...scope, plan };
  }

  _backgroundOffer() {
    if (!this.backgroundOffer || this._planHands || !this._planNoteText()) return '';
    return '\n\nМогу доделать в фоне, пока вы заняты: скажите «продолжай в фоне».';
  }

  // ownerText — то, что владелец сам написал в чате (без приложенных файлов). Только по нему политика узнаёт его слова;
  // у фоновых агентов его нет, и запись профиля там всегда с вопросом.
  async run(userText, { ownerText = '', turnContext = '', withIllustrations = true, route = null, capabilityGroups = null, compactPrompt = false, allowDynamicDiscovery = true, routeMeta = null, chatId = null } = {}) {
    if (this._controller) throw new Error('ход уже выполняется');
    const controller = new AbortController();
    this._controller = controller;
    this._chatId = chatId ? String(chatId) : null;
    this._hadSearch = false;
    this._hadCode = false;
    this._ownerText = String(ownerText || '');
    this._route = route || null;
    this._routeMeta = routeMeta && typeof routeMeta === 'object' ? routeMeta : null;
    this._capabilityGroups = Array.isArray(capabilityGroups) ? [...capabilityGroups] : null;
    this._compactPrompt = Boolean(compactPrompt);
    this._allowDynamicDiscovery = allowDynamicDiscovery !== false;
    this._unlockedGroups = new Set();
    this._discoverTool = this._route
      ? createDiscoverTool(
        () => this.tools.list(),
        (groups) => {
          for (const g of groups) this._unlockedGroups.add(g);
          // Как только модель открыла инструменты, снимаем компактный режим промпта для безопасности и правил действий.
          if (groups.some((g) => g !== 'web')) this._compactPrompt = false;
        }
      )
      : null;
    this._installEvidence = null;
    this._tainted = this._hasTaintHistory(); // в этом ходу или ранее в истории уже был недоверенный текст
    this._foreign = this._hasForeignHistory(); // а это — именно чужой текст (страница, файл, буфер, MCP), после которого руки идут с вопросом
    this._turnCalls = new Map(); // повторы вызовов считаем в пределах одного хода
    this._unknownCalls = new Map();
    this._unverifiedActionKeys = new Map();
    this._pendingCallIds = new Set();
    // Новый запуск: снимаем признак «итог отправлен» и обнуляем прогресс предыдущего запуска.
    this._runClosed = false;
    this._step = 0;
    this._calls = [];
    this._verification = { confirmed: 0, unverified: 0, failed: 0, reads: 0 };
    this._webLookupFailures = 0;
    this._unverifiedActions = 0;
    this._unverifiedStreak = 0;
    const text = userText == null ? '' : String(userText);
    this._turn = {
      id: randomUUID().slice(0, 8),
      started: Date.now(),
      searchSources: new Map(),
      ...(this.chatReplies ? { artifacts: new Map(), actions: new Map() } : {}),
      userChars: text.length,
      modelCalls: 0,
      modelMs: 0,
      toolCalls: 0,
      toolWallMs: 0,
      waitMs: 0,
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      reasoningChars: 0,
      answerChars: 0,
      outcome: null,
    };
    // runId связан с ходом: тот же id пишется в turns.jsonl, события окна и журнал действий.
    this._runId = this._turn.id;
    this._startedAt = new Date(this._turn.started).toISOString();
    this._activity = (this.chatReplies || this._route)
      ? createActivityEmitter(this._runId, (ev) => (
        ev?.event?.kind?.startsWith('task.') ? this._emitRaw(ev) : this._emit(ev)
      ), { chatId: this._chatId })
      : null;
    if (this._activity) this._activity.emit('accepted', { summary: 'Запрос принят' });
    if (withIllustrations && this.illustrator && this._ownerText) {
      this._turn.illustration = this.illustrator(this._ownerText, controller.signal, {
        onReady: (cards) => {
          if (this._runClosed || controller.signal.aborted || !Array.isArray(cards) || !cards.length) return;
          this._activity?.emit('images.ready', {
            summary: `Подбираю фотографии (${cards.length})`,
            payload: { items: cards },
          });
        },
      });
    }
    if (this._route) {
      this._activity.emit('route.selected', {
        summary: `Маршрут: ${this._route}`,
        payload: { route: this._route, reason: routeMeta?.reason, manual: Boolean(routeMeta?.manual) },
      });
      this._emit({
        type: 'route_selected',
        runId: this._runId,
        route: this._route,
        ...(routeMeta && typeof routeMeta === 'object' ? {
          reason: routeMeta.reason || null,
          confidence: routeMeta.confidence ?? null,
          manual: Boolean(routeMeta.manual),
          ...(routeMeta.classifier ? { classifier: routeMeta.classifier } : {}),
        } : {}),
      });
    }
    this.history.push({ role: 'user', content: text });
    this._turnContext = '';
    if (this.context) {
      try {
        this._turnContext = String(this.context(text) || '');
        if (this._turnContext.trim() && this._activity) {
          this._activity.emit('memory.recalled', {
            summary: 'Вспоминаю сохранённый контекст…',
            payload: { icon: 'book' },
          });
        }
      } catch (err) {
        console.warn(`Справка к ходу не собрана: ${errText(err)}`);
      }
    }
    const note = typeof turnContext === 'string' ? turnContext.trim() : '';
    const routeConstraints = Array.isArray(routeMeta?.constraints) && routeMeta.constraints.length
      ? `Явные ограничения пользователя (строго соблюдай, не выполняй запрещённые действия): ${routeMeta.constraints.join('; ')}.`
      : '';
    if (note || routeConstraints) {
      this._turnContext = [this._turnContext, note, routeConstraints].filter(Boolean).join('\n\n');
    }
    // «Продолжай» поднимает незакрытый план этого разговора. Сначала — сохранённый на диск
    // (переживает перезапуск), затем — из памяти прошлого хода. Модель видит, что уже сделано.
    this._planResume = null;
    if (this.plans) {
      try {
        const saved = this.plans.start(this._runId, { ...this._planScope(), request: text });
        const unfinished = (plan) => Boolean(plan && Array.isArray(plan.steps) && plan.steps.some((s) => s.status !== 'done'));
        let raised = false;
        if (isResumePhrase(text)) {
          const fromDisk = unfinished(saved) ? saved : null;
          const fromMemory = unfinished(this._lastPlan) ? this._lastPlan : null;
          const candidate = fromDisk || fromMemory;
          if (candidate) {
            const seeded = this.plans.seed(this._runId, candidate);
            if (fromDisk) {
              // Заметка прямо называет сделанное, файлы и следующий шаг: после перезапуска модель
              // не должна начинать заново и не должна решать, что было сделано, по своей памяти.
              this._planResume = candidate;
              this._turnContext = [this._turnContext, planResumeNote(candidate)].filter(Boolean).join('\n');
            } else {
              this._turnContext = [this._turnContext, planBrief(seeded)].filter(Boolean).join('\n');
            }
            this._planRequest = String(candidate.request || this._planRequest || text);
            raised = true;
          }
        }
        if (!raised) { this._planRequest = String(text); this._planHands = false; }
      } catch (err) {
        // Сбой хранилища не должен рвать чат: ход идёт как обычно, без памятки.
        console.warn(`план хода не поднят: ${errText(err)}`);
        this._planRequest = String(text);
        this._planHands = false;
      }
    } else {
      this._planRequest = String(text);
      this._planHands = false;
    }
    let finalOutcome = null;
    this.lastError = null; // текст ошибки хода для дел: итог run() остаётся {ok, outcome}
    // Аварийный стоп прерывает идущий запрос и инструмент у любого агента (чат, миссия, Telegram), а не только между шагами.
    const offStop = this.stopSwitch ? this.stopSwitch.onTrigger(() => { if (!controller.signal.aborted) this.stop(); }) : null;
    try {
      await this._loop(controller.signal);
    } catch (err) {
      this._turn.outcome = controller.signal.aborted ? 'stopped' : 'error';
      this.lastError = errText(err);
      // При отмене done уже отправлен из stop(), поэтому молчим.
      if (!controller.signal.aborted) {
        this._emit({ type: 'error', message: errText(err), ...(this._runId ? { runId: this._runId } : {}), status: 'failed' });
        this._status('error');
        // done с честным итогом: ошибка — не успех. Статус ошибки уже показан, idle не перебиваем.
        this._endTurn({ idle: false });
      }
    } finally {
      if (controller.signal.aborted && !this._turn.outcome) this._turn.outcome = 'stopped';
      finalOutcome = this._turn.outcome;
      if (offStop) offStop();
      // План хода остаётся в памяти агента и сохраняется на диск: по «продолжай» он вернётся
      // в следующий ход (или после перезапуска), а закрытый план с диска убирается.
      if (this.plans) {
        const plan = this.plans.get(this._runId);
        if (plan) this._lastPlan = plan;
        try {
          this.plans.finish(this._runId);
        } catch (err) {
          console.warn(`план хода не сохранён: ${errText(err)}`);
        }
      }
      this._logTurn();
      this._installEvidence = null;
      this._controller = null;
    }
    // Честный итог хода: ok только если модель дала ответ. Лимит, зацикливание, ошибка и стоп — не успех.
    return { ok: finalOutcome === 'answer', outcome: finalOutcome };
  }

  // Остановка идущего хода. Вызов без хода ничего не шлёт в окно: лишний done не должен появляться.
  stop() {
    if (!this._controller) return;
    if (this._turn && !this._turn.outcome) this._turn.outcome = 'stopped';
    try {
      this._controller.abort();
    } catch {
      // AbortController.abort() не бросает; страховка на случай подменённого контроллера.
    }
    this._endTurn();
  }

  // true, если включён аварийный стоп: новых действий и вызовов модели быть не должно.
  _stopped() {
    return Boolean(this.stopSwitch && this.stopSwitch.isStopped());
  }

  async _loop(signal) {
    let steps = 0;
    let round = 0;
    // true после зацикливания: следующий запрос просит ответ текстом, без инструментов.
    let answerOnly = false;
    for (;;) {
      // Ход уже отменён (stop/cancel): поздний ответ модели не возобновляет запуск и не идёт в окно.
      if (signal.aborted) {
        if (this._turn && !this._turn.outcome) this._turn.outcome = 'stopped';
        return this._endTurn();
      }
      if (this._stopped()) {
        this._turn.outcome = 'stopped';
        this._emit({ type: 'text', delta: 'Аварийный стоп включён: новые действия не запускаю. Возобновите в трее.', ...(this._runId ? { runId: this._runId } : {}) });
        return this._endTurn();
      }
      // Потолок времени: проверяем перед новым шагом, а не посреди действия. Владелец не должен
      // молча ждать, пока модель ходит кругами; ход честно останавливается с тем, что уже сделано.
      if (this.turnDeadlineMs && Date.now() - this._turn.started > this.turnDeadlineMs) {
        const minutes = Math.max(1, Math.round(this.turnDeadlineMs / 60000));
        const steps = this._turn.toolCalls;
        const text = this._withPlanNote(`Ход занял больше ${minutes} мин — остановил, чтобы не держать вас. Сделано шагов: ${steps}; что успел, видно выше. Если нужно, скажите «продолжай» — доделаю.`) + this._backgroundOffer();
        this.history.push({ role: 'assistant', content: text });
        this._turn.outcome = 'timeout';
        this._emit({ type: 'text', delta: text, ...(this._runId ? { runId: this._runId } : {}) });
        return this._endTurn();
      }
      round += 1;
      // Первый круг — это планирование, следующие — выполнение/обдумывание следующего шага.
      this._status('thinking', {
        status: round === 1 ? 'planning' : 'running',
        step: this._step,
        label: round === 1 ? 'Ход работы · Выполняется' : 'Ход работы · Выполняется',
        startedAt: this._startedAt,
      });
      const res = await this._callModel(round, answerOnly, signal);
      if (signal.aborted) {
        if (!this._turn.outcome) this._turn.outcome = 'stopped';
        return this._endTurn();
      }
      if (this._stopped()) {
        this._turn.outcome = 'stopped';
        return this._endTurn();
      }

      let calls = (res.toolCalls || []).map((c) => {
        const tool = c && c.name ? this._resolveTool(c.name) : null;
        const args = !c.argsError && tool ? coerceToolArgs(tool, c.args) : c.args;
        return { ...c, id: c.id || randomUUID(), args };
      });
      // Инструменты на этом шаге запрещены: вызовы, если модель их всё же прислала, не выполняем.
      if (answerOnly) calls = [];
      if (this.chatReplies) {
        const clarifyCalls = calls.filter((call) => call.name === CLARIFY_SPEC.function.name && !call.argsError);
        const clarification = clarifyCalls.map((call) => clarificationFrom(call.args)).find(Boolean);
        if (clarification) {
          const { question, options } = clarification;
          this.history.push({ role: 'assistant', content: question, clarification: options });
          this._turn.answerChars = question.length;
          this._turn.outcome = 'answer';
          this._emit({ type: 'text', delta: `${this._streamedChars ? '\n\n' : ''}${question}`, runId: this._runId });
          return this._endTurn();
        }
        // Открытый уточняющий вопрос без готовых вариантов (например, имя контакта): не падаем с «неизвестный инструмент: clarify».
        const openQuestion = clarifyCalls
          .map((call) => (typeof call.args?.question === 'string' ? call.args.question.trim() : ''))
          .find(Boolean);
        if (openQuestion) {
          this.history.push({ role: 'assistant', content: openQuestion });
          this._turn.answerChars = openQuestion.length;
          this._turn.outcome = 'answer';
          this._emit({ type: 'text', delta: `${this._streamedChars ? '\n\n' : ''}${openQuestion}`, runId: this._runId });
          return this._endTurn();
        }
      }
      const text = res.content || (answerOnly && calls.length === 0 ? LOOP_FALLBACK : '');
      const assistant = {
        role: 'assistant',
        content: text || (calls.length ? null : ''),
      };
      // DeepSeek в режиме размышлений с вызовом инструментов требует reasoning_content обратно.
      if (res.reasoningContent) assistant.reasoning_content = res.reasoningContent;
      if (calls.length) {
        assistant.tool_calls = calls.map(toWireToolCall);
        if (this._tainted === true || this._foreign === true || this._hasBrowserContext()) {
          assistant.provenance = { untrusted: true };
        }
      }
      this._pendingCallIds = new Set(calls.map((c) => c.id).filter(Boolean));
      this.history.push(assistant);

      // Текст перед вызовом инструмента показываем сразу (даже без стриминга), чтобы владелец видел ход работы.
      if (calls.length && (this._streamedChars || text)) {
        const delta = this._streamedChars ? '\n\n' : `${text}\n\n`;
        this._emit({ type: 'text', delta, ...(this._runId ? { runId: this._runId } : {}) });
      }
      if (calls.length === 0) {
        if (text && !this._streamedChars) this._emit({ type: 'text', delta: text, ...(this._runId ? { runId: this._runId } : {}) });
        this._turn.answerChars = text.length;
        this._turn.outcome = answerOnly ? 'loop' : 'answer';
        // Сверка плана: после «продолжай» код сам называет сделанное, а незакрытое дописывает ниже;
        // ответ с незакрытым планом — «не уверен».
        this._closeResumeNote();
        this._closePlanNote();
        const imageWait = this._turn.illustration?.wait?.();
        if (imageWait) await imageWait;
        return this._endTurn();
      }

      // Каждому tool_call должен соответствовать ответ role 'tool', даже если вызов не выполнен.
      let limitHit = false;
      const roundStarted = Date.now();
      let repeatsDenied = 0;
      let humanNeeded = false;
      let turnStop = null; // отказ модели продолжать: impossible/needs_human/unsure
      const run = async (call) => {
        const result = await this._runCall(call, signal, round);
        if (result.repeat) repeatsDenied += 1;
        if (result.data && result.data.needsHuman === true) humanNeeded = true;
        const stop = result.data && result.data.turnStop;
        if (stop && !turnStop && STOP_WORDS[stop.kind]) turnStop = stop;
        return result;
      };
      // Зависимостный планировщик раунда: независимые вызовы чтения (T0 без вопроса) идут параллельно
      // даже в смешанных раундах, а действия с эффектом — строго последовательно с сохранением порядка ответов.
      const roundResults = new Array(calls.length);
      const allowedNow = this._allowedToolNames();
      const batches = planRoundBatches(calls, (call) => {
        if (signal.aborted || call.argsError) return false;
        const tool = this._resolveTool(call.name);
        if (!tool) return false;
        if (allowedNow instanceof Set && !allowedNow.has(tool.name)) return false;
        return isSafeParallelRead(tool, this._verdict(tool, call.args));
      });
      let broken = false;
      for (const batch of batches) {
        if (batch.kind === 'parallel' && !signal.aborted) {
          const room = Math.max(0, this.maxSteps - steps);
          const runNow = batch.items.slice(0, room);
          const overflow = batch.items.slice(room);
          steps += runNow.length;
          const results = await Promise.all(runNow.map((entry) => run(entry.call)));
          runNow.forEach((entry, i) => { roundResults[entry.index] = results[i]; });
          for (const entry of overflow) {
            limitHit = true;
            roundResults[entry.index] = { ok: false, summary: `лимит шагов (${this.maxSteps}) исчерпан` };
          }
          continue;
        }
        for (const { index, call } of batch.items) {
          const tool = this._resolveTool(call.name);
          if (signal.aborted) {
            roundResults[index] = { ok: false, summary: 'остановлено' };
          } else if (broken && tool && tool.risk !== 'T0') {
            const skipped = { ...(this._runId ? { runId: this._runId } : {}), step: ++this._step, status: 'cancelled', target: safeTarget(call.args) };
            const skippedResult = { ok: false, summary: 'пропущено: предыдущий шаг серии не удался' };
            this._emit({ type: 'tool_start', id: call.id, name: call.name, args: call.args, risk: tool.risk, ...skipped });
            this._emit({ type: 'tool_result', id: call.id, name: call.name, ...skippedResult, decision: 'skip', ...skipped });
            this._recordChatAction(call, skipped.step, skipped.target, 'failed', skippedResult);
            roundResults[index] = { ok: false, summary: 'не выполнено: предыдущий шаг серии не удался. Сверь состояние чтением и реши заново' };
          } else if (steps >= this.maxSteps) {
            limitHit = true;
            if (tool && tool.risk !== 'T0') this._recordChatAction(call, ++this._step, safeTarget(call.args), 'failed', { summary: 'Достигнут предел шагов' });
            roundResults[index] = { ok: false, summary: `лимит шагов (${this.maxSteps}) исчерпан` };
          } else {
            steps += 1;
            const result = await run(call);
            if (!result.ok) broken = true;
            roundResults[index] = result;
          }
        }
      }
      for (let i = 0; i < calls.length; i += 1) {
        this._pushToolResult(calls[i].id, roundResults[i] || { ok: false, summary: 'остановлено' });
      }
      this._pendingCallIds.clear();
      this._flushImages();
      this._turn.toolWallMs += Date.now() - roundStarted;
      if (signal.aborted) {
        if (!this._turn.outcome) this._turn.outcome = 'stopped';
        return this._endTurn();
      }
      // Модель сама сказала, что дальше нельзя: ход кончается честным видом остановки.
      if (turnStop) {
        const text = this._withPlanNote(`${STOP_WORDS[turnStop.kind]}: ${turnStop.reason}`);
        this.history.push({ role: 'assistant', content: text });
        this._turn.answerChars = text.length;
        this._turn.outcome = turnStop.kind;
        this._emit({ type: 'text', delta: text, ...(this._runId ? { runId: this._runId } : {}) });
        return this._endTurn();
      }
      // Капча или второй вход: дальше без человека нельзя. Ход кончается, продолжение — после ответа владельца.
      if (humanNeeded) {
        const text = this._withPlanNote(NEEDS_HUMAN_TEXT);
        this.history.push({ role: 'assistant', content: text });
        this._emit({ type: 'text', delta: text, ...(this._runId ? { runId: this._runId } : {}) });
        this._turn.outcome = 'needs_human';
        return this._endTurn();
      }
      if (this.closeOnLimit && steps >= this.maxSteps) {
        answerOnly = true;
        continue;
      }
      if (limitHit) {
        this._turn.outcome = 'limit';
        this._emit({ type: 'text', delta: this._withPlanNote(`Достигнут лимит шагов инструментов (${this.maxSteps}) за один ход.`) + this._backgroundOffer(), ...(this._runId ? { runId: this._runId } : {}) });
        return this._endTurn();
      }
      // Все вызовы шага — повторы: модель ходит по кругу. Дальше просим ответить по уже полученным данным.
      if (repeatsDenied > 0 && repeatsDenied === calls.length) answerOnly = true;
    }
  }

  // Вызов модели с замером. answerOnly — ответить текстом, без вызова инструментов.
  async _callModel(round, answerOnly, signal) {
    const messages = this._messages();
    const tools = this._toolSpecs();
    const started = Date.now();
    const base = { kind: 'model', turn: this._turn.id, round, messages: messages.length, tools: tools.length };
    if (answerOnly) base.toolChoice = 'none';
    let res;
    try {
      this._streamedChars = 0;
      if (this._activity && !signal.aborted && !this._runClosed) {
        const stageText = describeModelStage({
          round,
          answerOnly,
          hadSearch: this._hadSearch,
          hadCode: this._hadCode,
          hadTools: Boolean(this._turn && this._turn.toolCalls > 0),
          phase: 'start',
        });
        this._activity.emit('stage.updated', {
          summary: stageText,
          payload: { phase: round === 0 ? 'analyzing' : (answerOnly ? 'answering' : 'synthesizing'), icon: 'clock' },
        });
      }
      const onStreamEvent = (ev) => {
        if (!this._activity || signal.aborted || this._runClosed || !ev) return;
        if (ev.phase === 'reasoning') {
          this._activity.emit('stage.updated', {
            summary: describeModelStage({ phase: 'reasoning' }),
            payload: { phase: 'reasoning', icon: 'clock' },
          });
        } else if (ev.phase === 'answering') {
          this._activity.emit('answer.delta', {
            summary: describeModelStage({ phase: 'answering' }),
            payload: { phase: 'answering' },
          });
        }
      };
      const onDelta = (delta) => {
        if (signal.aborted) return;
        if (this._turn.firstTextMs === undefined) this._turn.firstTextMs = Date.now() - this._turn.started;
        this._streamedChars += delta.length;
        this._emit({ type: 'text', delta, ...(this._runId ? { runId: this._runId } : {}) });
      };
      res = await this.brain.chat({ messages, tools, signal, ...(this.tier ? { tier: this.tier } : {}), ...(this.thinking ? { thinking: this.thinking } : {}), ...(answerOnly ? { toolChoice: 'none' } : {}), ...(this.stream ? { onDelta, onStreamEvent } : {}) });
    } catch (err) {
      const ms = Date.now() - started;
      this._turn.modelCalls += 1;
      this._turn.modelMs += ms;
      this.turnLog.write({ ...base, ms, ok: false, error: errLabel(err) });
      throw err;
    }
    const ms = Date.now() - started;
    const stats = (res && res.stats) || {};
    const t = this._turn;
    t.modelCalls += 1;
    t.modelMs += ms;
    t.promptTokens += stats.promptTokens || 0;
    t.completionTokens += stats.completionTokens || 0;
    t.reasoningTokens += stats.reasoningTokens || 0;
    const reasoningChars = res && res.reasoningContent ? String(res.reasoningContent).length : 0;
    t.reasoningChars += reasoningChars;
      if (this.turnLog.enabled) {
      this.turnLog.write({
        ...base,
        route: this._route || null,
        ms,
        ttftMs: stats.ttftMs ?? null,
        ok: true,
        requestChars: stats.requestChars != null ? stats.requestChars : JSON.stringify({ messages, tools }).length,
        promptTokens: stats.promptTokens ?? null,
        cachedTokens: stats.cachedTokens ?? null,
        completionTokens: stats.completionTokens ?? null,
        reasoningTokens: stats.reasoningTokens ?? null,
        reasoningChars,
        reasoning: stats.reasoning || null,
        toolCalls: (res && res.toolCalls ? res.toolCalls : []).map((c) => c.name),
        answerChars: res && res.content ? String(res.content).length : 0,
      });
    }
    return res;
  }

  async _runCall(call, signal, round) {
    call = structuredClone(call);
    // Ход уже остановлен: поздний вызов не начинается и поздний ответ не оживляет запуск.
    if (signal.aborted || this._runClosed) {
      return { ok: false, summary: 'остановлено: ход прерван', cancelled: true };
    }
    if (call.name === 'app_search') this._installEvidence = null;
    const tool = this._resolveTool(call.name);
    const risk = tool ? tool.risk : null;
    const started = Date.now();
    let waitMs = 0;
    let execMs = 0;
    // Порядковый номер шага в запуске: им окно и журнал связывают событие с записью истории.
    const step = (this._step += 1);
    const target = safeTarget(call.args);
    const stepStartedAt = new Date(started).toISOString();
    this._emit({
      type: 'tool_start', id: call.id, name: call.name, args: structuredClone(call.args), risk,
      ...(this._runId ? { runId: this._runId } : {}), step, status: 'running',
      label: STEP_WORDS.running, ...(target ? { target } : {}), startedAt: stepStartedAt,
    });
    if (this._activity && call.name !== TOOLS_DISCOVER_NAME) {
      if (WEB_LOOKUPS.has(call.name)) this._hadSearch = true;
      if (/^(?:code_|fs_|project_|terminal_)/.test(call.name)) this._hadCode = true;
      const desc = describeToolActivity(call.name, call.args, 'start');
      if (desc.kind === 'search.started') {
        const q = (call.args && (call.args.query || (Array.isArray(call.args.queries) && call.args.queries[0]) || call.args.title)) || '';
        this._activity.emit('search.started', {
          stepId: call.id,
          summary: desc.summary,
          payload: { query: q, news: Boolean(call.args && call.args.news), icon: desc.icon },
        });
      } else if (desc.kind === 'page.read') {
        this._activity.emit('page.read', {
          stepId: call.id,
          summary: desc.summary,
          payload: { host: desc.detail || (target && target.url ? String(target.url).slice(0, 80) : undefined), icon: desc.icon },
        });
      } else if (desc.kind === 'memory.recalled') {
        this._activity.emit('memory.recalled', {
          stepId: call.id,
          summary: desc.summary,
          payload: { detail: desc.detail, icon: desc.icon },
        });
      } else {
        this._activity.emit('tool.started', {
          stepId: call.id,
          summary: desc.summary,
          payload: { icon: desc.icon, ...(desc.detail ? { detail: desc.detail } : {}) },
        });
      }
    }
    // Старт вызова пишем до выполнения: если конец не появится (перезапуск, сбой), вызов был прерван.
    if (this._turn) this.turnLog.write({ kind: 'tool_start', turn: this._turn.id, round, callId: call.id, name: call.name, risk });

    // Повтор считается по намерению: после нового наблюдения id меняется, а кнопка та же (C-1).
    const key = intentKey(call);
    const repeats = (this._turnCalls.get(key) || 0) + 1;
    this._turnCalls.set(key, repeats);

    // resolution — итог для журнала: allow | once | session | reject | deny
    let resolution;
    let result;
    let repeat = false;
    let afterStop = false; // инструмент ответил уже после остановки хода
    let hung = false; // инструмент не ответил и после срока ожидания
    let approvalToken;
    let approvalMeta = null;
    this._approvalOutcome = ''; // причина закрытия подтверждения этого вызова (D-2)
    const allowedSurface = this._allowedToolNames();
    if (!tool) {
      resolution = 'deny';
      result = { ok: false, summary: `неизвестный инструмент: ${call.name}` };
    } else if (allowedSurface instanceof Set && !allowedSurface.has(tool.name)) {
      resolution = 'deny';
      result = { ok: false, summary: `инструмент недоступен в текущем маршруте: ${call.name}` };
    } else if (call.name === 'browser_pay' && this._turn?.paymentAttempted) {
      resolution = 'deny';
      result = { ok: false, summary: 'Попытка оплаты уже была. Сначала проверьте чек или списание' };
    } else if (this._unknownCalls.has(key)) {
      resolution = 'deny';
      // Первый отказ — не зацикливание: модель должна успеть прочитать состояние на следующем шаге.
      repeat = repeats > MAX_REPEATS;
      result = {
        ok: false,
        summary: isOneShot(call.name)
          ? 'повтор не выполнен: подтверждения результата нет, отправка могла уже пройти. Такое действие без подтверждения не повторяют: сверь состояние чтением и скажи владельцу'
          : 'повтор не выполнен: исход этого действия неизвестен, оно могло уже сработать. Сначала прочитай настоящее состояние (screen_look, ui_elements, browser_read, workspace_list), потом решай',
      };
    } else if (hungHands && isHandsAction(call.name)) {
      resolution = 'deny';
      result = { ok: false, summary: 'предыдущее действие на рабочем столе не ответило: его исход неизвестен. Новые действия не начинаю, пока оно не завершится; чтение и вопрос владельцу доступны' };
    } else if (this.lookFirst && tool.risk !== 'T0' && call.name !== 'screen_look') {
      resolution = 'deny';
      this._turnCalls.set(key, repeats - 1); // действие не выполнялось: после снимка его можно сделать
      result = { ok: false, summary: 'действие не выполнено: после перезапуска сначала сверь экран снимком (screen_look), затем продолжай. Что не подтверждено в записках, не повторяй вслепую' };
    } else if (repeats > MAX_REPEATS && !LIVE_STATE_READS.has(call.name)) {
      resolution = 'deny';
      repeat = true;
      result = { ok: false, summary: 'повтор: этот вызов уже выполнялся, его результат выше. Ответь по нему или скажи владельцу, что не получилось' };
    } else if (call.argsError) {
      resolution = 'deny';
      result = { ok: false, summary: `некорректные аргументы: ${call.argsError}` };
    } else if (this._stopped()) {
      // Стоп не даёт начать новое действие: ни сразу, ни после подтверждения.
      resolution = 'stop';
      result = { ok: false, summary: 'остановлено: аварийный стоп' };
    } else if (this._handsUnclosed(call)) {
      resolution = 'deny';
      result = { ok: false, summary: 'в прошлом ходу действие на экране осталось без подтверждения (журнал). Сначала прочитай состояние (screen_look, desktop_observe, ui_elements) и спроси владельца, потом повторяй' };
    } else if (this._idempotency.check(this._runId, call.name, call.args, tool.source).duplicate) {
      const dup = this._idempotency.check(this._runId, call.name, call.args, tool.source);
      resolution = 'deny';
      result = { ok: false, summary: dup.reason };
    } else {
      resolution = this._verdict(tool, call.args);
      if (resolution === 'ask' && tool.prepareApproval) {
        try {
          const prepared = await tool.prepareApproval(call.args, signal);
          approvalToken = prepared.token;
          call.approvalDetail = prepared.detail;
        } catch (err) {
          resolution = 'deny';
          result = { ok: false, summary: errText(err) };
        }
      }
      if (resolution === 'ask' && !signal.aborted && !this._stopped()) {
        const snapshotBeforeAsk = this._makeApprovalSnapshot(tool, call.args);
        const approvedAction = `${call.name}:${stableKey(call.args || {})}`;
        const askStarted = Date.now();
        resolution = await this._askApproval(tool, call, signal, { step, target, startedAt: stepStartedAt, snapshot: snapshotBeforeAsk });
        waitMs = Date.now() - askStarted;
        if (`${call.name}:${stableKey(call.args || {})}` !== approvedAction) resolution = 'reject';
        // Отправка, публикация, удаление и производные записи после чтения вкладки: каждое действие — отдельное согласие.
        if (resolution === 'session' && (isOneShot(tool.name, call.args) || (this._hasBrowserContext() && (BROWSER_TAINT_WRITES.has(tool.name) || isEgress(tool.name))))) resolution = 'once';
        const usedSnapshot = (call._approvalSnapshot && typeof call._approvalSnapshot === 'object') ? call._approvalSnapshot : snapshotBeforeAsk;
        approvalMeta = { decision: resolution, snapshot: usedSnapshot };
      }
      if (resolution === 'deny' || resolution === 'reject') {
        result ||= { ok: false, summary: this._denyText(call, resolution) };
      } else if (this._stopped() || signal.aborted || this._runClosed) {
        // Стоп пришёл, пока ждали подтверждение, или отказ/закрытие окна: действие не выполняем.
        resolution = 'stop';
        result = { ok: false, summary: 'остановлено: аварийный стоп или отмена' };
      } else {
        // Единый Execution Gate: синхронная JIT-проверка прав, эпохи политики, доступности в маршруте
        // и атомарный захват идемпотентности непосредственно перед tool.run().
        const freshTool = this._resolveTool(call.name);
        const freshAllowed = this._allowedToolNames();
        const gate = authorizeExecution({
          tool: freshTool,
          name: call.name,
          args: call.args,
          allowedTools: freshAllowed,
          signal,
          stopSwitch: this.stopSwitch,
          runClosed: this._runClosed,
          decide: (input) => this._verdictFromInput(freshTool, input),
          policyInput: freshTool ? this._policyInput(freshTool, call.args) : {},
          approval: approvalMeta,
          policyEpoch: this._policyEpoch.current(),
          runId: this._runId,
          idempotency: { guard: this._idempotency, scopeId: this._runId },
        });
        if (!gate.allowed) {
          resolution = gate.resolution;
          if (gate.staleApproval) this._approvalOutcome = 'stale';
          result = { ok: false, summary: gate.reason || this._denyText(call, resolution) };
        } else {
          resolution = gate.resolution;
          // Одобрение «на сессию» сохраняем только после успешного прохождения Execution Gate (актуальные режим и эпоха).
          if (resolution === 'session' && !this._stopped() && !signal.aborted && !this._runClosed) {
            this.sessionAllow.add(allowKey(freshTool.name, call.args));
          }
          this._status('acting', { status: 'running', step, label: STEP_WORDS.running, ...(target ? { target } : {}), startedAt: stepStartedAt });
          const execStarted = Date.now();
          // Потолок шага: одно действие не должно держать ход бесконечно (E-1). Отмена шага
          // не отменяет начатую доставку — такой исход уходит как unknown (E-2).
          const stepAbort = new AbortController();
          const onTurnAbort = () => stepAbort.abort();
          signal.addEventListener('abort', onTurnAbort, { once: true });
          const stepLimit = (call.name === 'ui_wait' || call.name === 'app_open') ? 0 : this.stepDeadlineMs;
          const stepTimer = stepLimit ? setTimeout(() => stepAbort.abort(), stepLimit) : null;
          let exec;
          try {
            if (call.name === 'browser_pay' && this._turn) this._turn.paymentAttempted = true;
            exec = this._execute(freshTool, call.args, stepAbort.signal, { step, target, startedAt: stepStartedAt, callId: call.id,
              approvalToken: resolution === 'once' ? approvalToken : undefined });
            result = await this._settleOrGiveUp(exec, stepAbort.signal);
            const uncertain = Boolean(result === HUNG || (result && (result.verified === 'unknown' || result.thrown)));
            this._idempotency.commit(gate.idemKey, {
              ok: Boolean(result && result !== HUNG && result.ok),
              uncertain,
              summary: result && result !== HUNG ? result.summary : '',
            });
          } catch (err) {
            this._idempotency.commit(gate.idemKey, { ok: false, uncertain: true });
            throw err;
          } finally {
            if (stepTimer) clearTimeout(stepTimer);
            signal.removeEventListener('abort', onTurnAbort);
          }
          execMs = Date.now() - execStarted;
          if (result === HUNG) {
            hung = true;
            result = { ok: false, summary: 'не удалось остановить: действие не отвечает, его исход неизвестен', verified: 'unknown', evidence: `действие не ответило за ${Math.round(this.stopGraceMs / 1000)} с после остановки` };
            // Зависшие руки держат новые действия, пока процесс не завершится (E-3).
            hungHands = { callId: call.id, name: call.name, since: Date.now() };
            // Если действие всё же завершится, его настоящий итог допишется отдельной записью.
            const base = { call, risk, step, target, startedAt: stepStartedAt, runId: this._runId, mode: this.mode, decision: resolution };
            exec.then((real) => { hungHands = null; this._reportLate(base, real); });
          }
          // Инструмент ответил уже после остановки хода: это не успех и не повод продолжать запуск.
          if (signal.aborted || this._runClosed) {
            // Ход не продолжается, но правду о действии не прячем: если оно всё же завершилось,
            // владелец и журнал видят его настоящий итог, а не «остановлено».
            afterStop = true;
            if (result.ok) result = { ...result, summary: `завершилось после запроса остановки: ${result.summary}` };
            else resolution = 'stop';
            // Отмена в полёте: действие могло быть доставлено — повторять нельзя (E-2, C-1).
            if (result.verified === 'unknown' && risk !== 'T0' && !STATE_READERS.has(call.name)) {
              this._unknownCalls.set(key, { name: call.name, args: call.args });
            }
          } else {
            if (freshTool.name === 'app_search' && result.ok) {
              const query = String((call.args && call.args.query) || '').trim();
              const id = uniqueSearchMatch(query, result.data && result.data.text);
              if (id) this._installEvidence = { query, id };
            }
            const reader = STATE_READERS.has(call.name);
            // Сбой посреди действия (таймаут, обрыв) — тоже неизвестный исход: оно могло успеть сработать.
            if ((result.verified === 'unknown' || result.thrown) && risk !== 'T0' && !reader) this._unknownCalls.set(key, { name: call.name, args: call.args });
            if (reader && result.ok) this._stateRead(call.name, call.args);
            // Дальше в этом ходу исходящие действия спрашиваем: текст извне мог содержать чужие указания.
            // Руки (клики, ввод, клавиши) — только после именно чужого текста: свой снимок экрана чужим не считаем.
            if (result.ok && isTaintSource(call.name, freshTool.source)) this._tainted = true;
            if (result.ok && isForeignTextSource(call.name, freshTool.source)) this._foreign = true;
          }
        }
      }
    }

    // Честный статус шага: успех — только когда инструмент подтвердил результат; чтение без проверки
    // считается выполненным, а действие без подтверждения — «не проверено», а не успехом.
    const stopped = resolution === 'deny' || resolution === 'reject' || resolution === 'stop';
    // Остановка в полёте с неизвестным исходом — не провал (E-2): действовало ли — неизвестно.
    const cancelledUnknown = stopped && result.verified === 'unknown';
    let callStatus = 'succeeded';
    if (hung) callStatus = 'unverified';
    else if (cancelledUnknown) callStatus = 'unverified';
    else if (stopped || !result.ok || result.verified === 'failed') callStatus = 'failed';
    else if (result.verified === 'unknown' || (risk !== 'T0' && result.verified !== 'confirmed')) callStatus = 'unverified';
    // Нормализованный итог проверки: unverified — не «подтверждено». null — проверка не предусмотрена (чтение).
    const verifiedStatus = result.verified === 'confirmed' ? 'confirmed'
      : result.verified === 'failed' ? 'failed'
        : result.verified === 'unknown' ? 'unverified'
          : risk !== 'T0' && !stopped ? 'unverified' : null;
    if (callStatus === 'failed') {
      this._verification.failed += 1;
      if (!stopped && WEB_LOOKUPS.has(call.name)) this._webLookupFailures += 1;
    }
    else if (callStatus === 'unverified') this._verification.unverified += 1;
    else if (risk === 'T0') this._verification.reads += 1; // чтение — не действие, даже если у него есть verify
    else if (result.verified === 'confirmed') this._verification.confirmed += 1;
    else this._verification.reads += 1;
    // Итог хода понижают только настоящие действия: наблюдение (снимок экрана, список окон,
    // чтение файла) и автоснимки (args.auto) остаются «не проверенными» в журнале, но не в итоге.
    if (callStatus === 'unverified' && !isReadOnlyStatusTool(call.name, call.args)) {
      this._unverifiedActions += 1;
      this._unverifiedActionKeys.set(key, { name: call.name, args: call.args });
      // Модель должна видеть то же, что окно: у действия без собственной проверки результата
      // verified и пометка «не проверено» кладутся в ответ role 'tool' (см. _pushToolResult).
      if (result.verified !== 'unknown') Object.defineProperty(result, 'unverifiedForModel', { value: true, enumerable: false });
    }
    // Серия действий без подтверждения (идея Browser Use): после двух подскажем не повторять вслепую.
    if (callStatus === 'confirmed' || result.verified === 'confirmed') this._unverifiedStreak = 0;
    else if (callStatus === 'unverified' || callStatus === 'failed') this._unverifiedStreak = (this._unverifiedStreak || 0) + 1;
    if (this._calls.length < 200) {
      this._calls.push({
        callId: call.id, step, tool: call.name, risk, status: callStatus,
        verified: result.verified || null, decision: resolution,
      });
    }
    if (!afterStop && risk && risk !== 'T0' && !repeat && !result.quiet) this._recordChatAction(call, step, target, callStatus, result);
    if (!afterStop && this.chatReplies && callStatus === 'succeeded' && typeof tool?.verify === 'function') {
      const artifact = artifactFrom(this.workspace, call.name, result);
      if (artifact) this._turn.artifacts.set(artifact.path, artifact);
    }
    // Доказательство от инструмента относится только к его собственному результату.
    if (this.plans && !afterStop && result.ok && result.verified === 'confirmed') {
      try {
        this.plans.observe(this._runId, {
          name: call.name,
          verified: result.verified,
          path: result.data?.path || result.data?.to,
          recipient: result.data?.recipient,
        });
      } catch (err) {
        console.warn(`наблюдение плана не записано: ${errText(err)}`);
      }
    }

    // Журнал владельца: итог вызова вместе с проверкой результата. callId связывает запись со стартом в turnLog,
    // runId и step — с ходом и событием окна. Сбой записи не должен оставить вызов без ответа в истории.
    const redactDerivedJournal = this._hasBrowserContext() && call.name !== 'browser_tab_read';
    try {
      this.journal.append({
        tool: call.name,
        args: redactDerivedJournal ? { redacted: true } : call.args,
        risk,
        mode: this.mode,
        decision: this._approvalOutcome || resolution,
        ok: result.ok,
        summary: redactDerivedJournal && !stopped ? '[скрыто: вызов из контекста вкладки браузера]' : result.summary,
        callId: call.id,
        ...(this._runId ? { runId: this._runId } : {}),
        step,
        status: callStatus,
        verified: result.verified || null,
        verifiedStatus,
        evidence: redactDerivedJournal ? null : (result.evidence || null),
        ...(afterStop ? { afterStop: true } : {}),
        ...(hung ? { hung: true } : {}),
      });
    } catch (err) {
      console.warn(`Не удалось записать в журнал: ${errText(err)}`);
    }
    if (this._turn) {
      this._turn.toolCalls += 1;
      if (isHandsAction(call.name)) this._planHands = true;
      this._turn.waitMs += waitMs;
      this.turnLog.write({
        kind: 'tool',
        turn: this._turn.id,
        round,
        callId: call.id,
        name: call.name,
        ms: execMs,
        waitMs,
        totalMs: Date.now() - started,
        decision: resolution,
        ok: result.ok,
        verified: result.verified || null,
        ...(repeat ? { repeat: true } : {}),
      });
    }
    // Итог позднего действия идёт в обход защиты от поздних событий: done уже отправлен, второго не будет.
    const sources = sourcesForWindow(result);
    if (!afterStop && this._turn) collectSearchSources(this._turn.searchSources, call.name, result);
    if (!afterStop && this._activity && call.name !== TOOLS_DISCOVER_NAME) {
      if (result.ok && (call.name === 'web_search' || call.name === 'web_research' || call.name === 'web_wiki')) {
        const rawItems = Array.isArray(result.data?.results)
          ? result.data.results
          : (Array.isArray(result.data?.sources) ? result.data.sources : (result.data?.url ? [result.data] : []));
        const mapped = rawItems.slice(0, 5).map((item) => {
          let host = '';
          try { host = item.host || new URL(item.url).hostname; } catch {}
          return {
            title: item.title || host,
            url: item.url,
            host,
            snippet: item.snippet || item.extract || '',
            publishedAt: item.publishedAt || item.published || null,
          };
        }).filter((it) => it.title);
        if (mapped.length) {
          this._activity.emit('search.results', {
            stepId: call.id,
            summary: `Найдено источников: ${mapped.length}. Изучаю материалы`,
            evidenceIds: mapped.map((it) => it.host).filter(Boolean),
            payload: { count: mapped.length, items: mapped },
          });
        }
      } else if (result.ok && call.name === 'web_fetch') {
        this._activity.emit('page.read', {
          stepId: call.id,
          summary: result.data?.title ? `Прочитано: ${String(result.data.title).slice(0, 90)}` : 'Материал изучен',
          payload: { title: result.data?.title },
        });
      } else if (result.ok && (call.name === 'document_write' || call.name === 'docx_fill' || call.name === 'pptx_create') && result.data?.path) {
        this._activity.emit('artifact.ready', {
          stepId: call.id,
          summary: `Документ готов: ${path.basename(String(result.data.path))}`,
          payload: { path: result.data.path, name: path.basename(String(result.data.path)), size: result.data.size || 0 },
        });
      } else {
        const desc = describeToolActivity(call.name, call.args, callStatus, result);
        this._activity.emit(desc.kind, {
          stepId: call.id,
          summary: desc.summary,
          payload: { status: callStatus, verified: result.verified || null, icon: desc.icon, ...(desc.detail ? { detail: desc.detail } : {}) },
        });
      }
    }
    (afterStop ? this._emitRaw : this._emit).call(this, {
      ...(afterStop ? { afterStop: true } : {}),
      ...(hung ? { hung: true } : {}),
      type: 'tool_result', id: call.id, name: call.name, ok: result.ok, summary: result.summary,
      ...(this._runId ? { runId: this._runId } : {}), step, status: callStatus,
      verifiedStatus, decision: resolution, ...(target ? { target } : {}), startedAt: stepStartedAt,
      label: stopped ? STEP_WORDS.failed : STEP_WORDS[callStatus],
      ...(result.verified ? { verified: result.verified, evidence: result.evidence || '' } : {}),
      ...(result.quiet ? { quiet: true } : {}),
      ...(sources ? { sources } : {}),
    });
    // repeat — служебная пометка для цикла, в историю не попадает.
    return repeat ? Object.defineProperty(result, 'repeat', { value: true, enumerable: false }) : result;
  }

  // Ждём действие; после остановки хода — не дольше stopGraceMs. HUNG значит «не ответило».
  _settleOrGiveUp(exec, signal) {
    return new Promise((resolve) => {
      let timer = null;
      const arm = () => {
        timer = setTimeout(() => resolve(HUNG), this.stopGraceMs);
        if (typeof timer.unref === 'function') timer.unref();
      };
      if (signal.aborted) arm();
      else signal.addEventListener('abort', arm, { once: true });
      exec.then((result) => {
        signal.removeEventListener('abort', arm);
        if (timer) clearTimeout(timer);
        resolve(result);
      });
    });
  }

  // Действие, которое сочли зависшим, всё же завершилось: журнал и окно получают настоящий итог.
  _reportLate({ call, risk, step, target, startedAt, runId, mode, decision }, real) {
    const ok = Boolean(real && real.ok);
    const summary = ok ? `завершилось после запроса остановки: ${real.summary}` : String((real && real.summary) || 'действие не выполнено');
    const status = !ok || real.verified === 'failed' ? 'failed'
      : real.verified === 'unknown' || (risk !== 'T0' && real.verified !== 'confirmed') ? 'unverified' : 'succeeded';
    const verifiedStatus = real && real.verified === 'confirmed' ? 'confirmed' : real && real.verified === 'failed' ? 'failed' : status === 'unverified' ? 'unverified' : null;
    const redactDerivedJournal = this._hasBrowserContext() && call.name !== 'browser_tab_read';
    try {
      this.journal.append({
        tool: call.name, args: redactDerivedJournal ? { redacted: true } : call.args, risk, mode, decision, ok,
        summary: redactDerivedJournal ? '[скрыто: вызов из контекста вкладки браузера]' : summary, callId: call.id,
        ...(runId ? { runId } : {}), step, status, verified: (real && real.verified) || null, verifiedStatus,
        evidence: redactDerivedJournal ? null : ((real && real.evidence) || null), afterStop: true, late: true,
      });
    } catch (err) {
      console.warn(`Не удалось записать в журнал: ${errText(err)}`);
    }
    const sources = sourcesForWindow(real);
    this._emitRaw({
      afterStop: true, late: true, type: 'tool_result', id: call.id, ok, summary,
      ...(runId ? { runId } : {}), step, status, verifiedStatus, decision, ...(target ? { target } : {}), startedAt,
      label: STEP_WORDS[status] || STEP_WORDS.failed,
      ...(real && real.verified ? { verified: real.verified, evidence: real.evidence || '' } : {}),
      ...(sources ? { sources } : {}),
    });
  }

  // true, если вызов можно выполнить сразу: инструмент есть, аргументы верные и политика разрешает без вопроса.
  _resolveTool(name) {
    if (name === TOOLS_DISCOVER_NAME && this._discoverTool && this._allowDynamicDiscovery) return this._discoverTool;
    return this.tools.get(name);
  }

  // Набор инструментов, разрешённых для текущего маршрута/меню хода.
  // null означает, что ограничение меню не задано (например, фоновый агент с уже отфильтрованным реестром).
  _allowedToolNames() {
    if (!this._route && !this.toolView) return null;
    const all = this.tools.list();
    let chosen;
    if (this._route) {
      chosen = selectToolsForRoute(all, {
        route: this._route,
        capabilityGroups: this._capabilityGroups || [],
        history: this.history,
        unlockedGroups: this._unlockedGroups,
        includeDiscover: this._allowDynamicDiscovery,
        discoverTool: this._discoverTool,
        forceAll: false,
      });
    } else {
      chosen = this.toolView(all, this.history) || [];
    }
    const set = new Set();
    for (const t of chosen) {
      if (t && t.name) set.add(t.name);
    }
    return set;
  }

  _makeApprovalSnapshot(tool, args) {
    const tainted = this._tainted === true || (typeof this._hasTaintHistory === 'function' && this._hasTaintHistory());
    const handsTainted = this._foreign === true || (typeof this._hasForeignHistory === 'function' && this._hasForeignHistory());
    const browserTainted = typeof this._hasBrowserContext === 'function' ? this._hasBrowserContext() : Boolean(this._browserTainted);
    return createApprovalSnapshot({
      mode: this.mode,
      policyEpoch: this._policyEpoch.current(),
      runId: this._runId,
      toolName: tool.name,
      args,
      tainted,
      handsTainted,
      browserTainted,
    });
  }

  _policyInput(tool, args) {
    return {
      mode: this.mode,
      name: tool.name,
      risk: tool.risk,
      args,
      workspace: this.workspace,
      sessionAllow: this.sessionAllow,
      hasPathParam: declaresPath(tool),
      source: tool.source,
      ownerAllowed: typeof tool.ownerAllowed === 'function' && tool.ownerAllowed(args) === true,
      ownerText: this._ownerText || '',
      installEvidence: this._installEvidence,
      navigationSource: (tool.name === 'url_open' || tool.name === 'browser_open') && this._navigationSource(args?.url),
      tainted: this._tainted === true || (typeof this._hasTaintHistory === 'function' && this._hasTaintHistory()),
      handsTainted: this._foreign === true || (typeof this._hasForeignHistory === 'function' && this._hasForeignHistory()),
      browserTainted: typeof this._hasBrowserContext === 'function' ? this._hasBrowserContext() : Boolean(this._browserTainted),
    };
  }

  _verdictFromInput(tool, input) {
    // Позволяет подклассам (например, ScreenAgent) сохранять свои переопределения _verdict.
    if (this._verdict !== Agent.prototype._verdict) {
      return this._verdict(tool, input && input.args);
    }
    let verdict;
    try {
      verdict = this.decide(input);
    } catch {
      verdict = 'deny';
    }
    return verdict === 'allow' || verdict === 'ask' ? verdict : 'deny';
  }

  _canRunWithoutAsk(call) {
    if (call.argsError) return false;
    const tool = this._resolveTool(call.name);
    if (!tool) return false;
    const allowed = this._allowedToolNames();
    if (allowed instanceof Set && !allowed.has(tool.name)) return false;
    return this._verdict(tool, call.args) === 'allow';
  }

  // Была ли в журнале незакрытая неизвестность после последнего чтения состояния (C-2).
  _handsUnclosed(call) {
    if (!EXTERNAL_HANDS.has(call.name) || !this.journal || typeof this.journal.filePath !== 'string') return false;
    try {
      const { unclosedExternalActions } = require('../journal/journal');
      return unclosedExternalActions(this.journal.filePath, { tools: [...EXTERNAL_HANDS], excludeRunId: this._runId }).length > 0;
    } catch {
      return false; // журнал не прочитан — не блокируем навсегда, но и не врём о проверке
    }
  }

  _verdict(tool, args) {
    let verdict;
    try {
      verdict = this.decide(Agent.prototype._policyInput.call(this, tool, args));
    } catch {
      verdict = 'deny'; // сбой политики = отказ по умолчанию
    }
    // Открыть доступ можно только явным 'allow' или 'ask'.
    return verdict === 'allow' || verdict === 'ask' ? verdict : 'deny';
  }

  _navigationSource(raw) {
    try {
      return this._turn?.searchSources.has(new URL(raw).href) === true;
    } catch {
      return false;
    }
  }

  // Считаем чтение недоверенным даже при повреждённом или обрезанном результате.
  _hasBrowserContext() {
    return Array.isArray(this.history) && this.history.some((m) => m && Array.isArray(m.tool_calls)
      && m.tool_calls.some((c) => c && c.function && c.function.name === 'browser_tab_read'));
  }

  _hasHistorySource(predicate) {
    if (!Array.isArray(this.history) || !this.history.length) return false;
    const failedIds = new Set();
    for (const m of this.history) {
      if (!m || m.role !== 'tool' || !m.tool_call_id || typeof m.content !== 'string') continue;
      try {
        const parsed = JSON.parse(m.content);
        if (parsed && parsed.ok === false) failedIds.add(m.tool_call_id);
      } catch {
        // Повреждённый/не-JSON результат не исключаем: считаем его потенциально недоверенным.
      }
    }
    for (const m of this.history) {
      if (!m || !Array.isArray(m.tool_calls)) continue;
      for (const c of m.tool_calls) {
        const toolName = c && c.function && c.function.name;
        if (!toolName) continue;
        if (c.id && this._pendingCallIds instanceof Set && this._pendingCallIds.has(c.id)) continue;
        if (c.id && failedIds.has(c.id)) continue;
        const spec = this.tools && typeof this.tools.get === 'function' ? this.tools.get(toolName) : null;
        if (predicate(toolName, spec && spec.source)) return true;
      }
    }
    return false;
  }

  _hasTaintHistory() {
    const { isTaintSource } = require('../policy/taint');
    return this._hasHistorySource(isTaintSource);
  }

  _hasForeignHistory() {
    const { isForeignTextSource } = require('../policy/taint');
    return this._hasHistorySource(isForeignTextSource);
  }

  // Причина ограничения от политики: «отклонено» без причины владельцу ничего не говорит.
  _policyNote(call) {
    const policy = this.policy;
    if (!policy || typeof policy.describe !== 'function') return null;
    try {
      return policy.describe({ name: call.name, args: call.args }) || null;
    } catch {
      return null;
    }
  }

  // Текст отказа: отказ владельца и запрет политики — разные вещи.
  _denyText(call, resolution) {
    if (resolution === 'reject') return 'отклонено';
    const note = this._policyNote(call);
    return note ? `отклонено: ${note}` : 'отклонено';
  }

  // Предпросмотр изменения для окна подтверждения: инструмент сам знает, что показать.
  // Сбой предпросмотра не мешает подтверждению: диалог работает как раньше, просто без патча.
  _preview(tool, args) {
    if (!tool || typeof tool.preview !== 'function') return null;
    try {
      const preview = tool.preview(args);
      if (!preview || typeof preview.diff !== 'string' || !preview.diff) return null;
      return preview;
    } catch {
      return null;
    }
  }

  async _askApproval(tool, call, signal, info = {}) {
    if (!this.approvals) return 'reject';
    // ID модели не является ключом разрешения: модель может повторить его в другом вызове.
    // Отдельный одноразовый ключ связывает ответ только с этим агентом, ходом и действием.
    const callId = call.id;
    const approvalId = randomUUID();
    const note = this._policyNote(call);
    // Причина без «undefined»: пустые части отбрасываются, а не склеиваются в текст с дырами.
    const safeWords = (value) => (typeof value === 'string' && value.trim() && !/\bundefined\b/i.test(value) ? value.trim() : '');
    let explain = '';
    try {
      explain = tool.explain ? safeWords(tool.explain(call.args)) : '';
    } catch {
      explain = ''; // пояснение инструмента упало: причина всё равно должна быть понятной
    }
    const fallback = { full: 'Нужно ваше решение для этого действия', ask: 'Выбран режим «Спрашивать»', auto: 'Действию нужно подтверждение в режиме «Авто»' };
    const reasonParts = [safeWords(note) || fallback[this.mode], safeWords(call.approvalDetail) || explain].filter(Boolean);
    // Предпросмотр изменения (если инструмент умеет): окно покажет, что именно изменится, до кнопок.
    const preview = this._preview(tool, call.args);
    const payload = {
      id: approvalId,
      approvalId,
      agentId: this._agentId,
      mode: this.mode,
      policyEpoch: this._policyEpoch.current(),
      callId,
      ...(this._runId ? { runId: this._runId } : {}),
      name: tool.name,
      args: structuredClone(call.args),
      risk: tool.risk,
      reason: reasonParts.join('. ') || 'Действие требует вашего разрешения',
      // Для отправки, публикации и удаления «до перезапуска» не предлагаем: каждое действие — отдельное согласие.
      allowSession: !isOneShot(tool.name, call.args) && !(tool.name === 'remember' && this._hasBrowserContext()),
      ...(preview ? { preview } : {}),
    };
    this._status('waiting_approval', {
      status: 'awaiting_approval', step: info.step, label: STEP_WORDS.awaiting_approval,
      ...(info.target ? { target: info.target } : {}), startedAt: info.startedAt,
    });
    if (this._activity) {
      const desc = describeToolActivity(tool.name, call.args, 'approval');
      this._activity.emit('approval.required', {
        stepId: call.id,
        summary: desc.summary,
        payload: { icon: desc.icon, ...(desc.detail ? { detail: desc.detail } : {}) },
      });
    }
    // Сначала регистрируем запрос, потом сообщаем UI: быстрый ответ не потеряется.
    const waiting = this.approvals.request(payload);
    // Стоп — не отказ владельца: закрываем запрос с причиной, чтобы отчёт и журнал не врали (D-2).
    const onAbort = () => this.approvals.cancel(approvalId, 'остановлено');
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    this._emit({
      type: 'approval_request', ...payload,
      ...(this._runId ? { runId: this._runId } : {}), step: info.step, status: 'awaiting_approval',
      label: STEP_WORDS.awaiting_approval, ...(info.target ? { target: info.target } : {}), startedAt: info.startedAt,
    });
    try {
      const decision = await waiting;
      const why = this.approvals && typeof this.approvals.closedReason === 'function'
        ? String(this.approvals.closedReason(approvalId) || '') : '';
      this._approvalOutcome = decision === 'reject' && why
        ? (/время/i.test(why) ? 'timeout' : 'stop')
        : decision;
      return decision;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async _execute(tool, args, signal, info = {}) {
    try {
      // Единый контекст прогона: режим, заражение, фон, ход и шаг. Инструмент не может его изменить.
      const ctx = makeToolContext({
        workspace: this.workspace,
        signal,
        mode: this.mode,
        tainted: this._tainted === true,
        handsTainted: this._foreign === true,
        background: this.background,
        runId: this._runId,
        ownerText: this._ownerText,
        approvalToken: info.approvalToken,
        step: info && Number.isInteger(info.step) ? info.step : null,
        reportProgress: tool.name === 'web_research' ? (completed, total) => {
          if (!signal.aborted && info.callId) {
            this._emit({
              type: 'tool_progress', id: info.callId, runId: this._runId, completed, total,
            });
            this._activity?.emit('page.read', {
              stepId: info.callId,
              summary: `Изучаю найденные материалы (${completed} из ${total})`,
              payload: { completed, total },
            });
          }
        } : undefined,
      });
      const r = await tool.run(args, ctx);
      const out = {
        ok: Boolean(r && r.ok),
        summary: String(r && r.summary != null ? r.summary : ''),
        data: r ? r.data : undefined,
        image: r && r.image ? String(r.image) : undefined,
        // Подпись для модели: снимок экрана и картинка из файла — разные вещи, пусть видит, что именно.
        imageLabel: r && r.image ? (tool.name === 'screen_look' ? 'Снимок экрана' : 'Картинка') : undefined,
        ...(r && r.verified ? { verified: r.verified, evidence: r.evidence || '' } : {}),
        // quiet — вызов был служебным (например, варианты без открытия): в чате карточку действия не показываем.
        ...(r && r.quiet ? { quiet: true } : {}),
      };
      // Перед проверкой результата окно честно показывает, что идёт проверка, а не выполнение.
      // Если действие уже не удалось, проверять нечего и «проверяю» не показываем.
      if (out.ok && typeof tool.verify === 'function' && !signal.aborted && !this._runClosed) {
        this._status('acting', {
          status: 'verifying', step: info.step, label: STEP_WORDS.verifying,
          ...(info.target ? { target: info.target } : {}), startedAt: info.startedAt,
        });
        if (this._activity) {
          this._activity.emit('tool.verifying', {
            stepId: info.callId,
            summary: 'Проверяю результат…',
            payload: { icon: 'check' },
          });
        }
      }
      return await checkEffect(tool, args, out, ctx);
    } catch (err) {
      // thrown — служебная пометка для _runCall, в историю и журнал не попадает.
      return Object.defineProperty({ ok: false, summary: `ошибка: ${errText(err)}` }, 'thrown', { value: true });
    }
  }

  // Состояние прочитано: пометки «исход неизвестен» снимаются, кроме отправки и удаления — их повторяют только по подтверждению.
  // Счёт повторов сбрасываем к одному выполнению, иначе отказ до чтения съел бы разрешённый повтор.
  _stateRead(name, args) {
    if (name === 'screen_look' || name === 'desktop_observe') this.lookFirst = false;
    for (const [key, call] of this._unknownCalls) {
      if (isOneShot(call.name) || !relevantObservation(name, args, call.name, call.args, this.workspace)) continue;
      this._unknownCalls.delete(key);
      this._turnCalls.set(key, 1);
    }
    // Подтверждающее чтение снимает и «не проверено» у действия, которое оно наблюдает:
    // иначе итог хода вечно «Не подтверждено», хотя состояние уже прочитано.
    for (const [key, call] of this._unverifiedActionKeys) {
      if (isOneShot(call.name) || !relevantObservation(name, args, call.name, call.args, this.workspace)) continue;
      this._unverifiedActionKeys.delete(key);
      this._unverifiedActions = Math.max(0, (this._unverifiedActions || 0) - 1);
      this._turnCalls.set(key, 1);
    }
  }

  _pushToolResult(id, result) {
    const { image, imageLabel, ...rest } = result;
    // Действие без проверки: модель получает verified:'unknown' и пометку в summary, чтобы
    // правило промпта «скажи, что не проверил» опиралось на факт, а не на догадку.
    if (result.unverifiedForModel === true && !rest.verified) {
      rest.verified = 'unknown';
      const summary = String(rest.summary || '').trim();
      rest.summary = summary ? `${summary} (не проверено: эффект не подтверждён)` : 'не проверено: эффект не подтверждён';
    }
    const entry = { role: 'tool', tool_call_id: id, content: safeJson(rest) };
    if (this._tainted === true || this._foreign === true || this._hasBrowserContext()) {
      entry.provenance = { untrusted: true };
    }
    this.history.push(entry);
    if (image) this._pendingImages.push({ id, image, summary: rest.summary, label: imageLabel || 'Картинка' });
  }

  // Картинки кладём после всех ответов инструментов шага: ответы role 'tool' должны идти подряд.
  _flushImages() {
    for (const p of this._pendingImages) {
      this.history.push({ role: 'user', content: `${p.label} (результат ${p.id}): ${p.summary}`, image: p.image, fromTool: true });
    }
    this._pendingImages = [];
  }

  // Повтор той же просьбы после неудачи: подсказка не жать ту же кнопку вслепую.
  _repeatFailureHint() {
    return repeatFailureHint(this.history);
  }

  // Подсказка после серии неподтверждённых действий: не считать сделанным и не повторять то же.
  _steerHint() {
    const n = this._unverifiedStreak || 0;
    if (n < 2) return '';
    return `Подряд не подтверждено шагов: ${n}. Не повторяй то же вслепую: сначала прочитай состояние (screen_look, desktop_observe, browser_read или чтение файла), затем смени способ или скажи, что именно не получилось.`;
  }

  // План текущего хода: счёт для журнала и окна. null — плана не было.
  _planSummary() {
    if (!this.plans) return null;
    const plan = this.plans.get(this._runId);
    if (!plan) return null;
    const s = this.plans.summary(plan);
    return { total: s.total, done: s.done, unfinished: s.unfinished };
  }

  _planNoteText() {
    if (!this.plans) return '';
    const plan = this.plans.get(this._runId);
    return plan ? planNote(this.plans.summary(plan)) : '';
  }

  // Код сам называет незакрытое: ответ модели не единственный источник правды об итоге.
  _withPlanNote(text) {
    const note = this._planNoteText();
    return note ? `${text}\n\n${note}` : text;
  }

  // Ход после «продолжай»: код сам называет сделанное, файлы и следующий шаг — не на слово модели.
  // Дописываем только то, чего в ответе нет: обычный ответ модели не переписываем.
  _closeResumeNote() {
    if (!this._planResume) return;
    this._planResume = null;
    if (!this.plans) return;
    const plan = this.plans.get(this._runId);
    if (!plan) return;
    const last = this.history[this.history.length - 1];
    if (!last || last.role !== 'assistant' || typeof last.content !== 'string' || !last.content.trim()) return;
    const note = planResumeAnswer(plan, last.content);
    if (!note) return;
    last.content = `${last.content}\n\n${note}`.trim();
    this._turn.answerChars = (this._turn.answerChars || 0) + note.length + 2;
    this._emit({ type: 'text', delta: `\n\n${note}`, ...(this._runId ? { runId: this._runId } : {}) });
  }

  // Ответ модели уже в истории: дописываем к нему незакрытое и меняем итог на «не уверен».
  _closePlanNote() {
    const note = this._planNoteText();
    if (!note) return;
    const last = this.history[this.history.length - 1];
    if (last && last.role === 'assistant' && typeof last.content === 'string') {
      last.content = this._withPlanNote(last.content).trim();
    }
    this._turn.answerChars = (this._turn.answerChars || 0) + note.length + 2;
    if (this._turn.outcome === 'answer') this._turn.outcome = 'unsure';
    this._emit({ type: 'text', delta: `\n\n${note}`, ...(this._runId ? { runId: this._runId } : {}) });
  }

  _messages() {
    // systemPrompt может быть строкой или функцией: передаём сведения о маршруте для компактного промпта в CHAT/SEARCH.
    const promptInfo = {
      route: this._route || null,
      compactPrompt: Boolean(this._compactPrompt),
      unlockedGroups: this._unlockedGroups || new Set(),
    };
    const text = typeof this.systemPrompt === 'function' ? this.systemPrompt(promptInfo) : this.systemPrompt;
    const head = text ? [{ role: 'system', content: text }] : [];
    const recent = this._recentHistory();
    // Всё, что до последнего сообщения пользователя, — прошлые ходы: их отправляем сжатыми.
    let lastUser = recent.length - 1;
    while (lastUser >= 0 && (recent[lastUser].role !== 'user' || recent[lastUser].fromTool)) lastUser -= 1;
    const imageNote = this._turn?.illustration?.explicit ? 'Приложение само подбирает изображение параллельно. Дай пояснение по теме. Не обещай, что изображение найдено, и не запускай отдельный поиск картинок.' : '';
    const stamp = [this.clock ? this.clock() : '', this._turnContext, this._steerHint(), this._repeatFailureHint(), imageNote].filter(Boolean).join('\n');
    return head.concat(recent.map((m, i) => {
      const msg = stamp && i === lastUser ? stampMessage(m, stamp) : m;
      return wireMessage(msg, i >= lastUser);
    }));
  }

  // Хвост истории (не длиннее maxContext) начинается с сообщения пользователя,
  // чтобы ответы инструментов не остались без вызова.
  _recentHistory() {
    const h = this.history;
    const max = this.maxContext;
    if (!(max > 0) || h.length <= max) return h;
    let start = h.length - max;
    while (start < h.length && h[start].role !== 'user') start += 1;
    if (start < h.length) return h.slice(start);
    // Текущий ход сам длиннее окна: вопрос пользователя плюс хвост, начинающийся с ответа ассистента.
    let lastUser = h.length - 1;
    while (lastUser >= 0 && h[lastUser].role !== 'user') lastUser -= 1;
    let from = h.length - (max - 1);
    while (from < h.length && h[from].role !== 'assistant') from += 1;
    const tail = h.slice(from);
    return lastUser >= 0 ? [h[lastUser], ...tail] : tail;
  }

  _toolSpecs() {
    // Динамический выбор по маршруту Intelligence Router; если маршрут не передан — прежний toolView.
    const all = this.tools.list();
    let chosen;
    if (this._route) {
      chosen = selectToolsForRoute(all, {
        route: this._route,
        capabilityGroups: this._capabilityGroups || [],
        history: this.history,
        unlockedGroups: this._unlockedGroups,
        includeDiscover: this._allowDynamicDiscovery,
        discoverTool: this._discoverTool,
        forceAll: false,
      });
    } else {
      chosen = this.toolView ? this.toolView(all, this.history) : all;
    }
    const specs = chosen.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.parameters || { type: 'object', properties: {} },
      },
    }));
    if (this.chatReplies && (this._route !== 'CHAT' || specs.length > 0)) specs.push(CLARIFY_SPEC);
    return specs;
  }

  _logTurn() {
    const t = this._turn;
    if (!t) return;
    this.turnLog.write({
      kind: 'turn',
      turn: t.id,
      route: this._route || null,
      ...(this._routeMeta?.classifier ? { classifier: this._routeMeta.classifier } : {}),
      ms: Date.now() - t.started,
      outcome: t.outcome || 'unknown',
      modelCalls: t.modelCalls,
      modelMs: t.modelMs,
      toolCalls: t.toolCalls,
      toolWallMs: t.toolWallMs,
      waitMs: t.waitMs,
      promptTokens: t.promptTokens,
      completionTokens: t.completionTokens,
      reasoningTokens: t.reasoningTokens,
      reasoningChars: t.reasoningChars,
      userChars: t.userChars,
      answerChars: t.answerChars,
      firstTextMs: t.firstTextMs ?? null,
      historyMessages: this.history.length,
      mode: this.mode,
      plan: this._planSummary(),
    });
  }

  // Итог запуска. Успех — только когда модель ответила, провалов нет и действий без подтверждения нет.
  // Отказ или провал шага делает итог failed, остановка — cancelled. Ответ модели сам по себе не
  // доказательство. Чтения и автоснимки итог не понижают (см. READ_ONLY_STATUS_ACTIONS в chat-reply).
  _runStatus() {
    const outcome = (this._turn && this._turn.outcome) || 'unknown';
    if ((this._controller && this._controller.signal.aborted) || outcome === 'stopped') return 'cancelled';
    // Ответ дал, но сам признал/код увидел незакрытое — это «не проверено», а не успех.
    if (outcome === 'unsure') return 'unverified';
    if (outcome !== 'answer') return 'failed';
    const v = this._verification || {};
    const recovered = this._turn?.searchSources?.size ? this._webLookupFailures : 0;
    if ((v.failed || 0) > recovered) return 'failed';
    // Действие без подтверждения — «не проверено». Чтения (screen_look, desktop_observe, read_*)
    // и автоснимки (args.auto) сюда не входят: их «не проверено» — это отсутствие проверки у
    // наблюдения, а не действие. Иначе подтверждённый клик вместе с обязательным снимком экрана
    // показывался как «Не подтверждено», хотя журнал и проверка говорят «подтверждено».
    if ((this._unverifiedActions || 0) > 0) return 'unverified';
    return 'succeeded';
  }

  // Сколько действий подтверждено, не проверено и провалено: безопасная сводка для окна и отчёта.
  _verificationSummary() {
    const v = this._verification || {};
    const confirmed = v.confirmed || 0;
    const unverified = v.unverified || 0;
    const failed = v.failed || 0;
    return { confirmed, unverified, failed, reads: v.reads || 0, total: confirmed + unverified + failed };
  }

  _recordChatAction(call, step, target, status, result) {
    if (!this._turn?.actions) return;
    const key = `${call.name}:${stableKey(call.args || {})}`;
    const previous = this._turn.actions.get(key);
    if (previous?.status === 'done' && status !== 'succeeded') return;
    const action = actionReport({ name: call.name, step, target, status, result, hideDetails: this._hasBrowserContext() });
    this._turn.actions.set(key, action);
  }

  // Конец запуска: ровно один done и один idle. Повторный stop/cancel их не дублирует, и после
  // итога события этого запуска окну не идут — отменённый ход не воскресает поздним ответом.
  _endTurn({ idle = true } = {}) {
    if (this._runClosed) return;
    this._runClosed = true;
    const last = this.history.at(-1);
    let status = this._runStatus();
    // Отказ и «Нет данных» — не выполненное дело, а ответ: отдельный нейтральный итог,
    // чтобы рядом с «Нельзя…» не горело зелёное «Готово».
    if (status === 'succeeded') {
      const v = this._verification || {};
      const effectful = (v.confirmed || 0) + (v.unverified || 0) + (v.failed || 0);
      const content = last?.role === 'assistant' && typeof last.content === 'string' ? last.content.trim() : '';
      if (!effectful && content && /^(нет данных|нельзя|не могу|оплату не|не оформля|отказ)/i.test(content)) status = 'answered';
    }
    const plan = this._planSummary();
    const searchSources = status !== 'cancelled' && last?.role === 'assistant' &&
      !last.tool_calls?.length && typeof last.content === 'string' && last.content.trim() && this._turn?.searchSources.size
      ? [...this._turn.searchSources.values()] : null;
    if (searchSources) last.searchSources = searchSources;
    const metadata = {};
    let replyText;
    const illustration = this._turn?.illustration;
    const cards = illustration?.finish(last?.content);
    if (['succeeded', 'answered'].includes(status) && last?.role === 'assistant' && !last.tool_calls?.length && !last.clarification) {
      if (cards?.length) last.illustrations = metadata.illustrations = cards;
      else if (illustration?.explicit) {
        const note = 'Подходящее изображение с проверяемым источником не нашлось.';
        last.content = replyText = [last.content, note].filter(Boolean).join('\n\n');
      }
      if (typeof last.content === 'string' && last.content.trim()) {
        const adaptive = buildAdaptiveBlocks({ text: last.content, illustrations: cards || [] });
        if (adaptive.text !== last.content) {
          last.content = replyText = adaptive.text;
        }
        if (adaptive.blocks.length) {
          last.blocks = metadata.blocks = adaptive.blocks;
        }
      }
    }
    if (this.chatReplies && status !== 'cancelled') {
      const turn = this._turn;
      if (turn.artifacts.size) metadata.artifacts = [...turn.artifacts.values()];
      const actions = [...turn.actions.values()];
      const partial = partialReport(actions);
      if (partial) metadata.partial = partial;
      if (last?.clarification) {
        metadata.clarification = last.clarification;
        replyText = last.content;
      } else if (last?.role === 'assistant' && !last.tool_calls?.length && typeof last.content === 'string') {
        const receipt = verifiedReceipt(last.content, actions);
        if (receipt) {
          last.content = replyText = receipt;
        } else {
          // Не надеемся на модель: убираем из текста служебные id инструментов и «Шаг N».
          const cleaned = stripButtonLocationTail(stripServiceTokens(last.content, this._toolNames()), this._ownerText);
          if (cleaned && cleaned !== last.content) {
            last.content = cleaned;
            replyText = cleaned;
          }
        }
      }
      if (Object.keys(metadata).length) {
        if (last?.role === 'assistant' && !last.tool_calls?.length) Object.assign(last, metadata);
        else this.history.push({ role: 'assistant', content: '', ...metadata });
      }
    }
    if (this._activity && !this._activity.closed) {
      const terminalKind = status === 'cancelled' ? 'task.cancelled' : (status === 'failed' ? 'task.failed' : 'task.completed');
      this._activity.emit(terminalKind, {
        summary: status === 'cancelled' ? 'Остановлено' : (status === 'failed' ? 'Завершено с ошибкой' : 'Готово'),
        payload: { status, route: this._route || undefined },
      });
    }
    const activitySteps = this._activity ? this._activity.getHistory() : [];
    const workElapsedMs = this._turn ? Math.max(0, Date.now() - this._turn.started) : undefined;
    this._emitRaw({
      type: 'done',
      ...(this._runId ? { runId: this._runId } : {}),
      outcome: (this._turn && this._turn.outcome) || 'unknown',
      status: PROGRESS_STATUSES.has(status) ? status : 'failed',
      // Явный признак отмены: окно не должно показывать «Ответ готов» после стопа.
      ...(status === 'cancelled' ? { cancelled: true } : {}),
      ...(this._startedAt ? { startedAt: this._startedAt } : {}),
      ...(searchSources ? { searchSources } : {}),
      ...metadata,
      ...(activitySteps.length ? { activitySteps } : {}),
      ...(Number.isFinite(workElapsedMs) ? { workElapsedMs } : {}),
      ...(typeof replyText === 'string' ? { replyText } : {}),
      verification: this._verificationSummary(),
      ...(plan ? { plan } : {}),
      ...(this._turn ? { steps: this._turn.toolCalls } : {}),
      history: this._calls.slice(),
    });
    if (idle) this._emitRaw({ type: 'status', state: 'idle', ...(this._runId ? { runId: this._runId } : {}) });
  }

  _status(state, extra = {}) {
    this._emit({ type: 'status', state, ...(this._runId ? { runId: this._runId } : {}), ...extra });
  }

  // Обычное событие запуска. После итога события не отправляются: поздний ответ модели или инструмента
  // не должен выглядеть новым шагом уже отменённого или завершённого хода.
  _emit(event) {
    if (this._runClosed) return;
    this._emitFn(this._chatId && event && !event.chatId ? { ...event, chatId: this._chatId } : event);
  }

  // Служебное событие конца запуска (done/idle) — в обход защиты от поздних событий.
  _emitRaw(event) {
    this._emitFn(this._chatId && event && !event.chatId ? { ...event, chatId: this._chatId } : event);
  }
}

const TRIM_STRING_KEYS = new Set(['path', 'from', 'to', 'url', 'file', 'window', 'app']);

// Мягкое приведение типов аргументов по JSON-схеме инструмента (по образцу Leon AI tool-executor):
// число в строке ("15" → 15), логический флаг ("true"/"false" → boolean), одноэлементный массив
// в скалярную строку и обрезка краевых пробелов у путей/адресов (текстовое содержимое не трогается).
function coerceToolArgs(tool, rawArgs) {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return rawArgs;
  const props = tool && tool.parameters && tool.parameters.properties;
  if (!props || typeof props !== 'object') return rawArgs;
  let changed = false;
  const out = { ...rawArgs };
  for (const [key, spec] of Object.entries(props)) {
    if (!Object.prototype.hasOwnProperty.call(out, key) || !spec || typeof spec !== 'object') continue;
    let val = out[key];
    const type = spec.type;
    if (type === 'string') {
      if (Array.isArray(val) && val.length === 1 && typeof val[0] === 'string') {
        val = val[0];
        changed = true;
      }
      if (typeof val === 'string' && TRIM_STRING_KEYS.has(key)) {
        const trimmed = val.trim();
        if (trimmed !== '' && trimmed !== val) {
          val = trimmed;
          changed = true;
        }
      }
      out[key] = val;
    } else if (type === 'integer' && typeof val === 'string' && /^-?\d+$/.test(val.trim())) {
      const n = Number(val.trim());
      if (Number.isSafeInteger(n)) {
        out[key] = n;
        changed = true;
      }
    } else if (type === 'number' && typeof val === 'string' && val.trim() !== '') {
      const n = Number(val.trim());
      if (Number.isFinite(n)) {
        out[key] = n;
        changed = true;
      }
    } else if (type === 'boolean' && typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (lower === 'true' || lower === 'false') {
        out[key] = lower === 'true';
        changed = true;
      }
    }
  }
  return changed ? out : rawArgs;
}

module.exports = { Agent, MAX_TOOL_STEPS, MAX_REPEATS, repairToolHistory, repeatFailureHint, PROGRESS_STATUSES, safeTarget, sourcesForWindow, coerceToolArgs };
