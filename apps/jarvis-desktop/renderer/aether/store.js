/* Хранилище состояния Nox Aether.
 * Объединяет реальные события ядра, маршрутизацию (5 разделов), историю чатов,
 * черновики при переключении чатов, спокойный прогресс (<=1 строка + «Подробности»)
 * и строгие инварианты безопасности подтверждений (токен показа + пауза 700 мс + затвор). */
(function (root) {
  'use strict';

  const time = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./time')
    : (root.NoxAetherTime || {});

  const ROUTES = ['chat', 'commands', 'mcp', 'personal', 'settings'];
  const MODE_NAMES = {
    full: 'Полный доступ',
    ask: 'Спрашивать',
    auto: 'Авто-умный',
  };
  const TIER_NAMES = {
    fast: 'Быстрая',
    smart: 'Умная',
  };
  const THINKING_NAMES = {
    low: 'Кратко',
    medium: 'Обычно',
    high: 'Глубоко',
  };
  const ROUTE_LABELS = {
    FAST: 'Быстро',
    CHAT: 'Диалог',
    SEARCH: 'Поиск',
    AGENT: 'Агент',
    ARTIFACT: 'Файл',
  };
  const APPROVAL_ARM_MS = 700;
  const HISTORY_KEY = 'aether.historyOpen';
  const HISTORY_NARROW_PX = 980;
  const TIMES_KEY = 'aether.messageTimes';
  const TIMES_CHATS = 20;
  const TIMES_TURNS = 100;

  // Извлекает прикреплённые файлы из сохранённой реплики (как parseUserHistory в app.js).
  function parseUserHistory(text) {
    const s = String(text || '');
    if (!/^Файл «/.test(s)) return { text: s, names: [] };
    const names = [];
    const re = /(?:^|\n\n)Файл «([^»\n]+)»/g;
    let m;
    while ((m = re.exec(s)) && names.length < 5) names.push(m[1]);
    const cut = s.lastIndexOf('\n\n');
    return { text: cut >= 0 ? s.slice(cut + 2) : '', names };
  }

  // Строгая формула пустого чата: никаких фейковых сообщений или перехода поверх существующей переписки.
  function isEmptyChatState({ feedItems, activeTurn, historyLoading }) {
    if (historyLoading) return false;
    if (activeTurn) return false;
    return !Array.isArray(feedItems) || feedItems.length === 0;
  }

  const SEARCH_TOOLS = new Set([
    'web_search', 'web_wiki', 'web_fetch', 'web_research', 'workspace_search', 'fs_glob', 'fs_grep',
  ]);
  function sitesRu(n) {
    const a = Math.abs(Number(n) || 0) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return 'сайтах';
    return b === 1 ? 'сайте' : 'сайтах';
  }

  // Компактная живая строка для работы ассистента: не больше 1 строки, без спама «Выполняю/Проверяю/Готово».
  function formatLiveWorkSummary({ trackerState, note, currentAction, pendingApprovalCount, sourceCount = 0, hasActions = false }) {
    const cleanOneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    if (pendingApprovalCount > 0 || trackerState === 'waiting_approval') {
      return 'Жду вашего подтверждения';
    }
    if (trackerState === 'verifying') return 'Проверяю результат…';
    if (currentAction && currentAction.status === 'running') {
      const progress = currentAction.progress;
      if (currentAction.tool === 'web_research' && progress) {
        return progress.completed === 0 ? 'Читаю найденные источники…' : `Проверяю источники (${progress.completed} из ${progress.total})…`;
      }
      const target = cleanOneLine(currentAction.target);
      if (currentAction.tool === 'app_open' && target) {
        const name = target.split(/[\\/]/).filter(Boolean).at(-1) || target;
        const display = /^(?:cmd|wt|windowsterminal)(?:\.exe)?$/i.test(name) ? 'терминал'
          : /^code\.exe$/i.test(name) ? 'VS Code' : name;
        return `Открываю ${display}…`;
      }
      if (sourceCount > 0 && SEARCH_TOOLS.has(currentAction.tool)) {
        return `Поиск на ${sourceCount} ${sitesRu(sourceCount)}…`;
      }
      const title = cleanOneLine(currentAction.title || 'Работаю');
      const brief = cleanOneLine(currentAction.brief);
      return brief ? `${title}: ${brief}` : `${title}…`;
    }
    const cleanNote = cleanOneLine(note);
    if (sourceCount > 0 && trackerState === 'searching') return `Поиск на ${sourceCount} ${sitesRu(sourceCount)}…`;
    if (trackerState === 'searching') return cleanNote || 'Ищу в интернете…';
    if (trackerState === 'acting' || trackerState === 'working') return cleanNote || 'Работаю…';
    if (trackerState === 'thinking') return cleanNote || (hasActions ? 'Работаю…' : 'Думаю…');
    if (trackerState === 'speaking') return hasActions ? 'Работаю…' : 'Формулирую ответ…';
    return '';
  }

  const CMD_DENY_TOOLS = new Set([
    'mail_send', 'telegram_send_desktop', 'pc_shutdown', 'shell_run', 'terminal_exec', 'terminal_start', 'terminal_write', 'terminal_stop',
    'os_kill', 'app_close', 'ui_close_window',
    'app_install', 'windows_close_all', 'window_close_active',
    'forget', 'deal_clear', 'cancel_reminder',
  ]);
  const CMD_FORBIDDEN_PREFIXES = ['mission_', 'command_', 'study_'];
  const CMD_READ_ONLY_TOOLS = new Set([
    'ui_windows', 'ui_elements', 'desktop_observe', 'windows_list',
    'screen_look', 'screen_region_look', 'image_look', 'image_read_text',
    'clipboard_get', 'workspace_read', 'workspace_list', 'workspace_search',
    'document_read', 'document_batch', 'project_brief', 'project_diagnostics',
    'project_commands', 'code_read', 'web_search', 'web_wiki', 'web_fetch',
    'web_research', 'web_check_claims', 'browser_read', 'browser_tab_read',
    'browser_tabs', 'browser_snapshot', 'recall', 'memory_about',
    'disk_free_space', 'disk_cleanup_suggest', 'weather_now', 'currency_rate',
    'calendar_upcoming', 'calendar_briefing', 'calendar_prep', 'mail_unread',
    'apps_find', 'apps_scan', 'apps_usage', 'app_search', 'deals_hanging',
    'list_reminders', 'library_list', 'skills_list', 'skill_read',
    'goal_list', 'long_task_list', 'task_list', 'command_list',
    'terminal_read', 'os_sysinfo', 'os_processes', 'fs_glob', 'fs_grep', 'fs_read_lines',
    'messenger_contacts', 'web_images', 'tools_discover',
  ]);
  const CMD_SECRET_KEY = /^(?:password|passwd|pwd|secret|token|api_?key|apikey|access_?token|refresh_?token|access_?key|private_?key|client_?secret|authorization|auth|cookie|cookies|otp|totp|one_?time_?code|credentials?)$/i;
  const CMD_SECRET_LABEL = /(парол[^\s]*|password|passwd|api[\s_-]?key|токен[^\s]*|token|секрет[^\s]*|secret)\s*(?:[:=—–-]|это|is)\s*\S{4,}/i;
  const CMD_SECRET_PREFIX = /\b(?:sk|pk|ghp|xox[abp])[-_][\w-]{12,}\b/i;
  const CMD_SECRET_LIKE = /\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{20,}\b/i;
  const CMD_FAILED_STATUSES = new Set(['error', 'failed', 'refused', 'unverified', 'cancelled', 'canceled', 'pending', 'running', 'skipped']);

  function clientTextLooksSecret(text, keyName = '') {
    const s = String(text == null ? '' : text);
    if (!s) return false;
    if (CMD_SECRET_LABEL.test(s) || CMD_SECRET_PREFIX.test(s) || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(s)) return true;
    if (keyName === 'url' && /^https?:\/\//i.test(s)) {
      return /^[a-z]+:\/\/[^/@\s]+:[^/@\s]*@/i.test(s)
        || /[?&#](?:password|passwd|pwd|secret|token|api_?key|apikey|access_?token|refresh_?token|auth|otp|totp|code)=[^&#\s]+/i.test(s);
    }
    return CMD_SECRET_LIKE.test(s);
  }

  function clientArgsHaveSecret(val, keyName = '', depth = 0) {
    if (depth > 10 || val === null || val === undefined) return false;
    if (typeof val === 'string') return clientTextLooksSecret(val, keyName);
    if (Array.isArray(val)) return val.some((item) => clientArgsHaveSecret(item, keyName, depth + 1));
    if (typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) {
        if (CMD_SECRET_KEY.test(k)) return true;
        if (clientArgsHaveSecret(v, k, depth + 1)) return true;
      }
    }
    return false;
  }

  function buildClientCommandDraft(phrase, actions, existingCommands = []) {
    if (typeof phrase !== 'string') return { ok: false, reason: 'Нужна фраза запуска команды' };
    const rawPhrase = phrase.trim();
    if (!rawPhrase) return { ok: false, reason: 'Нужна фраза запуска команды' };
    if (Array.from(rawPhrase).length > 200) return { ok: false, reason: 'Фраза слишком длинная (не больше 200 символов)' };
    if (clientTextLooksSecret(rawPhrase)) return { ok: false, reason: 'В фразе обнаружены секретные данные — команду не создаём' };
    let normPhrase = rawPhrase.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim().replace(/[\s.!?]+$/u, '');
    if (!normPhrase) return { ok: false, reason: 'Нужна фраза запуска команды' };
    if (Array.from(normPhrase).length > 120) normPhrase = Array.from(normPhrase).slice(0, 120).join('').trim();

    if (!Array.isArray(actions) || actions.length === 0) {
      return { ok: false, reason: 'В этом ответе нет выполненных шагов для команды' };
    }

    const steps = [];
    let sawSecret = false;
    let sawDenied = false;
    let sawReadOnly = false;
    let sawFailed = false;
    for (const a of actions) {
      if (!a || typeof a !== 'object') continue;
      const tool = typeof a.tool === 'string' ? a.tool.trim() : '';
      if (!tool) continue;
      const st = typeof a.status === 'string' ? a.status.trim().toLowerCase() : '';
      if (a.ok === false || CMD_FAILED_STATUSES.has(st)) { sawFailed = true; continue; }
      if (st !== 'confirmed' && st !== 'done' && !(st === '' && a.ok === true)) continue;
      if (CMD_DENY_TOOLS.has(tool) || CMD_FORBIDDEN_PREFIXES.some((p) => tool.startsWith(p))) { sawDenied = true; continue; }
      if (CMD_READ_ONLY_TOOLS.has(tool)) { sawReadOnly = true; continue; }
      let args = {};
      if (a.args && typeof a.args === 'object' && !Array.isArray(a.args)) {
        try { args = JSON.parse(JSON.stringify(a.args)); } catch { args = {}; }
      }
      if (clientArgsHaveSecret(args)) { sawSecret = true; continue; }
      steps.push({ tool, args });
    }

    if (!steps.length) {
      if (sawSecret) return { ok: false, reason: 'В шагах обнаружен пароль или ключ — такую команду не сохраняем' };
      if (sawDenied) return { ok: false, reason: 'Опасные или разовые шаги в повторяемую команду не сохраняются' };
      if (sawReadOnly) return { ok: false, reason: 'В ходе был только просмотр без повторяемого действия' };
      if (sawFailed) return { ok: false, reason: 'Неподтверждённые или неудавшиеся шаги нельзя сохранить как команду' };
      return { ok: false, reason: 'Нет подходящих повторяемых действий для сохранения' };
    }

    const cleanTitle = rawPhrase.replace(/^(?:джарвис|nox)[,:\s]+/i, '').replace(/[.!?]+$/u, '').trim() || 'Быстрая команда';
    const ch = Array.from(cleanTitle);
    let baseName = `${ch[0].toUpperCase()}${ch.slice(1).join('')}`;
    if (Array.from(baseName).length > 64) baseName = Array.from(baseName).slice(0, 64).join('').trim();
    const used = new Set((Array.isArray(existingCommands) ? existingCommands : []).map((c) => String(c?.name || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')));
    let name = baseName;
    let n = 2;
    while (used.has(name.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')) && n < 1000) {
      name = `${baseName} (${n++})`;
    }

    return {
      ok: true,
      draft: {
        schemaVersion: 3,
        version: 3,
        kind: 'sequence',
        name,
        phrases: [normPhrase],
        steps: steps.slice(0, 20),
        enabled: true,
        hotkey: null,
        folder: null,
        collections: [],
        origin: 'ai',
      },
    };
  }

  function createStore(deps = {}) {
    const ui = deps.ui || (typeof window !== 'undefined' ? window.JarvisUI : null);
    const bridge = deps.bridge || (typeof window !== 'undefined' ? window.NoxAetherBridge : null);
    const orbLib = deps.orbLib || (typeof window !== 'undefined' ? window.NoxOrbLibrary : null);
    const storage = deps.storage !== undefined ? deps.storage : (typeof localStorage !== 'undefined' ? localStorage : null);

    // Колонка истории — постоянная часть экрана чата: по умолчанию открыта, выбор владельца переживает перезапуск.
    function readHistoryPref() {
      try {
        const raw = storage ? storage.getItem(HISTORY_KEY) : null;
        return raw === null || raw === undefined ? true : raw === '1';
      } catch { return true; }
    }

    function readMessageTimes() {
      const map = new Map();
      try {
        const raw = storage ? storage.getItem(TIMES_KEY) : null;
        const data = raw ? JSON.parse(raw) : null;
        if (!data || typeof data !== 'object') return map;
        for (const [id, turns] of Object.entries(data)) {
          if (!Array.isArray(turns)) continue;
          map.set(id, turns.filter((t) => t && Number.isFinite(t.u)).slice(-TIMES_TURNS));
        }
      } catch { /* повреждённая запись не мешает чату */ }
      return map;
    }

    const messageTimes = readMessageTimes();

    function persistMessageTimes() {
      if (!storage) return;
      try {
        const data = {};
        for (const id of [...messageTimes.keys()].slice(-TIMES_CHATS)) data[id] = messageTimes.get(id);
        storage.setItem(TIMES_KEY, JSON.stringify(data));
      } catch { /* ignore */ }
    }

    function turnsOf(chatId) {
      const id = chatId || '__default__';
      const list = messageTimes.get(id) || [];
      messageTimes.delete(id);
      messageTimes.set(id, list);
      return list;
    }

    function recordUserTime(chatId, text, at) {
      const list = turnsOf(chatId);
      list.push({ h: time.fingerprint(text), u: at, a: null });
      if (list.length > TIMES_TURNS) list.splice(0, list.length - TIMES_TURNS);
      persistMessageTimes();
    }

    function recordReplyTime(chatId, at) {
      const list = messageTimes.get(chatId || '__default__');
      const last = list && list[list.length - 1];
      if (!last || last.a !== null) return;
      last.a = at;
      persistMessageTimes();
    }

    function forgetMessageTimes(chatId) {
      if (!messageTimes.delete(chatId || '__default__')) return;
      persistMessageTimes();
    }

    const scrub = (s) => (ui && typeof ui.scrub === 'function' ? ui.scrub(s) : String(s == null ? '' : s));
    const toolTitle = (name) => (ui && typeof ui.toolTitle === 'function' ? ui.toolTitle(name) : (name || 'Действие'));
    const cleanSummary = (s) => (ui && typeof ui.cleanSummary === 'function' ? ui.cleanSummary(s) : String(s || ''));
    const argsBrief = (a, max) => (ui && typeof ui.argsBrief === 'function' ? ui.argsBrief(a, max) : '');
    // Запасной путь без window.JarvisUI (тесты, ранняя загрузка): та же честность, что в shared.js.
    const statusOfResult = (ok, sum, rej, ver) => (ui && typeof ui.statusOfResult === 'function'
      ? ui.statusOfResult(ok, sum, rej, ver)
      : (ver === 'failed'
        ? 'failed'
        : ok
          ? (ver === 'confirmed' ? 'confirmed' : (ver === 'unknown' || ver === 'unverified' ? 'unverified' : 'done'))
          : (rej ? 'refused' : 'error')));

    let seq = 0;
    const nextId = (prefix = 'n') => `${prefix}-${++seq}`;

    const state = {
      route: 'personal',
      link: 'none',
      hasKey: false,
      stopped: false,
      handsActive: false,
      limitBanner: '',
      mode: 'ask',
      tier: 'fast',
      thinking: 'low',
      replyStyle: 'normal',
      settings: {
        voice: false,
        voiceOutput: 'off',
        dictation: false,
        clipboardHistory: false,
        alwaysOnTop: false,
        desktopOverlay: false,
        alwaysListen: false,
        prefixMode: false,
        wakeWords: ['джарвис', 'жарвис', 'сэр'],
        quiet: false,
        motion: true,
        autoStart: false,
        screenAuto: false,
        memoryAuto: true,
        terseReplies: true,
        keepAwake: 'while-working',
        workspace: '',
        connectedFolders: [],
      },
      account: null,
      workspaces: [],
      currentWorkspaceId: 'default',
      chats: [],
      activeChatId: null,
      historyOpen: readHistoryPref(),
      historyLoading: false,
      sendingLock: false,
      agentMode: false,
      pendingCommandId: null,
      lastUserPhrase: '',
      feedItems: [],       // [{ id, kind: 'user'|'assistant'|'error'|'notice'|'task', ... }]
      activeTurn: null,    // { id, userPhrase, text, actions: [], actionsMap: Map, sources: [], detailsOpen: false, startedAt }
      lastSentPayload: null, // { text, files }
      drafts: new Map(),   // chatId -> { text, files }
      currentDraftText: '',
      currentDraftFiles: [],
      approvals: {
        queue: [],
        sending: new Set(),
        view: null,        // { id, seq, token, armed, shownAt }
        viewSeq: 0,
        gate: false,
        countdownTimer: 0,
      },
      taskApprovals: new Map(), // approvalId -> taskId
      taskCards: new Map(),     // taskId -> feedItem index/id
      rejectedCalls: new Set(),
      attentionTasks: [],
      dictation: {
        recording: false,
        mode: 'listening',
        full: false,
        hotkeyOk: true,
        level: 0,
        lastWake: '',
        error: '',
      },
      trackerState: 'idle',
      trackerBusy: false,
      trackerNote: '',
      trackerError: '',
      toasts: [],
      // Последнее объявление для экранного диктора (aria-live); id помогает окну не повторять.
      announcement: null,
    };

    const listeners = new Set();
    let emitQueued = false;
    function notify(immediate = false) {
      if (immediate || typeof queueMicrotask !== 'function') {
        emitQueued = false;
        for (const fn of listeners) {
          try { fn(state); } catch (e) { console.error('[aether/store] listener:', e); }
        }
        return;
      }
      if (emitQueued) return;
      emitQueued = true;
      queueMicrotask(() => {
        emitQueued = false;
        for (const fn of listeners) {
          try { fn(state); } catch (e) { console.error('[aether/store] listener:', e); }
        }
      });
    }

    function subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    function toast(text, kind = 'info') {
      const id = nextId('toast');
      state.toasts = [...state.toasts.slice(-3), { id, text: scrub(text), kind }];
      notify(true);
      setTimeout(() => {
        state.toasts = state.toasts.filter((t) => t.id !== id);
        notify();
      }, kind === 'error' ? 4500 : 2800);
    }

    // Спокойное объявление для экранного диктора: не рисуется в диалоге, живёт в aria-live окна.
    function announce(text) {
      const value = String(text || '').trim();
      if (!value) return;
      state.announcement = { id: nextId('say'), text: scrub(value).slice(0, 400) };
      notify(true);
    }

    const tracker = ui && typeof ui.StatusTracker === 'function'
      ? new ui.StatusTracker((t) => {
        state.trackerState = t.state;
        state.trackerBusy = Boolean(t.busy);
        state.trackerNote = t.note || '';
        state.trackerError = t.errorText || '';
        notify();
      }, () => {})
      : null;

    function getOrbEffectiveState() {
      if (state.stopped && !state.trackerBusy) return 'idle';
      if (state.approvals.queue.length > 0) return 'waiting_approval';
      if (state.dictation.recording && !state.trackerBusy) return 'listening';
      if (!state.trackerBusy) {
        const last = [...state.feedItems].reverse().find((it) => it && it.kind === 'assistant');
        if (last) {
          if (last.cancelled) return 'cancelled';
          const st = String(last.workStatus || '').toLowerCase();
          if (st === 'partial') return 'partial';
          if (st === 'error' || st === 'failed') return 'error';
          if (st === 'done' && last.actions && last.actions.some((a) => a && a.verified === 'confirmed')) return 'success';
        }
      }
      return state.trackerState || 'idle';
    }

    function saveCurrentDraft() {
      const key = state.activeChatId || '__default__';
      const hasContent = Boolean(state.currentDraftText.trim() || state.currentDraftFiles.length > 0);
      if (hasContent) {
        state.drafts.set(key, {
          text: state.currentDraftText,
          files: state.currentDraftFiles.slice(),
        });
      } else {
        state.drafts.delete(key);
      }
    }

    function restoreDraftFor(chatId) {
      const key = chatId || '__default__';
      const saved = state.drafts.get(key);
      state.currentDraftText = saved ? saved.text : '';
      state.currentDraftFiles = saved ? saved.files.slice() : [];
    }

    function setRoute(next) {
      if (!ROUTES.includes(next)) return;
      if (state.route === next) return;
      state.route = next;
      notify(true);
    }

    let historyParked = false;

    function toggleHistory(force) {
      state.historyOpen = typeof force === 'boolean' ? force : !state.historyOpen;
      historyParked = false;
      try { if (storage) storage.setItem(HISTORY_KEY, state.historyOpen ? '1' : '0'); } catch { /* ignore */ }
      notify(true);
    }

    // Узкое окно: колонка не сжимает чат, а выезжает поверх по кнопке. Свернутую сами колонку
    // возвращаем при расширении окна, не затирая выбор владельца.
    function syncHistoryViewport() {
      if (typeof window === 'undefined') return;
      const narrow = window.innerWidth < HISTORY_NARROW_PX;
      if (narrow && state.historyOpen) {
        historyParked = true;
        state.historyOpen = false;
        notify(true);
      } else if (!narrow && historyParked) {
        historyParked = false;
        state.historyOpen = readHistoryPref();
        notify(true);
      }
    }

    function setDraftText(text) {
      state.currentDraftText = String(text || '');
      saveCurrentDraft();
    }

    function addDraftFiles(arr) {
      const incoming = Array.isArray(arr) ? arr : [];
      let skipped = 0;
      for (const f of incoming) {
        if (!f || !f.path) continue;
        if (state.currentDraftFiles.some((x) => x.path === f.path)) continue;
        if (state.currentDraftFiles.length >= 5) { skipped += 1; continue; }
        state.currentDraftFiles.push({
          name: String(f.name || f.path.split(/[\\/]/).pop()),
          path: String(f.path),
          size: Number(f.size) || 0,
        });
      }
      if (skipped > 0) toast('Не больше 5 вложений на сообщение');
      saveCurrentDraft();
      notify(true);
    }

    function removeDraftFile(pathToRemove) {
      state.currentDraftFiles = state.currentDraftFiles.filter((f) => f.path !== pathToRemove);
      saveCurrentDraft();
      notify(true);
    }

    // ── События ядра и спокойный ход ──────────────────────────────
    function lastFeedUserPhrase() {
      for (let i = state.feedItems.length - 1; i >= 0; i--) {
        const item = state.feedItems[i];
        if (item && item.kind === 'user' && item.text) return String(item.text).trim();
      }
      return String(state.lastUserPhrase || '').trim();
    }

    const activeTurnsByChat = new Map();
    const runChatMap = new Map();

    function currentChatKey() {
      return state.activeChatId || '__default__';
    }

    function bindRunToChat(runId, chatKey) {
      const id = String(runId || '').trim();
      const key = String(chatKey || '').trim();
      if (!id || !key) return;
      runChatMap.set(id, key);
      if (runChatMap.size > 128) {
        const oldest = runChatMap.keys().next().value;
        if (oldest) runChatMap.delete(oldest);
      }
    }

    function resolveEventChatKey(ev) {
      const explicit = ev?.chatId || ev?.event?.chatId;
      const runId = ev?.runId || ev?.event?.taskId;
      if (explicit) {
        const key = String(explicit);
        if (runId) bindRunToChat(runId, key);
        return key;
      }
      if (runId && runChatMap.has(String(runId))) {
        return runChatMap.get(String(runId));
      }
      return currentChatKey();
    }

    function createEmptyTurn(userPhrase = '') {
      return {
        id: nextId('turn'),
        runId: null,
        route: null,
        kind: 'assistant',
        userPhrase,
        text: '',
        progressNotes: [],
        activitySteps: [],
        seenActivityIds: new Set(),
        lastActivitySeq: 0,
        liveFindings: [],
        liveIllustrations: [],
        blocks: [],
        actions: [],
        actionsMap: new Map(),
        sources: [],
        detailsOpen: false,
        startedAt: Date.now(),
      };
    }

    function ensureTurnForChat(chatKey = currentChatKey()) {
      const key = String(chatKey || '__default__');
      const isCurrent = key === currentChatKey();
      let turn = isCurrent ? state.activeTurn : activeTurnsByChat.get(key);
      if (!turn) {
        turn = createEmptyTurn(isCurrent ? lastFeedUserPhrase() : '');
      } else if (isCurrent && !turn.userPhrase) {
        turn.userPhrase = lastFeedUserPhrase();
      }
      if (!Array.isArray(turn.progressNotes)) turn.progressNotes = [];
      if (!Array.isArray(turn.activitySteps)) turn.activitySteps = [];
      if (!(turn.seenActivityIds instanceof Set)) turn.seenActivityIds = new Set();
      if (!Array.isArray(turn.liveFindings)) turn.liveFindings = [];
      if (!Array.isArray(turn.liveIllustrations)) turn.liveIllustrations = [];
      if (!Array.isArray(turn.blocks)) turn.blocks = [];
      activeTurnsByChat.set(key, turn);
      if (isCurrent) state.activeTurn = turn;
      return turn;
    }

    function ensureActiveTurn() {
      return ensureTurnForChat(currentChatKey());
    }

    // В некоторых путях (локальный сценарий без модели) текст приходит из ядра с шагами инструментов.
    // Владельцу нужен человеческий текст: убираем имена инструментов и «Шаг N».
    function sanitizeServiceText(text, actions) {
      let out = String(text == null ? '' : text);
      if (!out) return out;
      const names = [...new Set((actions || []).map((a) => a && a.tool).filter(Boolean))].sort((a, b) => b.length - a.length);
      for (const name of names) {
        const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp('[ \\t]*\\(?' + escaped + '\\)?[ \\t]*', 'gi'), ' ');
      }
      out = out.replace(/[ \t]*[-—–:]?[ \t]*Шаг[ \t]+\d+[ \t]*\([^)]*\)[ \t]*[:—–-]?[ \t]*/gi, ' ');
      out = out.replace(/[ \t]*[-—–:]?[ \t]*Шаг[ \t]+\d+[ \t]*[:—–-]?[ \t]*/gi, ' ');
      out = out.replace(/[ \t]*\([ \t]*\)/g, '');
      out = out.replace(/[ \t]{2,}/g, ' ');
      out = out.replace(/[ \t]+([.,;:!?])/g, '$1').trim();
      return out;
    }

    function finalizeActiveTurn(options = {}) {
      if (!state.activeTurn) return;
      const t = state.activeTurn;
      state.activeTurn = null;
      activeTurnsByChat.delete(currentChatKey());
      const { artifacts = [], clarification = [], partial = [], illustrations = [], blocks = [] } = options;
      const finalIllustrations = illustrations.length ? illustrations : (Array.isArray(t.liveIllustrations) ? t.liveIllustrations : []);
      const finalBlocks = Array.isArray(blocks) && blocks.length ? blocks : (Array.isArray(t.blocks) ? t.blocks : []);
      const hasBody = Boolean(t.text.trim() || t.actions.length || t.sources.length || artifacts.length || clarification.length || partial.length || finalIllustrations.length || finalBlocks.length || (Array.isArray(t.activitySteps) && t.activitySteps.length && (options.cancelled || options.status === 'failed')));
      if (!hasBody && !options.cancelled && !options.forceKeep) {
        notify();
        return;
      }
      const doneAt = Date.now();
      // Отменённый ход не оставляет карточки «выполняется»: незавершённые шаги закрываются
      // как остановленные, чтобы после «Остановлено» не висел живой шаг.
      const finalizedActions = t.actions.map((a) => (
        options.cancelled && (a.status === 'running' || a.status === 'pending')
          ? { ...a, status: 'cancelled' }
          : { ...a }
      ));
      const finalizedActivity = (Array.isArray(t.activitySteps) ? t.activitySteps : []).map((s) => (
        (s.status === 'running' || s.status === 'waiting')
          ? { ...s, status: options.cancelled ? 'cancelled' : (options.status === 'failed' ? 'failed' : 'done') }
          : { ...s }
      ));
      const progressNotes = Array.isArray(t.progressNotes)
        ? t.progressNotes.map((n) => sanitizeServiceText(n, finalizedActions)).filter(Boolean)
        : [];
      let finalText = sanitizeServiceText(t.text, finalizedActions);
      let finalNotes = progressNotes;
      if (!finalText && finalNotes.length) {
        finalText = finalNotes.at(-1);
        finalNotes = finalNotes.slice(0, -1);
      }
      state.feedItems = [...state.feedItems, {
        id: t.id,
        kind: 'assistant',
        at: doneAt,
        route: t.route || null,
        userPhrase: String(t.userPhrase || lastFeedUserPhrase() || '').trim(),
        text: finalText,
        progressNotes: finalNotes,
        activitySteps: finalizedActivity,
        actions: finalizedActions,
        sources: t.sources.slice(),
        searchSources: options.searchSources || [],
        illustrations: finalIllustrations,
        blocks: finalBlocks,
        artifacts,
        clarification,
        partial,
        detailsOpen: false,
        cancelled: Boolean(options.cancelled),
        workStatus: options.status || '',
        workElapsedMs: Math.max(0, doneAt - t.startedAt),
        savedCommandId: null,
        savedCommandName: '',
        savedCommandError: '',
        savingCommand: false,
      }];
      recordReplyTime(state.activeChatId, doneAt);
      notify();
    }

    function appendNotice(text, extra = {}) {
      state.feedItems = [...state.feedItems, {
        id: nextId('notice'),
        kind: 'notice',
        text: scrub(text),
        ...extra,
      }];
      notify();
    }

    function humanErrorHeadline(raw) {
      const cleaned = scrub(raw || '');
      if (/ключ не указан|нет ключа|требуется вход/i.test(cleaned)) return 'Не удалось получить ответ. Проверьте настройки Nox AI.';
      if (/лимит|квот/i.test(cleaned)) return 'Не удалось получить ответ. Проверьте лимиты.';
      if (/поток ответа модели оборвался|не ответила за|fetch failed|ECONN|ENOTFOUND|ETIMEDOUT/i.test(cleaned)) {
        return 'Не удалось получить ответ. Связь прервалась.';
      }
      if (/Модель ответила ошибкой|HTTP|^ошибка модели/i.test(cleaned)) return 'Не удалось получить ответ. Сервис временно недоступен.';
      return 'Не удалось выполнить запрос.';
    }

    function appendError(rawMessage, technical = '') {
      const full = scrub(technical || rawMessage || '');
      const headline = humanErrorHeadline(rawMessage);
      state.feedItems = [...state.feedItems, {
        id: nextId('err'),
        kind: 'error',
        text: headline,
        technical: full,
        retryPayload: state.lastSentPayload ? { ...state.lastSentPayload } : null,
      }];
      notify();
    }

    // Приводим tool_start/tool_result в подробный лог, оставляя снаружи только <=1 строку.
    function handleToolEvent(ev, targetTurn = null) {
      const turn = targetTurn || ensureActiveTurn();
      if (ev.type === 'tool_start' || ev.type === 'approval_request') {
        // Промежуточная фраза модели перед запуском инструмента («Ищу…», «Проверяю…») уходит в ход процесса,
        // чтобы во время работы быть на виду, а после итогового ответа автоматически свернуться.
        const spokenBeforeTool = String(turn.text || '').trim();
        if (spokenBeforeTool) {
          turn.progressNotes.push(spokenBeforeTool);
          turn.text = '';
        }
        const id = ev.type === 'approval_request' ? (ev.callId || ev.id) : ev.id;
        const name = ev.name || ev.tool || '';
        const target = ev.args?.name || (typeof ev.target === 'string' ? ev.target : ev.target?.name);
        let entry = turn.actionsMap.get(id);
        if (!entry) {
          entry = {
            id,
            tool: name,
            title: toolTitle(name),
            brief: argsBrief(ev.args, 64),
            target: typeof target === 'string' ? scrub(target).slice(0, 260) : '',
            step: ev.step,
            args: ev.args || null,
            risk: ev.risk || null,
            status: ev.type === 'approval_request' ? 'pending' : 'running',
            summary: '',
            evidence: '',
            verified: null,
          };
          turn.actionsMap.set(id, entry);
          turn.actions.push(entry);
        } else {
          if (name) { entry.tool = name; entry.title = toolTitle(name); }
          entry.status = ev.type === 'approval_request' ? 'pending' : 'running';
        }
      } else if (ev.type === 'tool_result') {
        let entry = turn.actionsMap.get(ev.id);
        if (!entry) {
          entry = {
            id: ev.id,
            tool: ev.name || '',
            title: toolTitle(ev.name),
            brief: '',
            args: null,
            risk: null,
            status: 'done',
            summary: '',
            evidence: '',
            verified: null,
          };
          turn.actionsMap.set(ev.id, entry);
          turn.actions.push(entry);
        }
        if (ev.name) { entry.tool = ev.name; entry.title = toolTitle(ev.name); }
        // verifiedStatus приходит из ядра даже для инструментов без собственной проверки:
        // ok:true + unverified не должен рисоваться как «выполнено» (честность карточки).
        const resultVerified = ev.verified || (ev.verifiedStatus === 'unverified' ? 'unknown' : ev.verifiedStatus) || null;
        entry.status = statusOfResult(ev.ok, ev.summary, state.rejectedCalls.has(ev.id), resultVerified);
        entry.summary = cleanSummary(ev.summary);
        entry.verified = resultVerified;
        entry.evidence = ev.evidence ? scrub(ev.evidence) : '';
        if (Array.isArray(ev.sources)) {
          for (const s of ev.sources) {
            if (s && s.url && !turn.sources.some((x) => x.url === s.url)) {
              turn.sources.push({ url: String(s.url), title: scrub(s.title || s.url), host: String(s.host || '') });
            }
          }
        }
      }
    }

    function toggleTurnDetails(turnId) {
      if (state.activeTurn && state.activeTurn.id === turnId) {
        state.activeTurn = { ...state.activeTurn, detailsOpen: !state.activeTurn.detailsOpen };
        notify(true);
        return;
      }
      state.feedItems = state.feedItems.map((item) => (item.id === turnId ? { ...item, detailsOpen: !item.detailsOpen } : item));
      notify(true);
    }

    // ── Безопасный поток подтверждений (R3-01 / 700ms arming) ───────
    function clearApprovalsForChat(runId) {
      if (!runId) return;
      const keep = state.approvals.queue.filter((q) => q.runId !== runId || state.taskApprovals.has(q.id));
      if (keep.length !== state.approvals.queue.length) {
        state.approvals.queue = keep;
        reconcileApprovalView();
        notify();
      }
    }

    function pushApproval(ev) {
      if (!ev || !ev.id) return;
      if (state.approvals.queue.some((q) => q.id === ev.id)) return;
      state.approvals.queue = [...state.approvals.queue, ev];
      if (!state.approvals.view && !state.approvals.gate) {
        showApprovalById(ev.id);
      }
      notify(true);
    }

    function dropApproval(id) {
      const had = state.approvals.queue.some((q) => q.id === id);
      if (!had) return;
      state.approvals.queue = state.approvals.queue.filter((q) => q.id !== id);
      reconcileApprovalView();
      notify(true);
    }

    function reconcileApprovalView() {
      const v = state.approvals.view;
      if (!v) return;
      if (!state.approvals.queue.length) {
        state.approvals.viewSeq += 1;
        state.approvals.view = null;
        state.approvals.gate = false;
        return;
      }
      if (!state.approvals.queue.some((q) => q.id === v.id)) {
        // Текущий запрос закрылся: не подменяем его другим под курсором! Ставим затвор (gate).
        state.approvals.viewSeq += 1;
        state.approvals.view = null;
        state.approvals.gate = true;
      }
    }

    async function showApprovalById(id) {
      const item = state.approvals.queue.find((q) => q.id === id);
      if (!item) return;
      const mySeq = ++state.approvals.viewSeq;
      state.approvals.gate = false;
      const view = {
        id: item.id,
        seq: mySeq,
        token: null,
        armed: false,
        delayDone: false,
        shownAt: Date.now(),
      };
      state.approvals.view = view;
      notify(true);

      setTimeout(() => {
        if (!state.approvals.view || state.approvals.view.seq !== mySeq) return;
        view.delayDone = true;
        view.armed = Boolean(view.token);
        notify(true);
      }, APPROVAL_ARM_MS);

      if (bridge && bridge.has('markApprovalShown')) {
        try {
          const res = await bridge.call('markApprovalShown', item.id);
          if (!state.approvals.view || state.approvals.view.seq !== mySeq) return;
          view.token = res && res.token ? res.token : null;
          view.armed = Boolean(view.token) && view.delayDone;
          notify(true);
        } catch {
          /* токен не получен — кнопки разрешения останутся неактивны, отказ работает всегда */
        }
      } else {
        view.token = 'stub-shown';
        view.armed = view.delayDone;
        notify(true);
      }
    }

    function openSpecificApproval(id) {
      const idx = state.approvals.queue.findIndex((q) => q.id === id);
      if (idx < 0) {
        toast('Запрос уже неактуален');
        return;
      }
      const next = state.approvals.queue.slice();
      const [picked] = next.splice(idx, 1);
      next.unshift(picked);
      state.approvals.queue = next;
      showApprovalById(picked.id);
    }

    async function respondApproval(decision, expectedSeq = null) {
      const v = state.approvals.view;
      if (!v) return;
      if (expectedSeq !== null && v.seq !== expectedSeq) return;
      if (decision !== 'reject' && !v.armed) return;
      if (state.approvals.sending.has(v.id)) return;
      const cur = state.approvals.queue.find((q) => q.id === v.id);
      if (!cur) return;

      state.approvals.sending.add(v.id);
      notify(true);
      let ok = false;
      let why = '';
      try {
        const res = await bridge.call('respondApproval', v.id, decision, v.token);
        ok = !(res && res.ok === false);
        why = res && typeof res.reason === 'string' ? res.reason : '';
      } catch (err) {
        ok = false;
        why = bridge ? bridge.errText(err) : String(err);
      }
      state.approvals.sending.delete(v.id);
      if (!ok) {
        toast(why ? `Не удалось передать решение: ${why}` : 'Решение не доставлено', 'error');
        if (bridge && bridge.has('listApprovals')) {
          try {
            const live = await bridge.call('listApprovals');
            if (Array.isArray(live) && !live.some((e) => e.id === v.id)) dropApproval(v.id);
          } catch { /* ignore */ }
        }
        notify(true);
        return;
      }
      if (decision === 'reject') state.rejectedCalls.add(cur.callId || cur.id);
      state.approvals.queue = state.approvals.queue.filter((q) => q.id !== v.id);
      state.approvals.viewSeq += 1;
      state.approvals.view = null;
      state.approvals.gate = false;
      if (state.approvals.queue.length > 0) showApprovalById(state.approvals.queue[0].id);
      else notify(true);
    }

    async function answerApprovalById(id, decision) {
      const cur = state.approvals.queue.find((q) => q.id === id);
      if (!cur) return;
      try {
        const r = await bridge.call('respondApproval', id, decision);
        if (r && r.ok === false) {
          toast(`Не удалось передать решение: ${r.reason || ''}`, 'error');
          return;
        }
      } catch (err) {
        toast(`Не удалось передать решение: ${bridge ? bridge.errText(err) : err}`, 'error');
        return;
      }
      if (decision === 'reject') state.rejectedCalls.add(cur.callId || cur.id);
      dropApproval(id);
    }

    // ── Событие от ядра ──────────────────────────────────────────
    // Запоздавший итог действия после Esc/стопа (afterStop/late) приходит уже после done.
    // Ход закрыт, и такой итог не должен создавать новый ход: иначе в ленте остаётся живая
    // строка «Ход работы» и «Думаю…» при том, что работа уже остановлена.
    function isLateAfterStop(ev) {
      return Boolean(ev && (ev.afterStop === true || ev.late === true));
    }

    const closedRunIds = new Set();
    function markRunClosed(id) {
      const s = String(id || '').trim();
      if (!s) return;
      closedRunIds.add(s);
      if (closedRunIds.size > 64) {
        const oldest = closedRunIds.values().next().value;
        if (oldest) closedRunIds.delete(oldest);
      }
    }

    function onAgentEvent(ev) {
      if (!ev || typeof ev !== 'object') return;
      const eventRunId = ev.runId || ev.event?.taskId || '';
      if (eventRunId && closedRunIds.has(String(eventRunId))
        && (ev.type === 'text' || ev.type === 'tool_start' || ev.type === 'tool_result' || ev.type === 'done' || ev.type === 'route_selected' || ev.type === 'activity')) {
        return;
      }
      const eventChatKey = resolveEventChatKey(ev);
      const isCurrentChat = eventChatKey === currentChatKey();
      const chatTurn = isCurrentChat ? state.activeTurn : activeTurnsByChat.get(eventChatKey);
      if (isLateAfterStop(ev) && !chatTurn
        && (ev.type === 'tool_start' || ev.type === 'tool_result' || ev.type === 'approval_request')) {
        return; // итог остаётся в журнале, но мёртвый ход в ленте не воскресает
      }
      if (ev.type === 'approval_request' && (state.taskApprovals.has(ev.id) || ev.taskId)) {
        if (ev.taskId) state.taskApprovals.set(ev.id, ev.taskId);
        pushApproval(ev);
        return;
      }
      if (ev.type === 'approval_closed') {
        const aid = ev.approvalId || ev.id;
        const ownTask = state.taskApprovals.has(aid);
        state.taskApprovals.delete(aid);
        dropApproval(aid);
        if (!ownTask && tracker && isCurrentChat) tracker.handle(ev);
        return;
      }

      switch (ev.type) {
        case 'route_selected': {
          const t = ensureTurnForChat(eventChatKey);
          if (ev.runId && !t.runId) t.runId = String(ev.runId);
          if (ev.route && ROUTE_LABELS[ev.route]) t.route = ev.route;
          if (isCurrentChat) notify();
          break;
        }
        case 'activity': {
          const act = ev.event;
          if (!act || typeof act !== 'object' || !act.kind) break;
          const taskId = String(act.taskId || ev.runId || '');
          if (taskId && closedRunIds.has(taskId)) break;
          if (isLateAfterStop(ev) && !chatTurn) break;
          if (!chatTurn) {
            // Позднее событие уже закрытого хода не воскрешает ленту.
            if (!state.sendingLock && !state.trackerBusy && act.kind !== 'accepted' && isCurrentChat) break;
            if (!isCurrentChat && act.kind !== 'accepted' && act.kind !== 'stage.updated') break;
          }
          const t = ensureTurnForChat(eventChatKey);
          if (taskId) {
            if (!t.runId) {
              // Пока chat:send ещё не вернул ответ, не привязываем новый ход к случайному позднему
              // событию (если его не успели закрыть): привязываем на accepted/route.selected или при живом ходе.
              if (isCurrentChat && state.sendingLock && act.kind !== 'accepted' && act.kind !== 'route.selected' && act.seq > 1) break;
              t.runId = taskId;
              bindRunToChat(taskId, eventChatKey);
            } else if (t.runId !== taskId) {
              break;
            }
          }
          if (act.eventId && t.seenActivityIds.has(act.eventId)) break;
          if (Number.isInteger(act.seq) && act.seq <= t.lastActivitySeq) break;
          if (act.eventId) t.seenActivityIds.add(act.eventId);
          if (Number.isInteger(act.seq)) t.lastActivitySeq = act.seq;

          const finishRunning = (kindMatch, nextStatus = 'done') => {
            for (const step of t.activitySteps) {
              if ((step.status === 'running' || step.status === 'waiting') && (!kindMatch || step.kind === kindMatch)) {
                step.status = nextStatus;
              }
            }
          };

          if (act.kind === 'route.selected') {
            if (act.payload?.route && ROUTE_LABELS[act.payload.route]) t.route = act.payload.route;
          } else if (act.kind === 'stage.updated') {
            finishRunning('stage.updated', 'done');
            const label = scrub(act.summary || 'Анализирую запрос…');
            const prev = t.activitySteps.at(-1);
            if (!(prev && prev.kind === 'stage.updated' && prev.label === label)) {
              t.activitySteps.push({
                id: act.eventId || nextId('act'),
                kind: 'stage.updated',
                icon: act.payload?.icon || 'clock',
                label,
                detail: act.payload?.detail ? scrub(act.payload.detail) : '',
                status: 'running',
              });
            }
          } else if (act.kind === 'memory.recalled') {
            finishRunning('stage.updated', 'done');
            const existing = act.stepId ? t.activitySteps.find((s) => s.stepId === act.stepId && s.kind === 'memory.recalled') : null;
            if (existing) {
              existing.status = 'done';
              if (act.summary) existing.label = scrub(act.summary);
            } else {
              t.activitySteps.push({
                id: act.eventId || nextId('act'),
                stepId: act.stepId || '',
                kind: 'memory.recalled',
                icon: act.payload?.icon || 'book',
                label: scrub(act.summary || 'Вспоминаю предыдущие поручения…'),
                detail: act.payload?.detail ? scrub(act.payload.detail) : '',
                status: act.stepId ? 'running' : 'done',
              });
            }
          } else if (act.kind === 'search.started') {
            finishRunning('stage.updated', 'done');
            finishRunning('search.started', 'done');
            t.activitySteps.push({
              id: act.eventId || nextId('act'),
              stepId: act.stepId || '',
              kind: act.kind,
              icon: 'search',
              label: scrub(act.summary || 'Ищу актуальную информацию'),
              detail: act.payload?.query ? scrub(act.payload.query) : '',
              status: 'running',
            });
          } else if (act.kind === 'search.results') {
            finishRunning('search.started', 'done');
            const items = Array.isArray(act.payload?.items) ? act.payload.items : [];
            for (const it of items.slice(0, 4)) {
              if (it?.title && !t.liveFindings.some((x) => (it.url && x.url === it.url) || x.title === it.title)) {
                t.liveFindings.push({
                  title: scrub(it.title),
                  host: scrub(it.host || ''),
                  url: it.url || null,
                  snippet: scrub(it.snippet || ''),
                });
              }
            }
            if (t.liveFindings.length > 4) t.liveFindings = t.liveFindings.slice(-4);
            t.activitySteps.push({
              id: act.eventId || nextId('act'),
              stepId: act.stepId || '',
              kind: act.kind,
              icon: 'book',
              label: scrub(act.summary || 'Изучаю найденные материалы'),
              detail: items.length ? items.slice(0, 2).map((x) => scrub(x.host || x.title)).filter(Boolean).join(' · ') : '',
              status: 'done',
            });
          } else if (act.kind === 'page.read') {
            finishRunning('stage.updated', 'done');
            const label = scrub(act.summary || (
              Number.isInteger(act.payload?.completed) && Number.isInteger(act.payload?.total)
                ? `Изучаю найденные материалы (${act.payload.completed} из ${act.payload.total})`
                : 'Изучаю найденные материалы'
            ));
            const existingPage = t.activitySteps.find((s) => s.kind === 'page.read' && s.status === 'running');
            const done = (Number.isInteger(act.payload?.total) && act.payload.completed >= act.payload.total)
              || Boolean(act.payload?.title);
            if (existingPage) {
              existingPage.label = label;
              if (done) existingPage.status = 'done';
            } else {
              t.activitySteps.push({
                id: act.eventId || nextId('act'),
                stepId: act.stepId || '',
                kind: 'page.read',
                icon: 'book',
                label,
                detail: act.payload?.host ? scrub(act.payload.host) : '',
                status: done ? 'done' : 'running',
              });
            }
          } else if (act.kind === 'images.ready') {
            const items = Array.isArray(act.payload?.items) ? act.payload.items : [];
            if (items.length) t.liveIllustrations = items.slice(0, 6);
            t.activitySteps.push({
              id: act.eventId || nextId('act'),
              kind: 'images.ready',
              icon: 'image',
              label: scrub(act.summary || 'Подбираю фотографии'),
              detail: '',
              status: 'done',
            });
          } else if (act.kind === 'artifact.ready') {
            finishRunning('tool.started', 'done');
            finishRunning('tool.verifying', 'done');
            t.activitySteps.push({
              id: act.eventId || nextId('act'),
              stepId: act.stepId || '',
              kind: 'artifact.ready',
              icon: 'file',
              label: scrub(act.summary || 'Документ готов'),
              detail: act.payload?.name ? scrub(act.payload.name) : '',
              status: 'done',
            });
          } else if (act.kind === 'approval.required') {
            finishRunning('stage.updated', 'done');
            t.activitySteps.push({
              id: act.eventId || nextId('act'),
              stepId: act.stepId || '',
              kind: 'approval.required',
              icon: 'shield',
              label: scrub(act.summary || 'Ожидаю подтверждения…'),
              detail: act.payload?.detail ? scrub(act.payload.detail) : '',
              status: 'waiting',
            });
          } else if (act.kind === 'tool.verifying') {
            finishRunning('approval.required', 'done');
            const existingVer = t.activitySteps.find((s) => s.kind === 'tool.verifying' && s.status === 'running');
            if (existingVer) {
              existingVer.label = scrub(act.summary || 'Проверяю результат…');
            } else {
              t.activitySteps.push({
                id: act.eventId || nextId('act'),
                stepId: act.stepId || '',
                kind: 'tool.verifying',
                icon: 'check',
                label: scrub(act.summary || 'Проверяю результат…'),
                detail: '',
                status: 'running',
              });
            }
          } else if (act.kind === 'tool.started') {
            finishRunning('stage.updated', 'done');
            t.activitySteps.push({
              id: act.eventId || nextId('act'),
              stepId: act.stepId || '',
              kind: 'tool.started',
              icon: act.payload?.icon || 'commands',
              label: scrub(act.summary || 'Выполняю шаг…'),
              detail: act.payload?.detail ? scrub(act.payload.detail) : '',
              status: 'running',
            });
          } else if (act.kind === 'tool.completed' || act.kind === 'tool.failed') {
            const nextStatus = act.kind === 'tool.failed' ? 'failed' : 'done';
            finishRunning('tool.verifying', nextStatus);
            finishRunning('approval.required', nextStatus === 'failed' ? 'cancelled' : 'done');
            const match = act.stepId ? t.activitySteps.find((s) => s.stepId === act.stepId && (s.kind === 'tool.started' || s.kind === 'search.started' || s.kind === 'page.read' || s.kind === 'memory.recalled')) : null;
            if (match) {
              match.status = nextStatus;
              if (act.summary) match.label = scrub(act.summary);
            } else {
              finishRunning('tool.started', nextStatus);
            }
          } else if (act.kind === 'answer.delta') {
            finishRunning('stage.updated', 'done');
            finishRunning('tool.verifying', 'done');
          } else if (act.kind === 'task.completed' || act.kind === 'task.failed' || act.kind === 'task.cancelled') {
            finishRunning(null, act.kind === 'task.cancelled' ? 'cancelled' : (act.kind === 'task.failed' ? 'failed' : 'done'));
          }
          if (t.activitySteps.length > 24) t.activitySteps = t.activitySteps.slice(-24);
          if (isCurrentChat) notify();
          break;
        }
        case 'status': {
          if (ev.status === 'running' && Number.isInteger(ev.step) && ev.step > 0) {
            const action = chatTurn?.actions.find((a) => a.step === ev.step && a.status === 'pending');
            if (action) action.status = 'running';
          }
          break;
        }
        case 'quick_rearm_approval':
          if (state.approvals.view && state.approvals.view.id) showApprovalById(state.approvals.view.id);
          break;
        case 'quick_open_chat':
          (async () => {
            if (ev.workspaceId && ev.workspaceId !== state.currentWorkspaceId) await selectWorkspace(ev.workspaceId);
            if (ev.chatId) await selectChat(ev.chatId, { force: true });
            setRoute('chat');
          })();
          break;
        case 'quick_user': {
          const quickAt = Date.now();
          state.lastUserPhrase = String(ev.text || '').trim();
          state.feedItems = [...state.feedItems, { id: nextId('u'), kind: 'user', at: quickAt, text: String(ev.text || ''), files: [] }];
          recordUserTime(state.activeChatId, String(ev.text || ''), quickAt);
          ensureActiveTurn();
          break;
        }
        case 'text': {
          const t = ensureTurnForChat(eventChatKey);
          if (ev.runId && !t.runId) {
            t.runId = String(ev.runId);
            bindRunToChat(ev.runId, eventChatKey);
          }
          t.text += String(ev.delta || '');
          if (isCurrentChat) notify();
          break;
        }
        case 'hands':
          state.handsActive = ev.active === true;
          notify(true);
          break;
        case 'notice':
          appendNotice(ev.message || '');
          break;
        case 'tool_start':
        case 'approval_request': {
          const t = ensureTurnForChat(eventChatKey);
          if (ev.runId && !t.runId) {
            t.runId = String(ev.runId);
            bindRunToChat(ev.runId, eventChatKey);
          }
          handleToolEvent(ev, t);
          if (ev.type === 'approval_request') pushApproval(ev);
          if (isCurrentChat) notify();
          break;
        }
        case 'tool_result': {
          const t = ensureTurnForChat(eventChatKey);
          handleToolEvent(ev, t);
          dropApproval(ev.id);
          if (isCurrentChat) notify();
          break;
        }
        case 'tool_progress': {
          const action = chatTurn?.actionsMap.get(ev.id);
          if (action?.tool === 'web_research' && action.status === 'running' && Number.isInteger(ev.total)
              && Number.isInteger(ev.completed) && ev.total > 0 && ev.completed >= 0 && ev.completed <= ev.total) {
            action.progress = { completed: ev.completed, total: ev.total };
            if (isCurrentChat) notify();
          }
          break;
        }
        case 'error':
          if (isCurrentChat) appendError(ev.message, ev.message);
          break;
        case 'limit_pause': {
          const what = { week: 'Недельный лимит', day: 'Дневной лимит' }[ev.window] || 'Лимит на 5 часов';
          state.limitBanner = `${what} исчерпан. Продолжится автоматически позже.`;
          notify(true);
          break;
        }
        case 'limit_resume':
          state.limitBanner = '';
          notify(true);
          break;
        case 'task': {
          if (ev.workspaceId && ev.workspaceId !== state.currentWorkspaceId) break;
          if (/^на паузе: аварийный стоп/i.test(String(ev.message || ''))) state.stopped = true;
          const summary = cleanSummary(ev.message);
          if (ev.final && typeof ev.summary === 'string' && ev.summary.trim()) {
            state.feedItems = [...state.feedItems, { id: nextId('a'), kind: 'assistant', text: ev.summary, actions: [], sources: [], detailsOpen: false }];
          } else if (summary) {
            appendNotice(`Задача «${scrub(ev.title || 'без названия')}»: ${summary}`);
          }
          refreshAttention();
          break;
        }
        case 'done': {
          if (ev.runId) markRunClosed(ev.runId);
          const cancelled = ev.cancelled === true || ev.status === 'cancelled';
          const artifacts = Array.isArray(ev.artifacts) ? ev.artifacts : [];
          const clarification = Array.isArray(ev.clarification) ? ev.clarification : [];
          const partial = Array.isArray(ev.partial) ? ev.partial : [];
          const illustrations = Array.isArray(ev.illustrations) ? ev.illustrations : [];
          const blocks = Array.isArray(ev.blocks) ? ev.blocks : [];
          if (isCurrentChat) {
            if (typeof ev.replyText === 'string') ensureActiveTurn().text = ev.replyText;
            if (artifacts.length || clarification.length || partial.length || illustrations.length || blocks.length) ensureActiveTurn();
            finalizeActiveTurn({ cancelled, status: partial.length ? 'partial' : ev.status, searchSources: ev.searchSources, artifacts, clarification, partial, illustrations, blocks });
          } else {
            activeTurnsByChat.delete(eventChatKey);
          }
          clearApprovalsForChat(ev.runId);
          refreshChats().catch(() => {});
          break;
        }
        default:
          break;
      }
      if (tracker && isCurrentChat) tracker.handle(ev);
    }

    function onDictationEvent(ev) {
      if (!ev || typeof ev !== 'object') return;
      if (ev.type === 'mode') {
        if (typeof ev.mode === 'string') state.dictation.mode = ev.mode;
        if (typeof ev.full === 'boolean') state.dictation.full = ev.full;
        if (typeof ev.recording === 'boolean') state.dictation.recording = ev.recording;
        if (typeof ev.hotkeyOk === 'boolean') state.dictation.hotkeyOk = ev.hotkeyOk;
        if (tracker && typeof tracker.setListening === 'function') tracker.setListening(state.dictation.recording);
        if (typeof ev.reply === 'string' && ev.reply.trim()) toast(ev.reply.trim());
        notify(true);
      } else if (ev.type === 'state') {
        if (ev.state === 'listening') state.dictation.error = '';
        if (typeof ev.mode === 'string') state.dictation.mode = ev.mode;
        if (typeof ev.full === 'boolean') state.dictation.full = ev.full;
        if (typeof ev.recording === 'boolean') state.dictation.recording = ev.recording;
        else if (ev.state === 'listening' || ev.state === 'stopped') state.dictation.recording = ev.state === 'listening';
        if (tracker && typeof tracker.setListening === 'function') tracker.setListening(state.dictation.recording);
        notify(true);
      } else if (ev.type === 'level') {
        state.dictation.level = Math.max(0, Math.min(1, Number(ev.level) || 0));
        notify();
      } else if (ev.type === 'text') {
        const chunk = String(ev.text || '').trim();
        if (!chunk) return;
        state.currentDraftText = state.currentDraftText ? `${state.currentDraftText.replace(/\s+$/, '')} ${chunk}` : chunk;
        saveCurrentDraft();
        notify(true);
      } else if (ev.type === 'wake') {
        const cmd = String(ev.command || '').trim();
        state.dictation.lastWake = cmd;
        if (!cmd) {
          toast('Слушаю. Скажите команду после имени.');
          notify(true);
          return;
        }
        if (state.trackerBusy || state.sendingLock) {
          toast('Нокс занят — голосовая команда не отправлена', 'error');
          notify(true);
          return;
        }
        state.currentDraftText = cmd;
        saveCurrentDraft();
        sendChatMessage(cmd, state.currentDraftFiles);
      } else if (ev.type === 'fallback') {
        if (ev.message) toast(ev.message);
      } else if (ev.type === 'error') {
        state.dictation.recording = false;
        state.dictation.error = String(ev.message || 'Голосовой ввод не запустился');
        if (tracker && typeof tracker.setListening === 'function') tracker.setListening(false);
        if (ev.message) toast(ev.message, 'error');
        notify(true);
      }
    }

    // ── Загрузка и синхронизация с IPC ───────────────────────────
    async function loadInitial() {
      syncHistoryViewport();
      const kind = await bridge.ensureBridge();
      state.link = kind;
      await Promise.allSettled([
        refreshCoreState(),
        refreshSettings(),
        refreshWorkspaces(),
        refreshChats(),
        refreshAccount(),
        refreshDictation(),
        refreshAttention(),
        refreshPendingApprovals(),
      ]);
      await loadChatHistory();
      notify(true);
    }

    async function refreshPendingApprovals() {
      if (!bridge.has('listApprovals')) return;
      try {
        const list = await bridge.call('listApprovals');
        if (!Array.isArray(list)) return;
        for (const item of list) {
          if (item && item.id) pushApproval({ type: 'approval_request', ...item });
        }
      } catch { /* ignore */ }
    }

    async function refreshCoreState() {
      if (!bridge.has('getState')) return;
      try {
        const st = await bridge.call('getState');
        if (st && typeof st === 'object') {
          if (MODE_NAMES[st.mode]) state.mode = st.mode;
          state.hasKey = Boolean(st.hasKey);
          state.stopped = Boolean(st.stopped);
          notify();
        }
      } catch {
        state.link = 'none';
        notify();
      }
    }

    async function refreshSettings() {
      if (!bridge.has('getSettings')) return;
      try {
        const s = await bridge.call('getSettings');
        if (s && typeof s === 'object') {
          state.settings = { ...state.settings, ...s };
          if (TIER_NAMES[s.modelTier]) state.tier = s.modelTier;
          if (THINKING_NAMES[s.thinking]) state.thinking = s.thinking;
          if (s.replyStyle) state.replyStyle = s.replyStyle;
          if (document.documentElement) document.documentElement.dataset.animations = s.motion === false ? 'off' : 'on';
          notify();
        }
      } catch { /* ignore */ }
    }

    let accountRefreshId = 0;
    async function refreshAccount() {
      const id = ++accountRefreshId;
      try {
        const st = bridge.has('accountState') ? await bridge.call('accountState') : { enabled: false };
        if (id === accountRefreshId && st && typeof st === 'object') {
          state.account = st;
          notify();
        }
      } catch {
        if (id === accountRefreshId) {
          state.account = { enabled: true, offline: true };
          notify();
        }
      }
    }

    async function refreshWorkspaces() {
      if (!bridge.has('workspacesList')) return;
      try {
        const data = await bridge.call('workspacesList');
        if (data && data.ok !== false && Array.isArray(data.spaces)) {
          state.workspaces = data.spaces;
          state.currentWorkspaceId = data.selected || 'default';
        }
      } catch { /* ignore */ }
    }

    async function refreshChats(silent = false) {
      if (!bridge.has('chatList')) return;
      try {
        const data = await bridge.call('chatList');
        if (data && Array.isArray(data.chats)) {
          state.chats = data.chats;
          if (data.activeId) state.activeChatId = data.activeId;
          if (!silent) notify();
        }
      } catch { /* ignore */ }
    }

    async function refreshDictation() {
      if (!bridge.has('dictationState')) return;
      try {
        const r = await bridge.call('dictationState');
        if (r && r.ok !== false) {
          state.dictation.hotkeyOk = r.hotkeyOk !== false;
          state.dictation.mode = r.mode || 'listening';
          state.dictation.full = r.full === true;
          state.dictation.recording = r.recording === true;
        }
      } catch { /* ignore */ }
    }

    async function refreshAttention() {
      if (!bridge.has('tasksAttention')) return;
      try {
        const rows = await bridge.call('tasksAttention');
        state.attentionTasks = Array.isArray(rows) ? rows : [];
      } catch { state.attentionTasks = []; }
    }

    let histSeq = 0;
    async function loadChatHistory() {
      if (!bridge.has('chatHistory')) {
        state.feedItems = [];
        notify(true);
        return;
      }
      const mySeq = ++histSeq;
      const chatId = state.activeChatId || '__default__';
      state.historyLoading = true;
      notify();
      try {
        const rows = await bridge.call('chatHistory');
        if (mySeq !== histSeq) return;
        const arr = Array.isArray(rows) ? rows : [];
        state.activeTurn = activeTurnsByChat.get(chatId) || null;
        state.lastUserPhrase = '';
        let prevUserPhrase = '';
        let pendingNotes = [];
        const mapped = [];
        const flushOrphanNotes = () => {
          if (!pendingNotes.length) return;
          const tail = pendingNotes.at(-1);
          const rest = pendingNotes.slice(0, -1);
          pendingNotes = [];
          mapped.push({
            id: nextId('a'),
            kind: 'assistant',
            userPhrase: prevUserPhrase,
            text: tail,
            progressNotes: rest,
            actions: [],
            sources: [],
            searchSources: [],
            artifacts: [],
            clarification: [],
            partial: [],
            detailsOpen: false,
            savedCommandId: null,
            savedCommandName: '',
            savedCommandError: '',
            savingCommand: false,
          });
        };
        for (let i = 0; i < arr.length; i += 1) {
          const m = arr[i];
          if (m.role === 'user') {
            flushOrphanNotes();
            const parsed = parseUserHistory(m.text);
            prevUserPhrase = String(parsed.text || '').trim();
            mapped.push({ id: nextId('u'), kind: 'user', text: parsed.text, files: parsed.names.map((n) => ({ name: n })) });
            continue;
          }
          const txt = String(m.text || '').trim();
          const nextRow = arr[i + 1];
          const hasFollowingAssistant = Boolean(nextRow && nextRow.role === 'assistant');
          if ((m.intermediate === true || hasFollowingAssistant) && txt && !(m.artifacts?.length || m.clarification?.length || m.partial?.length || m.searchSources?.length || m.illustrations?.length || m.blocks?.length)) {
            pendingNotes.push(txt);
            continue;
          }
          const notes = pendingNotes.slice();
          pendingNotes = [];
          mapped.push({
            id: nextId('a'),
            kind: 'assistant',
            userPhrase: prevUserPhrase,
            text: String(m.text || ''),
            progressNotes: notes,
            activitySteps: Array.isArray(m.activitySteps) ? m.activitySteps : [],
            workElapsedMs: Number.isFinite(m.workElapsedMs) ? m.workElapsedMs : undefined,
            actions: [],
            sources: [],
            searchSources: Array.isArray(m.searchSources) ? m.searchSources : [],
            illustrations: Array.isArray(m.illustrations) ? m.illustrations : [],
            blocks: Array.isArray(m.blocks) ? m.blocks : [],
            artifacts: Array.isArray(m.artifacts) ? m.artifacts : [],
            clarification: Array.isArray(m.clarification) ? m.clarification : [],
            partial: Array.isArray(m.partial) ? m.partial : [],
            detailsOpen: false,
            savedCommandId: null,
            savedCommandName: '',
            savedCommandError: '',
            savingCommand: false,
          });
        }
        flushOrphanNotes();
        state.feedItems = time.withTurnTimes(mapped, messageTimes.get(chatId));
      } catch (err) {
        if (mySeq === histSeq) toast(`История не загрузилась: ${bridge.errText(err)}`, 'error');
      } finally {
        if (mySeq === histSeq) {
          state.historyLoading = false;
          notify(true);
        }
      }
    }

    // ── Действия чата, режима агента и сохранения команд ──────────
    function toggleAgentMode(force) {
      const next = typeof force === 'boolean' ? force : !state.agentMode;
      if (state.agentMode === next) return next;
      state.agentMode = next;
      notify(true);
      return next;
    }

    function openSavedCommand(id) {
      if (!id) return false;
      state.pendingCommandId = String(id);
      setRoute('commands');
      return true;
    }

    function consumePendingCommandId() {
      const id = state.pendingCommandId;
      state.pendingCommandId = null;
      return id || null;
    }

    async function saveTurnAsCommand(turnId) {
      const idx = state.feedItems.findIndex((x) => x && x.id === turnId && x.kind === 'assistant');
      if (idx < 0) return { ok: false, reason: 'Ответ не найден' };
      const item = state.feedItems[idx];
      if (item.savedCommandId) {
        return { ok: true, id: item.savedCommandId, alreadySaved: true };
      }
      if (item.savingCommand) {
        return { ok: false, reason: 'Уже сохраняем' };
      }

      const patchItem = (patch) => {
        const curIdx = state.feedItems.findIndex((x) => x && x.id === turnId && x.kind === 'assistant');
        if (curIdx < 0) return;
        const copy = state.feedItems.slice();
        copy[curIdx] = { ...copy[curIdx], ...patch };
        state.feedItems = copy;
      };

      let phrase = String(item.userPhrase || '').trim();
      if (!phrase) {
        for (let i = idx - 1; i >= 0; i--) {
          const prev = state.feedItems[i];
          if (prev && prev.kind === 'user' && prev.text) {
            phrase = String(prev.text).trim();
            break;
          }
        }
      }

      patchItem({ savingCommand: true, savedCommandError: '' });
      notify(true);

      let existingCommands = [];
      if (bridge && bridge.has('listCommands')) {
        try {
          const listRes = await bridge.call('listCommands');
          existingCommands = Array.isArray(listRes)
            ? listRes
            : (listRes && Array.isArray(listRes.commands) ? listRes.commands : []);
        } catch { existingCommands = []; }
      }

      let draftRes;
      try {
        if (bridge && bridge.has('draftCommandFromTurn')) {
          draftRes = await bridge.call('draftCommandFromTurn', {
            phrase,
            actions: item.actions || [],
            existingCommands,
          });
        } else {
          draftRes = buildClientCommandDraft(phrase, item.actions || [], existingCommands);
        }
      } catch (err) {
        draftRes = { ok: false, reason: bridge ? bridge.errText(err) : String(err && err.message || err) };
      }

      if (!draftRes || draftRes.ok === false || !draftRes.draft) {
        const reason = (draftRes && (draftRes.reason || draftRes.error)) || 'Не удалось собрать команду';
        patchItem({ savingCommand: false, savedCommandError: reason });
        toast(reason, 'error');
        notify(true);
        return { ok: false, reason };
      }

      if (!bridge || !bridge.has('saveCommand')) {
        const reason = 'Сохранение команд недоступно';
        patchItem({ savingCommand: false, savedCommandError: reason });
        toast(reason, 'error');
        notify(true);
        return { ok: false, reason };
      }

      let saved;
      try {
        saved = await bridge.call('saveCommand', draftRes.draft);
      } catch (err) {
        saved = { ok: false, error: bridge.errText(err) };
      }

      if (!saved || saved.ok === false) {
        const reason = (saved && (saved.error || saved.reason)) || 'Команда не сохранилась';
        patchItem({ savingCommand: false, savedCommandError: reason });
        toast(reason, 'error');
        notify(true);
        return { ok: false, reason };
      }

      const cmd = saved.command || draftRes.draft;
      const savedId = String(cmd.id || saved.id || draftRes.draft.name);
      const savedName = String(cmd.name || draftRes.draft.name || '');
      patchItem({
        savingCommand: false,
        savedCommandId: savedId,
        savedCommandName: savedName,
        savedCommandError: '',
      });
      toast(`Команда «${savedName || 'Новая команда'}» сохранена`);
      notify(true);
      return { ok: true, id: savedId, command: cmd };
    }

    async function sendChatMessage(rawText, rawFiles = state.currentDraftFiles) {
      if (state.sendingLock) return { ok: false, reason: 'busy' };
      const text = String(rawText || '').trim();
      const files = Array.isArray(rawFiles) ? rawFiles.slice() : [];
      if (!text && !files.length) return { ok: false, reason: 'empty' };

      if (state.trackerBusy) {
        if (files.length || !bridge.has('side')) return { ok: false, reason: 'busy' };
        state.sendingLock = true;
        notify(true);
        let result;
        try {
          result = await bridge.call('side', text);
        } catch {
          result = null;
        } finally {
          state.sendingLock = false;
          notify();
        }
        const reply = typeof result?.reply === 'string' ? result.reply.trim() : '';
        if (!result?.side || !reply) return { ok: false, reason: 'busy' };
        const at = Date.now();
        state.currentDraftText = '';
        state.currentDraftFiles = [];
        saveCurrentDraft();
        state.feedItems = [...state.feedItems,
          { id: nextId('u'), kind: 'user', at, text, files: [] },
          { id: nextId('a'), kind: 'assistant', at, userPhrase: text, text: scrub(reply), actions: [], sources: [], detailsOpen: false },
        ];
        recordUserTime(state.activeChatId, text, at);
        recordReplyTime(state.activeChatId, at);
        notify(true);
        return { ok: true, side: true, reply };
      }

      const sendText = text || 'Посмотри приложенные файлы.';
      state.sendingLock = true;
      state.lastSentPayload = { text: sendText, files: files.map((f) => ({ ...f })) };
      state.lastUserPhrase = text;

      // Сразу отображаем реплику и очищаем текущий черновик (без дублей).
      const sentAt = Date.now();
      const userItemId = nextId('u');
      state.feedItems = [...state.feedItems, {
        id: userItemId,
        kind: 'user',
        at: sentAt,
        text: sendText,
        files: files.map((f) => ({ name: f.name, path: f.path, size: f.size })),
      }];
      recordUserTime(state.activeChatId, sendText, sentAt);
      state.currentDraftText = '';
      state.currentDraftFiles = [];
      saveCurrentDraft();
      ensureActiveTurn();
      if (tracker) tracker.markSent();
      notify(true);

      let result;
      try {
        const filePaths = files.map((f) => f.path);
        result = state.agentMode
          ? await bridge.call('send', sendText, filePaths, { agentMode: true })
          : await bridge.call('send', sendText, filePaths);
      } catch (err) {
        result = { ok: false, error: bridge.errText(err) };
      } finally {
        state.sendingLock = false;
      }

      if (result && result.ok === false) {
        if (tracker) tracker.reset();
        finalizeActiveTurn({ status: 'failed' });
        state.feedItems = state.feedItems.filter((item) => item.id !== userItemId);
        state.currentDraftText = String(rawText || '');
        state.currentDraftFiles = files.map((file) => ({ ...file }));
        saveCurrentDraft();
        appendError(result.error || 'Не удалось отправить сообщение', result.error || '');
      }
      await refreshChats();
      notify(true);
      return result || { ok: true };
    }

    async function stopRun() {
      if (state.activeTurn?.runId) markRunClosed(state.activeTurn.runId);
      activeTurnsByChat.delete(currentChatKey());
      try { await bridge.call('stop'); } catch (err) { toast(`Не удалось остановить: ${bridge.errText(err)}`, 'error'); }
      if (tracker) tracker.reset();
      notify(true);
    }

    let switchingChat = false;
    function syncChatListFromResponse(res) {
      if (res && Array.isArray(res.chats)) state.chats = res.chats;
      if (res && res.activeId) state.activeChatId = res.activeId;
    }

    async function createNewChat() {
      if (state.trackerBusy || state.sendingLock || switchingChat) {
        if (!switchingChat) toast('Дождитесь окончания или остановите текущий ход');
        return false;
      }
      switchingChat = true;
      saveCurrentDraft();
      state.activeTurn = null;
      state.feedItems = [];
      try {
        const res = await bridge.call('chatNew');
        if (res && res.ok === false) { toast(res.error || 'Не удалось создать чат', 'error'); return false; }
        syncChatListFromResponse(res);
        await refreshChats(true);
        restoreDraftFor(state.activeChatId);
        await loadChatHistory();
        setRoute('chat');
        return true;
      } catch (err) {
        toast(`Не удалось создать чат: ${bridge.errText(err)}`, 'error');
        return false;
      } finally {
        switchingChat = false;
      }
    }

    async function selectChat(chatId, { force = false } = {}) {
      if (!chatId || (!force && chatId === state.activeChatId)) return true;
      if (state.trackerBusy || state.sendingLock || switchingChat) {
        if (!switchingChat) toast('Остановите текущий ход перед сменой чата');
        return false;
      }
      switchingChat = true;
      saveCurrentDraft();
      state.activeTurn = null;
      state.feedItems = [];
      try {
        const res = await bridge.call('chatSelect', chatId);
        if (res && res.ok === false) { toast(res.error || 'Чат не открылся', 'error'); return false; }
        syncChatListFromResponse(res);
        await refreshChats(true);
        restoreDraftFor(state.activeChatId);
        await loadChatHistory();
        setRoute('chat');
        return true;
      } catch (err) {
        toast(`Чат не открылся: ${bridge.errText(err)}`, 'error');
        return false;
      } finally {
        switchingChat = false;
      }
    }

    async function closeChat(chatId) {
      if (state.trackerBusy || state.sendingLock || switchingChat) {
        if (!switchingChat) toast('Сначала остановите текущий ход');
        return false;
      }
      switchingChat = true;
      try {
        const res = await bridge.call('chatClose', chatId);
        if (res && res.ok === false) { toast(res.error || 'Не удалось закрыть чат', 'error'); return false; }
        state.drafts.delete(chatId);
        forgetMessageTimes(chatId);
        syncChatListFromResponse(res);
        await refreshChats(true);
        restoreDraftFor(state.activeChatId);
        await loadChatHistory();
        return true;
      } catch (err) {
        toast(`Не удалось закрыть чат: ${bridge.errText(err)}`, 'error');
        return false;
      } finally {
        switchingChat = false;
      }
    }

    async function clearActiveChat() {
      if (state.trackerBusy || state.sendingLock) {
        toast('Сначала остановите текущий ход');
        return false;
      }
      try {
        const res = await bridge.call('clearChat');
        if (res && res.ok === false) { toast(res.error || 'Не удалось очистить', 'error'); return false; }
        activeTurnsByChat.delete(currentChatKey());
        state.activeTurn = null;
        state.feedItems = [];
        state.lastUserPhrase = '';
        forgetMessageTimes(state.activeChatId);
        notify(true);
        toast('Чат очищен', 'ok');
        return true;
      } catch (err) {
        toast(`Не удалось очистить: ${bridge.errText(err)}`, 'error');
        return false;
      }
    }

    async function selectWorkspace(id) {
      if (state.trackerBusy || state.sendingLock) { toast('Остановите текущий ход'); return false; }
      saveCurrentDraft();
      try {
        const res = await bridge.call('workspacesSelect', id);
        if (res && res.ok === false) { toast(res.error || 'Пространство не открылось', 'error'); return false; }
        await refreshWorkspaces();
        await refreshChats(true);
        restoreDraftFor(state.activeChatId);
        await loadChatHistory();
        await refreshSettings();
        toast('Пространство переключено', 'ok');
        return true;
      } catch (err) {
        toast(`Пространство не открылось: ${bridge.errText(err)}`, 'error');
        return false;
      }
    }

    async function createWorkspace(name) {
      const clean = String(name || '').trim();
      if (!clean) return false;
      try {
        const res = await bridge.call('workspacesCreate', clean);
        if (!res || res.ok === false) { toast((res && res.error) || 'Не удалось создать', 'error'); return false; }
        await refreshWorkspaces();
        if (res.space && res.space.id) await selectWorkspace(res.space.id);
        return true;
      } catch (err) {
        toast(`Ошибка создания: ${bridge.errText(err)}`, 'error');
        return false;
      }
    }

    async function setMode(mode) {
      try {
        const r = await bridge.call('setMode', mode);
        if (r && r.ok !== false && MODE_NAMES[r.mode || mode]) {
          state.mode = r.mode || mode;
          notify(true);
          return true;
        }
      } catch (err) { toast(bridge.errText(err), 'error'); }
      return false;
    }

    async function setTier(tier) {
      try {
        const r = await bridge.call('setModelTier', tier);
        if (r && r.ok !== false) { state.tier = r.tier || tier; state.settings.modelTier = state.tier; notify(true); return true; }
      } catch (err) { toast(bridge.errText(err), 'error'); }
      return false;
    }

    async function setThinking(level) {
      try {
        const r = await bridge.call('setThinking', level);
        if (r && r.ok !== false) { state.thinking = r.level || level; state.settings.thinking = state.thinking; notify(true); return true; }
      } catch (err) { toast(bridge.errText(err), 'error'); }
      return false;
    }

    async function setSetting(key, value) {
      const prev = state.settings[key];
      state.settings[key] = value;
      if (key === 'motion' && typeof document !== 'undefined') {
        document.documentElement.dataset.animations = value ? 'on' : 'off';
        try { if (storage) storage.setItem('aether.motion', value ? 'on' : 'off'); } catch { /* ignore */ }
      }
      notify(true);
      try {
        const r = await bridge.call('setSetting', key, value);
        if (r && r.ok === false) throw new Error(r.error || 'отклонено');
        if (r && r.value !== undefined && key === 'wakeWords') {
          state.settings[key] = r.value;
          notify(true);
        }
        return true;
      } catch (err) {
        state.settings[key] = prev;
        if (key === 'motion' && typeof document !== 'undefined') {
          document.documentElement.dataset.animations = prev ? 'on' : 'off';
          try { if (storage) storage.setItem('aether.motion', prev ? 'on' : 'off'); } catch { /* ignore */ }
        }
        notify(true);
        toast(`Настройка не сохранилась: ${bridge.errText(err)}`, 'error');
        return false;
      }
    }

    async function toggleDictation() {
      if (state.settings.dictation !== true) {
        toast('Сначала включите диктовку в Настройках');
        return;
      }
      try {
        if (state.dictation.recording && !state.dictation.error) {
          await bridge.call('dictationStop');
        } else {
          const result = await bridge.call('dictationStart');
          if (result?.ok === false) onDictationEvent({ type: 'error', message: 'Не удалось включить голосовой ввод' });
        }
      } catch (err) {
        toast(`Микрофон: ${bridge.errText(err)}`, 'error');
      }
    }

    async function cycleDictationMode() {
      if (state.settings.dictation !== true) { toast('Включите диктовку в Настройках'); return; }
      const order = ['listening', 'quiet', 'off'];
      const next = state.dictation.recording ? order[(order.indexOf(state.dictation.mode) + 1) % order.length] : 'listening';
      try {
        const r = await bridge.call('dictationMode', next);
        if (r && r.ok !== false) onDictationEvent({ type: 'mode', ...r });
      } catch (err) { toast(`Микрофон: ${bridge.errText(err)}`, 'error'); }
    }

    return {
      ROUTES,
      MODE_NAMES,
      TIER_NAMES,
      THINKING_NAMES,
      ROUTE_LABELS,
      state,
      subscribe,
      notify,
      toast,
      announce,
      setRoute,
      toggleHistory,
      syncHistoryViewport,
      setDraftText,
      addDraftFiles,
      removeDraftFile,
      toggleTurnDetails,
      isEmptyChat: () => isEmptyChatState(state),
      getLiveWorkText: () => {
        const actions = state.activeTurn?.actions || [];
        const action = actions.at(-1);
        return formatLiveWorkSummary({
          trackerState: state.trackerState,
          note: state.trackerNote,
          currentAction: action && { tool: action.tool, title: action.title, target: action.target, status: action.status, progress: action.progress },
          pendingApprovalCount: state.approvals.queue.length,
          sourceCount: state.activeTurn?.sources?.length || 0,
          hasActions: actions.length > 0,
        });
      },
      getOrbEffectiveState,
      onAgentEvent,
      onDictationEvent,
      loadInitial,
      refreshCoreState,
      refreshSettings,
      refreshWorkspaces,
      refreshChats,
      refreshAccount,
      refreshDictation,
      refreshAttention,
      loadChatHistory,
      sendChatMessage,
      stopRun,
      toggleAgentMode,
      saveTurnAsCommand,
      openSavedCommand,
      consumePendingCommandId,
      createNewChat,
      selectChat,
      closeChat,
      clearActiveChat,
      selectWorkspace,
      createWorkspace,
      setMode,
      setTier,
      setThinking,
      setSetting,
      toggleDictation,
      cycleDictationMode,
      openSpecificApproval,
      respondApproval,
      answerApprovalById,
      showApprovalById,
    };
  }

  const exported = {
    ROUTES,
    MODE_NAMES,
    TIER_NAMES,
    THINKING_NAMES,
    ROUTE_LABELS,
    APPROVAL_ARM_MS,
    parseUserHistory,
    isEmptyChatState,
    formatLiveWorkSummary,
    buildClientCommandDraft,
    createStore,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  root.NoxAetherStore = exported;
})(typeof window !== 'undefined' ? window : globalThis);
