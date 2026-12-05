/* Раздел «Редактор команд» Nox Aether (Фаза 2):
 * - Дерево команд и вложенных шагов (40px строки, отступ 24px/уровень, перетаскивание и смена родителя);
 * - Голосовая запись шага на микрофон строки (через существующее распознавание Windows, без выдуманных шагов);
 * - Создание команды: «Скажите / Напишите / Опишите словами» (3 шага: 1 Описание -> 2 Проверка -> 3 Готово);
 * - Паки команд в один клик и журнал запусков (успех / частично / отказ + длительность). */
(() => {
  'use strict';

  const STEP_TYPES = [
    { type: 'url_open', tool: 'url_open', label: 'Открыть вкладку / сайт', icon: 'globe', argKey: 'url', placeholder: 'https://youtube.com' },
    { type: 'ram_trim', tool: 'ram_trim', label: 'Очистить оперативную память', icon: 'sparkles', argKey: '', placeholder: '' },
    { type: 'youtube', tool: 'youtube_play', label: 'Включить музыку / YouTube', icon: 'music', argKey: 'query', placeholder: 'moonlight или название трека' },
    { type: 'media', tool: 'media_control', label: 'Управление плеером', icon: 'play', argKey: 'action', placeholder: 'toggle' },
    { type: 'app_start', tool: 'app_open', label: 'Запуск программы', icon: 'terminal', argKey: 'name', placeholder: 'OBS Studio, chrome, notepad…' },
    { type: 'hotkey', tool: 'ui_keys', label: 'Сочетание клавиш', icon: 'keyboard', argKey: 'keys', placeholder: 'Ctrl+Shift+S, Alt+Tab…' },
    { type: 'volume', tool: 'volume_set', label: 'Громкость звука', icon: 'volume', argKey: 'percent', placeholder: '0–100' },
    { type: 'type_text', tool: 'ui_type', label: 'Ввод текста', icon: 'pencil', argKey: 'text', placeholder: 'Текст для ввода' },
    { type: 'click', tool: 'ui_click', label: 'Клик по элементу', icon: 'mousePointer', argKey: 'target', placeholder: 'Кнопка «Отправить» или координаты' },
    { type: 'wait', tool: 'wait', label: 'Пауза', icon: 'clock', argKey: 'ms', placeholder: 'Миллисекунд, например 1000' },
    { type: 'ai', tool: 'speak', label: 'Сказать / Ответ', icon: 'chat', argKey: 'text', placeholder: 'Что сказать или выполнить' },
  ];

  const STEP_TYPE_META = Object.fromEntries(STEP_TYPES.map((t) => [t.type, t]));

  function cloneJson(val, fallback) {
    try {
      return JSON.parse(JSON.stringify(val));
    } catch {
      return fallback;
    }
  }

  function spanText(text) {
    const el = document.createElement('span');
    el.textContent = String(text || '');
    return el;
  }

  function emitCommandsUpdated() {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('nox:commands-updated'));
    }
  }

  function createCommandsView({ store, bridge }) {
    const ui = window.JarvisUI || {};
    const { icon } = window.NoxAetherIcons;
    const scrub = typeof ui.scrub === 'function' ? ui.scrub : (s) => String(s || '');
    const toolTitle = typeof ui.toolTitle === 'function' ? ui.toolTitle : (t) => String(t || 'Шаг');
    const argsBrief = typeof ui.argsBrief === 'function' ? ui.argsBrief : () => '';
    const rawCs = window.CmdSteps || {};
    const TOOL_TO_TYPE_FB = {
      app_open: 'app_start', url_open: 'url_open', ram_trim: 'ram_trim', youtube_play: 'youtube', media_control: 'media',
      ui_keys: 'hotkey', ui_click: 'click', desktop_click: 'click',
      volume_set: 'volume', ui_type: 'type_text', desktop_type: 'type_text', wait: 'wait', speak: 'ai', shell_run: 'shell',
    };
    const TYPE_TO_TOOL_FB = Object.fromEntries(STEP_TYPES.map((s) => [s.type, s.tool]));
    const normTreeFb = (steps, depth = 0) => (Array.isArray(steps) ? steps : []).map((s, idx) => {
      if (!s || typeof s !== 'object') return null;
      const tool = s.tool || TYPE_TO_TOOL_FB[s.type] || 'wait';
      let type = s.type || TOOL_TO_TYPE_FB[tool] || 'wait';
      if (tool === 'url_open' && type === 'app_start') type = 'url_open';
      const args = s.args && typeof s.args === 'object' ? { ...s.args } : { ...(s.params || {}) };
      const params = s.params && typeof s.params === 'object' ? { ...s.params } : { ...args };
      return {
        ...s,
        id: s.id || `s-${depth}-${idx}`,
        type,
        tool,
        params,
        args,
        children: normTreeFb(s.children, depth + 1),
      };
    }).filter(Boolean);
    // Пауза живёт по контракту инструмента wait: миллисекунды в ms (0…10000), секунд нет.
    // Запасные копии нужны, если чистый модуль cmd-steps.js не загрузился.
    const FB_WAIT_MAX_MS = 10000;
    const fbWaitMsFromSeconds = (value) => {
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds <= 0) return 0;
      return Math.min(FB_WAIT_MAX_MS, Math.round(seconds * 1000));
    };
    const fbMigrateWaitParams = (params) => {
      if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
      if (!Object.prototype.hasOwnProperty.call(params, 'seconds')) return null;
      const { seconds, ...rest } = params;
      const explicitMs = Number(rest.ms);
      const ms = rest.ms !== undefined && Number.isFinite(explicitMs) ? explicitMs : fbWaitMsFromSeconds(seconds);
      return { ...rest, ms };
    };
    const fbWaitStepArgs = (type, tool, params, args) => {
      if (type !== 'wait' && tool !== 'wait') return { params, args };
      let nextParams = fbMigrateWaitParams(params) || params;
      let nextArgs = fbMigrateWaitParams(args) || args;
      if (nextParams.ms === undefined && nextArgs.ms !== undefined) nextParams = { ...nextParams, ms: nextArgs.ms };
      if (nextArgs.ms === undefined && nextParams.ms !== undefined) nextArgs = { ...nextArgs, ms: nextParams.ms };
      return { params: nextParams, args: nextArgs };
    };
    const cmdSteps = {
      TOOL_TO_STEP_TYPE: rawCs.TOOL_TO_STEP_TYPE || TOOL_TO_TYPE_FB,
      WAIT_MAX_MS: rawCs.WAIT_MAX_MS || FB_WAIT_MAX_MS,
      defaultStepParams: rawCs.defaultStepParams || ((type, argKey = 'text') => (
        type === 'volume' ? { percent: 50 }
          : type === 'wait' ? { ms: 1000 }
            : type === 'hotkey' ? { keys: 'Ctrl+S' }
              : type === 'url_open' ? { url: 'https://www.google.com' }
                : type === 'ram_trim' ? {}
                  : type === 'media' ? { action: 'toggle' }
                    : { [argKey || 'text']: '' }
      )),
      migrateWaitParams: rawCs.migrateWaitParams || fbMigrateWaitParams,
      // Параметры паузы всегда в миллисекундах: params для редактора, args для runner.
      waitStepArgs: rawCs.waitStepArgs || fbWaitStepArgs,
      normalizeStepTree: rawCs.normalizeStepTree || normTreeFb,
      countTreeSteps: rawCs.countTreeSteps || ((arr) => (Array.isArray(arr) ? arr : []).reduce((n, s) => n + 1 + (s?.children ? normTreeFb(s.children).length : 0), 0)),
      groupCommands: rawCs.groupCommands || ((list) => [{ folder: null, title: 'Без папки', commands: Array.isArray(list) ? list : [] }]),
      foldersOf: rawCs.foldersOf || (() => []),
      flattenTreeForRender: rawCs.flattenTreeForRender || ((list, collapsed = new Set(), p = []) => {
        const out = [];
        (Array.isArray(list) ? list : []).forEach((node, i) => {
          const path = [...p, i];
          const ch = Array.isArray(node.children) ? node.children : [];
          out.push({ node, path, depth: p.length, hasChildren: ch.length > 0, collapsed: collapsed.has(node.id), labelIndex: `${i + 1}` });
          if (ch.length && !collapsed.has(node.id)) out.push(...cmdSteps.flattenTreeForRender(ch, collapsed, path));
        });
        return out;
      }),
      getNodeAtPath: rawCs.getNodeAtPath || ((list, path) => {
        let cur = null; let arr = Array.isArray(list) ? list : [];
        for (const i of path || []) { cur = arr[i]; if (!cur) return null; arr = cur.children || []; }
        return cur;
      }),
      insertTreeNode: rawCs.insertTreeNode || ((list, p, idx, node) => (!p || !p.length ? [...list.slice(0, idx), node, ...list.slice(idx)] : list)),
      updateTreeNode: rawCs.updateTreeNode || ((list) => list),
      deleteTreeNode: rawCs.deleteTreeNode || ((list, p) => (p && p.length === 1 ? list.filter((_, i) => i !== p[0]) : list)),
      moveTreeNode: rawCs.moveTreeNode || ((steps, path) => ({ steps, path })),
      indentTreeNode: rawCs.indentTreeNode || ((steps, path) => ({ steps, path })),
      outdentTreeNode: rawCs.outdentTreeNode || ((steps, path) => ({ steps, path })),
      moveTreeNodeTo: rawCs.moveTreeNodeTo || ((steps, fromPath) => ({ steps, path: fromPath })),
      describeSteps: rawCs.describeSteps || ((steps, titleFn, briefFn) => (Array.isArray(steps) ? steps : []).map((s, i) => `${i + 1}. ${titleFn(s.tool)}: ${briefFn(s.args)}`)),
      normalizeTriggersModel: rawCs.normalizeTriggersModel || ((tr, hk) => ({ hotkey: { enabled: Boolean(hk), key: hk || null }, schedule: { enabled: false }, event: { enabled: false }, ...(tr || {}) })),
      validateTriggersDraft: rawCs.validateTriggersDraft || (() => []),
      describeTriggerMethod: rawCs.describeTriggerMethod || ((kind, trigger) => ({ kind, title: kind, text: 'Не настроено', enabled: Boolean(trigger && trigger.enabled), active: Boolean(trigger && trigger.enabled) })),
      buildLaunchMatrix: rawCs.buildLaunchMatrix || ((commands) => ({ rows: (Array.isArray(commands) ? commands : []).map((cmd) => ({ ...cmd, activeCount: 0 })), summary: {} })),
      TRIGGER_EVENT_OPTIONS: rawCs.TRIGGER_EVENT_OPTIONS || [],
      TRIGGER_WEEKDAYS: rawCs.TRIGGER_WEEKDAYS || [],
      filterLaunchLog: rawCs.filterLaunchLog || (() => []),
    };

    const root = document.createElement('section');
    root.className = 'ae-page lx-cmd-page';
    root.id = 'aeCommandsView';
    root.hidden = true;
    root.setAttribute('aria-label', 'Редактор команд');

    // ── Состояние UI ─────────────────────────────────────────────
    let viewMode = 'tree'; // 'tree' | 'new' | 'packs' | 'launches'
    let newSubTab = 'describe'; // 'say' | 'write' | 'describe'
    let loaded = false;
    let dirtyReload = false;
    let commandsList = [];
    let packsList = [];
    let launchOverview = null;

    let searchQuery = '';
    let selectedKind = 'root'; // 'root' | 'folder' | 'command' | 'phrases' | 'step'
    let selectedCommandId = null;
    let selectedFolderKey = null;
    let selectedStepPath = null; // number[]
    let inspectorOpen = true;
    let seededCollapse = false;

    const collapsedFolders = new Set();
    const collapsedCommands = new Set();
    const collapsedStepIds = new Set();
    let rootCollapsed = false;

    let draft = null;
    let savedSnapshot = null;
    let dirty = false;
    let draftError = '';
    let quickAiText = '';
    let quickAiBusy = false;

    // Голосовая запись (строка или вкладка «Скажите»)
    let voiceTarget = null; // null | { mode: 'step', path } | { mode: 'say' }
    let voiceTranscript = '';
    let voiceBannerText = '';
    let voiceBannerIsError = false;

    // «Опишите словами» (шаги 1 -> 2 -> 3)
    let aiStep = 1; // 1 | 2 | 3
    let aiDescription = '';
    let aiBusy = false;
    let aiDraft = null; // { name, phrases, hotkey, confirm, program, steps: [{ step, checked }] }
    let aiMissing = [];
    let aiError = '';

    // Ручная новая команда («Напишите»)
    let writeDraft = null;
    let writeSelectedPath = null;

    // Фильтры журнала запусков
    let logFilterStatus = 'all';
    let logFilterTrigger = 'all';

    // Состояние перетаскивания
    let dragFromPath = null;

    // ── DOM каркас ───────────────────────────────────────────────
    const toolbar = document.createElement('div');
    toolbar.className = 'lx-cmd-toolbar';

    const seg = document.createElement('div');
    seg.className = 'lx-cmd-seg';
    seg.setAttribute('role', 'tablist');

    const segEditBtn = document.createElement('button');
    segEditBtn.type = 'button';
    segEditBtn.id = 'lxCmdTabEdit';
    segEditBtn.className = 'lx-cmd-seg-btn is-active';
    segEditBtn.textContent = 'Редактировать';
    segEditBtn.addEventListener('click', () => {
      viewMode = 'tree';
      renderView();
    });

    const segNewBtn = document.createElement('button');
    segNewBtn.type = 'button';
    segNewBtn.id = 'lxCmdTabNew';
    segNewBtn.className = 'lx-cmd-seg-btn';
    segNewBtn.textContent = 'Новая команда';
    segNewBtn.addEventListener('click', () => {
      viewMode = 'new';
      if (!writeDraft) resetWriteDraft();
      renderView();
    });

    seg.append(segEditBtn, segNewBtn);

    const toolsRight = document.createElement('div');
    toolsRight.className = 'lx-cmd-tools-right';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'lx-cmd-search-wrap';
    const searchIco = icon('search', 'lx-cmd-search-ico');
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.id = 'lxCmdSearch';
    searchInput.className = 'lx-cmd-search-input';
    searchInput.placeholder = 'Поиск..';
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      if (viewMode !== 'tree') viewMode = 'tree';
      renderBody();
    });
    searchWrap.append(searchIco, searchInput);

    function makeToolbarIcoBtn(id, iconName, title, onClick) {
      const b = document.createElement('button');
      b.type = 'button';
      b.id = id;
      b.className = 'lx-cmd-ico-btn';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.append(icon(iconName));
      b.addEventListener('click', onClick);
      return b;
    }

    const packsBtn = makeToolbarIcoBtn('lxCmdBtnPacks', 'archive', 'Готовые паки команд', async () => {
      viewMode = viewMode === 'packs' ? 'tree' : 'packs';
      if (viewMode === 'packs') await loadPacks();
      renderView();
    });

    const newFolderBtn = makeToolbarIcoBtn('lxCmdBtnFolder', 'folder', 'Назначить папку / Новая папка', () => {
      const name = (commandsList.length ? `Папка ${cmdSteps.foldersOf(commandsList).length + 1}` : 'Мои команды');
      if (draft) {
        draft.folder = draft.folder || name;
        inspectorOpen = true;
        markDirty();
        viewMode = 'tree';
        renderView();
      } else {
        openNewWriteCommand({ folder: name });
      }
    });

    const addStepBtn = makeToolbarIcoBtn('lxCmdBtnAddStep', 'file', 'Добавить шаг в команду', () => {
      if (!draft && commandsList.length) {
        selectCommandById(commandsList[0].id, false);
      }
      if (!draft) {
        openNewWriteCommand({});
        return;
      }
      const nextStep = makeDefaultStep('wait');
      if (selectedStepPath && selectedStepPath.length) {
        const parentPath = selectedStepPath.slice(0, -1);
        const insertAt = selectedStepPath[selectedStepPath.length - 1] + 1;
        draft.steps = cmdSteps.insertTreeNode(draft.steps, parentPath, insertAt, nextStep);
        selectedStepPath = [...parentPath, insertAt];
      } else {
        draft.steps = cmdSteps.insertTreeNode(draft.steps, [], draft.steps.length, nextStep);
        selectedStepPath = [draft.steps.length - 1];
      }
      selectedKind = 'step';
      collapsedCommands.delete(draft.id);
      inspectorOpen = true;
      viewMode = 'tree';
      markDirty();
      renderView();
    });

    const launchesBtn = makeToolbarIcoBtn('lxCmdBtnLaunches', 'link', 'Триггеры и журнал запусков', async () => {
      viewMode = viewMode === 'launches' ? 'tree' : 'launches';
      if (viewMode === 'launches') await loadLaunches();
      renderView();
    });

    let recordingActions = false;
    const recordBtn = makeToolbarIcoBtn('lxCmdBtnRecord', 'target', 'Записать действия мышью и клавишами', async () => {
      if (!bridge.has('recordStart') || !bridge.has('recordStop')) {
        store.toast('Запись действий недоступна в этом режиме', 'error');
        return;
      }
      if (!recordingActions) {
        const res = await bridge.call('recordStart').catch(() => null);
        if (res && res.ok !== false) {
          recordingActions = true;
          recordBtn.classList.add('is-active');
          recordBtn.title = 'Остановить запись действий';
          store.toast('Идёт запись действий… Нажмите ещё раз, чтобы остановить', 'ok');
        } else {
          store.toast((res && res.error) || 'Не удалось начать запись', 'error');
        }
      } else {
        const res = await bridge.call('recordStop').catch(() => null);
        recordingActions = false;
        recordBtn.classList.remove('is-active');
        recordBtn.title = 'Записать действия мышью и клавишами';
        const steps = Array.isArray(res?.steps) ? res.steps : (Array.isArray(res?.draft?.steps) ? res.draft.steps : []);
        if (!steps.length) {
          store.toast('Запись остановлена: шаги не зафиксированы');
          return;
        }
        openNewWriteCommand({
          name: 'Записанная команда',
          phrases: [''],
          steps,
        });
        store.toast(`Записано шагов: ${steps.length}. Проверьте и сохраните.`, 'ok');
      }
    });

    const exportBtn = makeToolbarIcoBtn('lxCmdBtnExport', 'save', 'Экспорт команд в JSON', async () => {
      if (!bridge.has('exportCommands')) return;
      const res = await bridge.call('exportCommands').catch(() => null);
      if (!res || res.canceled) return;
      store.toast(res.ok ? `Экспортировано команд: ${res.count ?? commandsList.length}` : (res.error || 'Не удалось экспортировать'), res.ok ? 'ok' : 'error');
    });

    const importBtn = makeToolbarIcoBtn('lxCmdBtnImport', 'external', 'Импорт команд из JSON', async () => {
      if (!bridge.has('pickCommandsImport') || !bridge.has('applyCommandsImport')) return;
      const picked = await bridge.call('pickCommandsImport').catch(() => null);
      if (!picked || picked.canceled) return;
      if (!picked.ok) {
        store.toast(picked.error || 'Не удалось прочитать файл команд', 'error');
        return;
      }
      const total = picked.summary?.total ?? (Array.isArray(picked.preview?.items) ? picked.preview.items.length : 0);
      const token = picked.token;
      if (!token) {
        store.toast('Файл не содержит команд для импорта', 'error');
        return;
      }
      const applied = await bridge.call('applyCommandsImport', token, true).catch(() => null);
      if (applied?.ok) {
        store.toast(`Импортировано команд: ${applied.imported ?? total}`, 'ok');
        await loadAll();
      } else {
        store.toast(applied?.error || 'Импорт не выполнен', 'error');
      }
    });

    const sepDot = document.createElement('span');
    sepDot.className = 'lx-cmd-sep';
    sepDot.setAttribute('aria-hidden', 'true');

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.id = 'lxCmdSave';
    saveBtn.className = 'lx-cmd-save-btn';
    saveBtn.textContent = 'Сохранить';
    saveBtn.addEventListener('click', () => {
      if (viewMode === 'new' && newSubTab === 'write') saveWriteDraft();
      else saveActiveDraft();
    });

    toolsRight.append(searchWrap, packsBtn, newFolderBtn, addStepBtn, recordBtn, launchesBtn, exportBtn, importBtn, sepDot, saveBtn);
    toolbar.append(seg, toolsRight);

    // ── Быстрый ИИ-конструктор команд наверху «Команд» ────────────
    const aiBar = document.createElement('section');
    aiBar.className = 'ae-cmd-ai-bar';
    aiBar.setAttribute('aria-label', 'Создание команды через ИИ');

    const aiBarHead = document.createElement('div');
    aiBarHead.className = 'ae-cmd-ai-head';
    const aiBarTitle = document.createElement('span');
    aiBarTitle.className = 'ae-cmd-ai-title';
    aiBarTitle.append(icon('sparkles'), spanText('Создать команду с Ноксом (ИИ)'));
    const aiBarHint = document.createElement('span');
    aiBarHint.className = 'ae-cmd-ai-hint';
    aiBarHint.textContent = 'Напишите своими словами — Нокс разберёт на шаги и откроет в редакторе';
    aiBarHead.append(aiBarTitle, aiBarHint);

    const aiBarRow = document.createElement('form');
    aiBarRow.className = 'ae-cmd-ai-row';
    const quickAiInput = document.createElement('input');
    quickAiInput.type = 'text';
    quickAiInput.id = 'lxQuickAiInput';
    quickAiInput.className = 'ae-cmd-ai-input';
    quickAiInput.placeholder = 'Например: открытие вкладки youtube.com, очищение оперативной памяти и музыку moonlight';
    quickAiInput.setAttribute('aria-label', 'Опишите команду словами для ИИ');
    quickAiInput.value = quickAiText;
    quickAiInput.addEventListener('input', () => { quickAiText = quickAiInput.value; });

    const quickAiBtn = document.createElement('button');
    quickAiBtn.type = 'submit';
    quickAiBtn.id = 'lxQuickAiBtn';
    quickAiBtn.className = 'lx-pill-btn lx-pill-primary';
    quickAiBtn.append(icon('sparkles'), spanText('Создать команду'));

    const quickManualBtn = document.createElement('button');
    quickManualBtn.type = 'button';
    quickManualBtn.id = 'lxQuickManualBtn';
    quickManualBtn.className = 'lx-pill-btn lx-pill-secondary';
    quickManualBtn.textContent = '+ Вручную';
    quickManualBtn.addEventListener('click', () => openNewWriteCommand({}));

    aiBarRow.append(quickAiInput, quickAiBtn, quickManualBtn);

    const aiExamplesRow = document.createElement('div');
    aiExamplesRow.className = 'ae-cmd-ai-chips';
    const exLbl = document.createElement('span');
    exLbl.className = 'ae-cmd-examples-lbl';
    exLbl.textContent = 'Примеры:';
    aiExamplesRow.append(exLbl);
    for (const sample of [
      'Открытие вкладки youtube.com, очищение оперативной памяти и музыку moonlight',
      'Открой Блокнот и подожди 2 секунды',
      'Очисти оперативную память и поставь громкость 40%',
    ]) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'lx-cmd-mini-btn';
      chip.textContent = sample;
      chip.addEventListener('click', () => {
        quickAiText = sample;
        quickAiInput.value = sample;
        runQuickAiAssemble(sample);
      });
      aiExamplesRow.append(chip);
    }

    async function runQuickAiAssemble(overrideText) {
      const text = String(overrideText !== undefined ? overrideText : quickAiInput.value).trim();
      quickAiText = text;
      if (!text) {
        voiceBannerIsError = true;
        voiceBannerText = 'Опишите словами, что должна делать новая команда.';
        syncVoiceBanner();
        quickAiInput.focus();
        return;
      }
      if (!bridge.has('buildCommandFromText')) {
        voiceBannerIsError = true;
        voiceBannerText = 'Конструктор команд в этой среде недоступен.';
        syncVoiceBanner();
        return;
      }
      quickAiBusy = true;
      quickAiBtn.disabled = true;
      quickAiBtn.replaceChildren(icon('sparkles'), spanText('Собираю…'));
      voiceBannerText = '';
      voiceBannerIsError = false;
      syncVoiceBanner();
      try {
        const res = await bridge.call('buildCommandFromText', { text });
        if (!res || res.ok === false || !res.command) {
          const miss = Array.isArray(res && res.missing) && res.missing.length ? res.missing.join('; ') : '';
          const qs = Array.isArray(res && res.questions) && res.questions.length ? res.questions.join(' ') : '';
          voiceBannerIsError = true;
          voiceBannerText = (res && res.error) || miss || qs || 'Не удалось собрать команду — попробуйте уточнить шаги.';
          syncVoiceBanner();
          return;
        }
        const cmd = res.command;
        const builtDraft = normCmd({
          ...cmd,
          id: null,
          enabled: true,
          origin: 'ai',
          folder: cmd.folder || '',
          steps: Array.isArray(cmd.steps) ? cmd.steps : [],
        });
        selectedCommandId = null;
        selectedKind = 'command';
        selectedStepPath = builtDraft.steps.length ? [0] : null;
        draft = builtDraft;
        savedSnapshot = null;
        dirty = true;
        draftError = '';
        inspectorOpen = true;
        viewMode = 'tree';
        voiceBannerIsError = false;
        voiceBannerText = `Нокс собрал команду «${builtDraft.name}» (${builtDraft.steps.length} шагов). Проверьте и нажмите «Сохранить».`;
        syncVoiceBanner();
        renderView();
      } catch (err) {
        voiceBannerIsError = true;
        voiceBannerText = bridge.errText(err);
        syncVoiceBanner();
      } finally {
        quickAiBusy = false;
        quickAiBtn.disabled = false;
        quickAiBtn.replaceChildren(icon('sparkles'), spanText('Создать команду'));
      }
    }

    aiBarRow.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!quickAiBusy) runQuickAiAssemble();
    });

    aiBar.append(aiBarHead, aiBarRow, aiExamplesRow);

    const voiceBanner = document.createElement('div');
    voiceBanner.className = 'lx-cmd-voice-banner';
    voiceBanner.hidden = true;

    const body = document.createElement('div');
    body.className = 'lx-cmd-workspace';

    root.append(toolbar, aiBar, voiceBanner, body);

    // ── Нормализация команды и шагов v3 ──────────────────────────
    function makeDefaultStep(type = 'app_start', overrideParams = null) {
      const meta = STEP_TYPE_META[type] || STEP_TYPE_META.wait;
      const params = overrideParams
        ? { ...overrideParams }
        : cmdSteps.defaultStepParams(meta.type, meta.argKey);
      return cmdSteps.normalizeStepTree([{
        id: `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type: meta.type,
        tool: meta.tool,
        params,
        args: { ...params },
        children: [],
      }])[0];
    }

    function fixStepTypes(list) {
      return (Array.isArray(list) ? list : []).map((s) => {
        if (!s || typeof s !== 'object') return s;
        const tool = s.tool || '';
        const type = tool === 'url_open' ? 'url_open'
          : tool === 'ram_trim' ? 'ram_trim'
            : tool === 'youtube_play' ? 'youtube'
              : tool === 'media_control' ? 'media'
                : s.type;
        return { ...s, type, children: fixStepTypes(s.children) };
      });
    }

    function normCmd(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const steps = fixStepTypes(cmdSteps.normalizeStepTree(Array.isArray(raw.steps) ? raw.steps : []));
      const triggers = cmdSteps.normalizeTriggersModel(raw.triggers, raw.hotkey);
      return {
        id: raw.id ?? null,
        schemaVersion: 3,
        name: String(raw.name || ''),
        program: raw.program ? String(raw.program) : '',
        phrases: Array.isArray(raw.phrases) && raw.phrases.length ? raw.phrases.map(String) : [''],
        optionalPhrases: Array.isArray(raw.optionalPhrases) ? raw.optionalPhrases.map(String).filter(Boolean) : [],
        steps,
        enabled: raw.enabled !== false,
        confirm: Boolean(raw.confirm),
        folder: raw.folder ? String(raw.folder) : '',
        hotkey: raw.hotkey ? String(raw.hotkey) : (triggers.hotkey.enabled && triggers.hotkey.key ? triggers.hotkey.key : ''),
        triggers,
        triggerState: raw.triggerState && typeof raw.triggerState === 'object' ? cloneJson(raw.triggerState, {}) : {},
        origin: raw.origin || 'manual',
        lastRunAt: raw.lastRunAt || null,
      };
    }

    function selectCommandById(id, openPanel = false) {
      const hit = commandsList.find((c) => c.id === id);
      if (!hit) return false;
      selectedCommandId = hit.id;
      selectedKind = 'command';
      selectedStepPath = null;
      draft = normCmd(hit);
      savedSnapshot = cloneJson(draft, null);
      dirty = false;
      draftError = '';
      if (openPanel) inspectorOpen = true;
      return true;
    }

    function cancelDraftChanges() {
      if (!savedSnapshot) {
        draft = null;
        selectedCommandId = null;
        selectedStepPath = null;
        dirty = false;
        draftError = '';
        voiceBannerText = '';
        voiceBannerIsError = false;
        if (commandsList.length) selectCommandById(commandsList[0].id, true);
        renderView();
        store.toast('Черновик закрыт');
        return;
      }
      draft = cloneJson(savedSnapshot, null);
      selectedStepPath = null;
      selectedKind = draft ? 'command' : 'root';
      dirty = false;
      draftError = '';
      renderView();
      store.toast('Изменения отменены');
    }

    function markDirty() {
      dirty = true;
      draftError = '';
      syncToolbarState();
    }

    function resetWriteDraft(extra = {}) {
      writeDraft = normCmd({
        id: null,
        name: extra.name || '',
        program: extra.program || '',
        phrases: extra.phrases || [''],
        optionalPhrases: Array.isArray(extra.optionalPhrases) ? extra.optionalPhrases : [],
        hotkey: extra.hotkey || '',
        confirm: Boolean(extra.confirm),
        folder: extra.folder || '',
        enabled: true,
        steps: Array.isArray(extra.steps) && extra.steps.length ? extra.steps : [makeDefaultStep('app_start', { name: '' })],
      });
      writeSelectedPath = [0];
    }

    function openNewWriteCommand(extra = {}) {
      resetWriteDraft(extra);
      viewMode = 'new';
      newSubTab = 'write';
      renderView();
    }

    // ── Загрузка данных с ядра ────────────────────────────────────
    async function loadMyCommands() {
      if (!bridge.has('listCommands')) { commandsList = []; return; }
      try {
        const r = await bridge.call('listCommands');
        const arr = Array.isArray(r) ? r : (r && Array.isArray(r.commands) ? r.commands : []);
        commandsList = arr.map(normCmd).filter(Boolean);
        if (!seededCollapse && commandsList.length) {
          seededCollapse = true;
          for (const c of commandsList) collapsedCommands.add(c.id);
        }
        if (selectedCommandId && !dirty) {
          const hit = commandsList.find((c) => c.id === selectedCommandId);
          if (hit) {
            draft = normCmd(hit);
            savedSnapshot = cloneJson(draft, null);
          } else {
            selectedCommandId = null;
            draft = null;
            savedSnapshot = null;
          }
        } else if (!selectedCommandId && !draft && commandsList.length) {
          selectCommandById(commandsList[0].id, true);
        }
      } catch (err) {
        store.toast(`Команды не загрузились: ${bridge.errText(err)}`, 'error');
      }
    }

    async function loadPacks() {
      if (!bridge.has('installPack')) { packsList = []; return; }
      try {
        const r = await bridge.call('installPack');
        packsList = r && r.ok && Array.isArray(r.packs) ? r.packs : [];
      } catch {
        packsList = [];
      }
    }

    async function loadLaunches() {
      if (!bridge.has('getCommandLaunches')) { launchOverview = null; return; }
      try {
        const r = await bridge.call('getCommandLaunches', {});
        launchOverview = r && r.ok ? r : null;
      } catch {
        launchOverview = null;
      }
    }

    async function loadAll() {
      loaded = true;
      await Promise.allSettled([loadMyCommands(), loadPacks()]);
      if (viewMode === 'launches') await loadLaunches();
      renderView();
    }

    function buildSavePayload(src) {
      const phrases = (Array.isArray(src.phrases) ? src.phrases : [])
        .map((p) => String(p || '').trim())
        .filter(Boolean);
      const optionalPhrases = (Array.isArray(src.optionalPhrases) ? src.optionalPhrases : [])
        .map((p) => String(p || '').trim())
        .filter(Boolean);
      const triggers = cmdSteps.normalizeTriggersModel(src.triggers, src.hotkey);
      const hotkeyVal = src.hotkey && src.hotkey.trim() ? src.hotkey.trim() : null;
      triggers.hotkey.key = hotkeyVal;
      triggers.hotkey.enabled = Boolean(hotkeyVal && triggers.hotkey.enabled);
      const payload = {
        schemaVersion: 3,
        name: String(src.name || '').trim(),
        program: String(src.program || '').trim() || undefined,
        phrases,
        optionalPhrases,
        steps: serializeSteps(src.steps),
        enabled: src.enabled !== false,
        confirm: Boolean(src.confirm),
        folder: String(src.folder || '').trim() || null,
        hotkey: hotkeyVal,
        triggers,
        origin: src.origin || 'manual',
      };
      if (src.id) payload.id = src.id;
      return payload;
    }

    function serializeSteps(steps) {
      return (Array.isArray(steps) ? steps : []).map((s) => {
        const meta = STEP_TYPE_META[s.type] || null;
        const tool = s.tool || (meta && meta.tool) || 'wait';
        const type = s.type || (cmdSteps.TOOL_TO_STEP_TYPE[tool] || 'wait');
        const rawArgs = { ...(s.args && typeof s.args === 'object' ? s.args : s.params) };
        const rawParams = { ...(s.params && typeof s.params === 'object' ? s.params : rawArgs) };
        // В сохранённой команде у паузы только ms: другого инструмент wait не принимает.
        const { params, args } = cmdSteps.waitStepArgs(type, tool, rawParams, rawArgs);
        return {
          id: s.id,
          type,
          tool,
          params,
          args,
          children: serializeSteps(s.children),
        };
      });
    }

    async function saveCommandPayload(payload) {
      if (!bridge.has('saveCommand')) return { ok: false, error: 'Недоступно сохранение' };
      try {
        const r = await bridge.call('saveCommand', payload);
        if (!r || r.ok === false) {
          return { ok: false, error: (r && r.error) || 'Не удалось сохранить команду' };
        }
        await loadMyCommands();
        emitCommandsUpdated();
        return { ok: true, command: r.command };
      } catch (err) {
        return { ok: false, error: bridge.errText(err) };
      }
    }

    async function saveActiveDraft() {
      if (!draft) return;
      const payload = buildSavePayload(draft);
      if (!payload.name) {
        draftError = 'Укажите название команды.';
        inspectorOpen = true;
        renderBody();
        return;
      }
      if (!payload.phrases.length && !payload.hotkey && !(payload.triggers.schedule?.enabled || payload.triggers.event?.enabled)) {
        draftError = 'Добавьте хотя бы одну фразу для запуска или горячую клавишу.';
        inspectorOpen = true;
        renderBody();
        return;
      }
      if (!payload.steps.length) {
        draftError = 'В команде должен быть хотя бы один шаг.';
        inspectorOpen = true;
        renderBody();
        return;
      }
      const triggerErrors = cmdSteps.validateTriggersDraft(payload.triggers, commandsList, payload.id);
      if (triggerErrors.length) {
        draftError = triggerErrors[0];
        inspectorOpen = true;
        renderBody();
        return;
      }
      saveBtn.disabled = true;
      const res = await saveCommandPayload(payload);
      saveBtn.disabled = false;
      if (!res.ok) {
        draftError = res.error;
        inspectorOpen = true;
        renderBody();
        store.toast(res.error, 'error');
        return;
      }
      const savedId = res.command && res.command.id ? res.command.id : payload.id;
      selectCommandById(savedId, inspectorOpen);
      store.toast(`Команда «${payload.name}» сохранена`, 'ok');
      renderView();
    }

    async function saveWriteDraft() {
      if (!writeDraft) return;
      const payload = buildSavePayload(writeDraft);
      if (!payload.name) {
        draftError = 'Укажите название команды.';
        renderBody();
        return;
      }
      if (!payload.phrases.length && !payload.hotkey) {
        draftError = 'Укажите фразу запуска или горячую клавишу.';
        renderBody();
        return;
      }
      const res = await saveCommandPayload(payload);
      if (!res.ok) {
        draftError = res.error;
        renderBody();
        store.toast(res.error, 'error');
        return;
      }
      const savedId = res.command && res.command.id ? res.command.id : payload.id;
      viewMode = 'tree';
      inspectorOpen = true;
      selectCommandById(savedId, true);
      resetWriteDraft();
      store.toast(`Команда «${payload.name}» создана`, 'ok');
      renderView();
    }

    async function runCommandById(id) {
      if (!id || !bridge.has('runCommand')) return;
      try {
        const res = await bridge.call('runCommand', id);
        if (!res || res.ok === false) {
          store.toast((res && (res.reason || res.error)) || 'Не удалось выполнить команду', 'error');
        } else if (res.partial || res.status === 'partial') {
          store.toast(res.reason || 'Команда выполнена частично', 'error');
        } else {
          store.toast(res.reason || 'Команда выполнена', 'ok');
        }
        if (viewMode === 'launches') await loadLaunches();
        renderView();
      } catch (err) {
        store.toast(bridge.errText(err), 'error');
      }
    }

    async function deleteSelectedNode() {
      if (selectedKind === 'step' && draft && Array.isArray(selectedStepPath)) {
        draft.steps = cmdSteps.deleteTreeNode(draft.steps, selectedStepPath);
        selectedStepPath = null;
        selectedKind = 'command';
        markDirty();
        renderView();
        return;
      }
      if ((selectedKind === 'command' || selectedKind === 'phrases') && selectedCommandId && bridge.has('deleteCommand')) {
        try {
          const r = await bridge.call('deleteCommand', selectedCommandId);
          if (r && r.ok === false) throw new Error(r.error || 'Не удалось удалить');
          selectedCommandId = null;
          selectedKind = 'root';
          draft = null;
          savedSnapshot = null;
          dirty = false;
          inspectorOpen = false;
          await loadMyCommands();
          emitCommandsUpdated();
          store.toast('Команда удалена', 'ok');
          renderView();
        } catch (err) {
          store.toast(bridge.errText(err), 'error');
        }
      }
    }

    // ── Голосовая запись шага (существующее распознавание Windows) ──
    function syncVoiceBanner() {
      if (!voiceBannerText && !voiceTarget) {
        voiceBanner.hidden = true;
        voiceBanner.replaceChildren();
        return;
      }
      voiceBanner.hidden = false;
      voiceBanner.className = voiceBannerIsError ? 'lx-cmd-voice-banner is-error' : 'lx-cmd-voice-banner';
      const txt = document.createElement('span');
      txt.textContent = voiceBannerText;
      const right = document.createElement('div');
      right.className = 'lx-cmd-step-nav';
      if (voiceTarget) {
        const stopB = document.createElement('button');
        stopB.type = 'button';
        stopB.className = 'lx-cmd-mini-btn is-primary';
        stopB.textContent = 'Стоп';
        stopB.addEventListener('click', () => stopVoiceCapture(true));
        right.append(stopB);
      } else {
        const closeB = document.createElement('button');
        closeB.type = 'button';
        closeB.className = 'lx-cmd-mini-btn';
        closeB.textContent = 'Скрыть';
        closeB.addEventListener('click', () => {
          voiceBannerText = '';
          voiceBannerIsError = false;
          syncVoiceBanner();
        });
        right.append(closeB);
      }
      voiceBanner.replaceChildren(txt, right);
    }

    async function startVoiceCapture(target) {
      if (!bridge.has('dictationStart')) {
        voiceBannerIsError = true;
        voiceBannerText = 'Голосовая запись недоступна в этой среде: используйте «Опишите словами».';
        syncVoiceBanner();
        return;
      }
      voiceTarget = target;
      voiceTranscript = '';
      voiceBannerIsError = false;
      voiceBannerText = target.mode === 'step'
        ? 'Слушаю шаг (например: «открой калькулятор» или «сделай громкость 40»)...'
        : 'Говорите, что должна делать новая команда...';
      syncVoiceBanner();
      renderBody();
      try {
        const res = await bridge.call('dictationStart', 'single');
        if (res && res.ok === false) {
          voiceTarget = null;
          voiceBannerIsError = true;
          voiceBannerText = res.error || 'Не удалось включить микрофон для записи.';
          syncVoiceBanner();
          renderBody();
        }
      } catch (err) {
        voiceTarget = null;
        voiceBannerIsError = true;
        voiceBannerText = `Микрофон не запустился: ${bridge.errText(err)}`;
        syncVoiceBanner();
        renderBody();
      }
    }

    async function stopVoiceCapture(applyCurrent = false) {
      const activeTarget = voiceTarget;
      voiceTarget = null;
      if (bridge.has('dictationStop')) {
        await bridge.call('dictationStop').catch(() => {});
      }
      if (!activeTarget) {
        syncVoiceBanner();
        renderBody();
        return;
      }
      const phrase = voiceTranscript.trim();
      if (!phrase) {
        voiceBannerIsError = true;
        voiceBannerText = 'Речь не распознана — шаг не добавлен. Попробуйте ещё раз или введите вручную.';
        syncVoiceBanner();
        renderBody();
        return;
      }
      if (applyCurrent) {
        await applyRecognizedPhrase(activeTarget, phrase);
      }
    }

    async function applyRecognizedPhrase(target, phrase) {
      const clean = String(phrase || '').trim();
      if (!clean) {
        voiceBannerIsError = true;
        voiceBannerText = 'Речь не распознана — шаг не добавлен.';
        syncVoiceBanner();
        return;
      }
      if (target.mode === 'say') {
        aiDescription = clean;
        newSubTab = 'describe';
        voiceBannerText = `Распознано: «${clean}»`;
        voiceBannerIsError = false;
        syncVoiceBanner();
        await runAiDescribeAssemble();
        return;
      }
      // target.mode === 'step': если выбран шаг ввода текста — подставим текст прямо в него
      if (draft && Array.isArray(target.path) && target.path.length) {
        const node = cmdSteps.getNodeAtPath(draft.steps, target.path);
        if (node && node.type === 'type_text') {
          draft.steps = cmdSteps.updateTreeNode(draft.steps, target.path, (prev) => ({
            ...prev,
            params: { ...prev.params, text: clean },
            args: { ...prev.args, text: clean },
          }));
          markDirty();
          voiceBannerIsError = false;
          voiceBannerText = `Текст шага обновлён: «${clean}»`;
          syncVoiceBanner();
          renderView();
          return;
        }
      }
      // Иначе собираем конкретный шаг(и) из каталога через buildCommandFromText
      if (!bridge.has('buildCommandFromText')) {
        voiceBannerIsError = true;
        voiceBannerText = 'Сборка шага из речи недоступна без каталога действий.';
        syncVoiceBanner();
        return;
      }
      const built = await bridge.call('buildCommandFromText', { text: clean }).catch((e) => ({ ok: false, error: bridge.errText(e) }));
      const steps = built && built.command && Array.isArray(built.command.steps) ? built.command.steps : [];
      if (!built || built.ok === false || !steps.length) {
        const missingNote = built && Array.isArray(built.missing) && built.missing.length
          ? ` Не хватает действий: ${built.missing.join('; ')}.`
          : '';
        voiceBannerIsError = true;
        voiceBannerText = `Распознано «${clean}», но подходящее действие не найдено.${missingNote}`;
        syncVoiceBanner();
        renderView();
        return;
      }
      if (!draft) {
        if (commandsList.length) selectCommandById(commandsList[0].id, true);
        else {
          resetWriteDraft({ name: built.command.name || clean, phrases: [clean] });
          writeDraft.steps = cmdSteps.normalizeStepTree(steps);
          viewMode = 'new';
          newSubTab = 'write';
          voiceBannerIsError = false;
          voiceBannerText = `Создан черновик из речи: «${clean}»`;
          syncVoiceBanner();
          renderView();
          return;
        }
      }
      const normalizedNew = cmdSteps.normalizeStepTree(steps);
      let insertParent = [];
      let insertIndex = draft.steps.length;
      if (Array.isArray(target.path) && target.path.length) {
        insertParent = target.path;
        const parentNode = cmdSteps.getNodeAtPath(draft.steps, insertParent);
        insertIndex = parentNode && Array.isArray(parentNode.children) ? parentNode.children.length : 0;
        collapsedStepIds.delete(parentNode && parentNode.id);
      }
      let nextSteps = draft.steps;
      for (const s of normalizedNew) {
        nextSteps = cmdSteps.insertTreeNode(nextSteps, insertParent, insertIndex, s);
        insertIndex += 1;
      }
      draft.steps = nextSteps;
      selectedStepPath = [...insertParent, insertIndex - 1];
      selectedKind = 'step';
      collapsedCommands.delete(draft.id);
      inspectorOpen = true;
      markDirty();
      voiceBannerIsError = false;
      voiceBannerText = `Добавлен шаг по речи: «${clean}»`;
      syncVoiceBanner();
      renderView();
    }

    function onDictationEvent(ev) {
      if (!ev || !voiceTarget) return;
      if (ev.type === 'partial' && ev.text) {
        voiceTranscript = String(ev.text);
        voiceBannerIsError = false;
        voiceBannerText = `Слышу: «${voiceTranscript}»`;
        syncVoiceBanner();
      } else if (ev.type === 'final' && ev.text) {
        const text = String(ev.text).trim();
        const target = voiceTarget;
        voiceTranscript = text;
        voiceTarget = null;
        if (bridge.has('dictationStop')) bridge.call('dictationStop').catch(() => {});
        applyRecognizedPhrase(target, text);
      } else if (ev.type === 'error' || ev.type === 'stopped') {
        if (ev.type === 'error') {
          voiceTarget = null;
          voiceBannerIsError = true;
          voiceBannerText = ev.message ? scrub(ev.message) : 'Ошибка распознавания речи — попробуйте снова.';
          syncVoiceBanner();
          renderBody();
        } else if (voiceTarget) {
          stopVoiceCapture(Boolean(voiceTranscript.trim()));
        }
      }
    }

    // ── Вспомогательные подписи для шагов дерева ──────────────────
    function stepVisual(step) {
      const meta = STEP_TYPE_META[step.type] || null;
      const toolName = step.tool || (meta && meta.tool) || 'wait';
      const title = meta ? meta.label : toolTitle(toolName);
      const args = (step.args && typeof step.args === 'object' && Object.keys(step.args).length)
        ? step.args
        : (step.params || {});
      const brief = argsBrief(args, toolName) || Object.values(args).filter((v) => v !== '' && v !== undefined && v !== null).join(', ');
      return {
        iconName: meta ? meta.icon : 'file',
        label: brief ? `${title} · ${brief}` : title,
      };
    }

    function stepMatchesQuery(step, q) {
      if (!step) return false;
      const v = stepVisual(step);
      if (v.label.toLowerCase().includes(q)) return true;
      return Array.isArray(step.children) && step.children.some((c) => stepMatchesQuery(c, q));
    }

    // ── Отрисовка дерева (Редактировать) ──────────────────────────
    function makeGuideLines(depth) {
      if (depth <= 0) return null;
      const guides = document.createElement('div');
      guides.className = 'lx-tree-guides';
      for (let d = 0; d < depth; d += 1) {
        const line = document.createElement('span');
        line.className = 'lx-tree-guide-line';
        line.style.left = `${d * 24 + 12}px`;
        guides.append(line);
      }
      return guides;
    }

    function makeTreeRow({ depth, iconName, label, meta, selected, disabled, hasChildren, collapsed, onSelect, onToggle, rowActions }) {
      const wrap = document.createElement('div');
      wrap.className = 'lx-tree-item';
      wrap.style.setProperty('--depth', String(depth));
      const guides = makeGuideLines(depth);
      if (guides) wrap.append(guides);

      const row = document.createElement('div');
      row.className = 'lx-tree-row'
        + (selected ? ' is-selected' : '')
        + (disabled ? ' is-disabled' : '');
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-selected', String(Boolean(selected)));
      row.tabIndex = 0;

      row.append(icon(iconName, 'lx-tree-row-ico'));

      const lbl = document.createElement('span');
      lbl.className = 'lx-tree-row-label';
      lbl.textContent = label;
      row.append(lbl);

      if (meta) {
        const m = document.createElement('span');
        m.className = 'lx-tree-row-meta';
        m.textContent = meta;
        row.append(m);
      }

      if (hasChildren) {
        const chev = document.createElement('button');
        chev.type = 'button';
        chev.className = 'lx-tree-row-chev';
        chev.setAttribute('aria-label', collapsed ? 'Развернуть' : 'Свернуть');
        chev.append(icon(collapsed ? 'chevronDown' : 'chevronUp'));
        chev.addEventListener('click', (e) => {
          e.stopPropagation();
          if (onToggle) onToggle();
        });
        row.append(chev);
      }

      row.addEventListener('click', () => {
        if (onSelect) onSelect();
      });
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (onSelect) onSelect();
        }
      });

      wrap.append(row);

      if (selected && Array.isArray(rowActions) && rowActions.length) {
        const acts = document.createElement('div');
        acts.className = 'lx-tree-row-acts';
        for (const act of rowActions) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'lx-tree-act-btn' + (act.active ? ' is-listening' : '');
          b.title = act.title;
          b.setAttribute('aria-label', act.title);
          b.append(icon(act.icon));
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            act.onClick();
          });
          acts.append(b);
        }
        wrap.append(acts);
      }

      return { wrap, row };
    }

    function bindDragAndDrop(rowEl, stepPath) {
      rowEl.draggable = true;
      rowEl.addEventListener('dragstart', (e) => {
        dragFromPath = stepPath.slice();
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', stepPath.join('.'));
        }
      });
      rowEl.addEventListener('dragend', () => {
        dragFromPath = null;
        rowEl.classList.remove('is-drag-before', 'is-drag-inside', 'is-drag-after');
      });
      rowEl.addEventListener('dragover', (e) => {
        if (!dragFromPath) return;
        e.preventDefault();
        const rect = rowEl.getBoundingClientRect();
        const y = (e.clientY || 0) - rect.top;
        const zone = y < rect.height * 0.28 ? 'before' : (y > rect.height * 0.72 ? 'after' : 'inside');
        rowEl.classList.toggle('is-drag-before', zone === 'before');
        rowEl.classList.toggle('is-drag-inside', zone === 'inside');
        rowEl.classList.toggle('is-drag-after', zone === 'after');
        rowEl.dataset.dropZone = zone;
      });
      rowEl.addEventListener('dragleave', () => {
        rowEl.classList.remove('is-drag-before', 'is-drag-inside', 'is-drag-after');
      });
      rowEl.addEventListener('drop', (e) => {
        e.preventDefault();
        const zone = rowEl.dataset.dropZone || 'inside';
        rowEl.classList.remove('is-drag-before', 'is-drag-inside', 'is-drag-after');
        if (!dragFromPath || !draft) return;
        const from = dragFromPath;
        dragFromPath = null;
        if (from.join('.') === stepPath.join('.')) return;

        let res;
        if (zone === 'inside') {
          const targetNode = cmdSteps.getNodeAtPath(draft.steps, stepPath);
          const idx = targetNode && Array.isArray(targetNode.children) ? targetNode.children.length : 0;
          if (targetNode) collapsedStepIds.delete(targetNode.id);
          res = cmdSteps.moveTreeNodeTo(draft.steps, from, stepPath, idx);
        } else {
          const parentPath = stepPath.slice(0, -1);
          const idx = stepPath[stepPath.length - 1] + (zone === 'after' ? 1 : 0);
          res = cmdSteps.moveTreeNodeTo(draft.steps, from, parentPath, idx);
        }
        draft.steps = res.steps;
        selectedStepPath = res.path;
        selectedKind = 'step';
        markDirty();
        renderView();
      });
    }

    function renderTreePanel() {
      const scroll = document.createElement('div');
      scroll.className = 'lx-cmd-tree-scroll';
      scroll.setAttribute('role', 'tree');

      const q = searchQuery.trim().toLowerCase();
      const filtered = commandsList.filter((cmd) => {
        if (!q) return true;
        if (cmd.name.toLowerCase().includes(q)) return true;
        if (cmd.folder && cmd.folder.toLowerCase().includes(q)) return true;
        if (cmd.phrases.some((p) => p.toLowerCase().includes(q))) return true;
        return cmd.steps.some((s) => stepMatchesQuery(s, q));
      });

      const groups = cmdSteps.groupCommands(filtered);
      const isRootSelected = selectedKind === 'root';
      const { wrap: rootRow } = makeTreeRow({
        depth: 0,
        iconName: 'archive',
        label: 'Мои команды',
        meta: commandsList.length ? `${commandsList.length} команд` : 'Пусто',
        selected: isRootSelected,
        hasChildren: groups.length > 0,
        collapsed: rootCollapsed,
        onSelect: () => {
          selectedKind = 'root';
          selectedStepPath = null;
          renderBody();
        },
        onToggle: () => {
          rootCollapsed = !rootCollapsed;
          renderBody();
        },
        rowActions: [
          {
            icon: 'mic',
            title: 'Создать команду голосом',
            active: Boolean(voiceTarget && voiceTarget.mode === 'say'),
            onClick: () => startVoiceCapture({ mode: 'say' }),
          },
          {
            icon: 'pencil',
            title: 'Создать команду вручную',
            onClick: () => openNewWriteCommand({}),
          },
        ],
      });
      scroll.append(rootRow);

      if (rootCollapsed) return scroll;

      if (!groups.length) {
        const empty = document.createElement('div');
        empty.className = 'lx-empty-box';
        empty.textContent = q ? 'Ничего не найдено по вашему запросу.' : 'Команд пока нет. Нажмите «Новая команда» или откройте Паки.';
        scroll.append(empty);
        return scroll;
      }

      for (const grp of groups) {
        const folderKey = grp.folder ? grp.folder.toLowerCase() : '__none__';
        const folderCollapsed = !q && collapsedFolders.has(folderKey);
        const { wrap: folderRow } = makeTreeRow({
          depth: 1,
          iconName: 'folder',
          label: grp.title,
          meta: `${grp.commands.length}`,
          selected: selectedKind === 'folder' && selectedFolderKey === folderKey,
          hasChildren: grp.commands.length > 0,
          collapsed: folderCollapsed,
          onSelect: () => {
            selectedKind = 'folder';
            selectedFolderKey = folderKey;
            selectedStepPath = null;
            renderBody();
          },
          onToggle: () => {
            if (folderCollapsed) collapsedFolders.delete(folderKey);
            else collapsedFolders.add(folderKey);
            renderBody();
          },
          rowActions: [
            {
              icon: 'pencil',
              title: 'Новая команда в этой папке',
              onClick: () => openNewWriteCommand({ folder: grp.folder || '' }),
            },
          ],
        });
        scroll.append(folderRow);
        if (folderCollapsed) continue;

        for (const cmd of grp.commands) {
          const isEditingThis = draft && draft.id === cmd.id;
          const activeCmd = isEditingThis ? draft : cmd;
          const cmdCollapsed = !q && collapsedCommands.has(cmd.id);
          const isCmdSelected = selectedCommandId === cmd.id && selectedKind === 'command';
          const stepTotal = cmdSteps.countTreeSteps(activeCmd.steps);

          const { wrap: cmdRow } = makeTreeRow({
            depth: 2,
            iconName: 'file',
            label: activeCmd.name || 'Без имени',
            meta: activeCmd.hotkey || `${stepTotal} ш.`,
            selected: isCmdSelected,
            disabled: !activeCmd.enabled,
            hasChildren: true,
            collapsed: cmdCollapsed,
            onSelect: () => {
              if (!isEditingThis) selectCommandById(cmd.id, false);
              selectedKind = 'command';
              selectedStepPath = null;
              collapsedCommands.delete(cmd.id);
              renderBody();
            },
            onToggle: () => {
              if (cmdCollapsed) collapsedCommands.delete(cmd.id);
              else collapsedCommands.add(cmd.id);
              renderBody();
            },
            rowActions: [
              {
                icon: 'mic',
                title: 'Добавить шаг голосом',
                active: Boolean(voiceTarget && voiceTarget.mode === 'step' && (!voiceTarget.path || !voiceTarget.path.length)),
                onClick: () => {
                  if (!isEditingThis) selectCommandById(cmd.id, true);
                  startVoiceCapture({ mode: 'step', path: [] });
                },
              },
              {
                icon: 'pencil',
                title: 'Редактировать команду',
                onClick: () => {
                  if (!isEditingThis) selectCommandById(cmd.id, true);
                  else inspectorOpen = !inspectorOpen;
                  renderBody();
                },
              },
              {
                icon: 'trash',
                title: 'Удалить команду',
                onClick: () => {
                  selectedCommandId = cmd.id;
                  selectedKind = 'command';
                  deleteSelectedNode();
                },
              },
            ],
          });
          scroll.append(cmdRow);
          if (cmdCollapsed) continue;

          // Строка триггеров / фраз активации
          const nonEmptyPhrases = activeCmd.phrases.filter((p) => p.trim());
          const { wrap: phrasesRow } = makeTreeRow({
            depth: 3,
            iconName: 'flag',
            label: nonEmptyPhrases.length ? nonEmptyPhrases.join(', ') : 'Фразы запуска не заданы',
            meta: activeCmd.confirm ? 'Подтверждать' : '',
            selected: selectedCommandId === cmd.id && selectedKind === 'phrases',
            hasChildren: false,
            onSelect: () => {
              if (!isEditingThis) selectCommandById(cmd.id, true);
              else inspectorOpen = true;
              selectedKind = 'phrases';
              selectedStepPath = null;
              renderBody();
            },
          });
          scroll.append(phrasesRow);

          // Вложенные шаги (рекурсивно, 24px на уровень!)
          const flatSteps = cmdSteps.flattenTreeForRender(activeCmd.steps, q ? new Set() : collapsedStepIds);
          for (const entry of flatSteps) {
            const { node, path, depth, hasChildren, collapsed } = entry;
            const vis = stepVisual(node);
            const pathKey = path.join('.');
            const isStepSelected = selectedCommandId === cmd.id
              && selectedKind === 'step'
              && Array.isArray(selectedStepPath)
              && selectedStepPath.join('.') === pathKey;
            const isMicHere = Boolean(
              voiceTarget && voiceTarget.mode === 'step'
              && Array.isArray(voiceTarget.path)
              && voiceTarget.path.join('.') === pathKey
            );

            const { wrap: stepWrap, row: stepRow } = makeTreeRow({
              depth: 3 + depth,
              iconName: vis.iconName,
              label: vis.label,
              meta: hasChildren ? `${node.children.length} влож.` : '',
              selected: isStepSelected,
              hasChildren,
              collapsed,
              onSelect: () => {
                if (!isEditingThis) selectCommandById(cmd.id, true);
                else inspectorOpen = true;
                selectedKind = 'step';
                selectedStepPath = path.slice();
                renderBody();
              },
              onToggle: () => {
                if (collapsedStepIds.has(node.id)) collapsedStepIds.delete(node.id);
                else collapsedStepIds.add(node.id);
                renderBody();
              },
              rowActions: [
                {
                  icon: 'mic',
                  title: 'Записать шаг голосом внутрь этого шага',
                  active: isMicHere,
                  onClick: () => {
                    if (!isEditingThis) selectCommandById(cmd.id, true);
                    selectedKind = 'step';
                    selectedStepPath = path.slice();
                    startVoiceCapture({ mode: 'step', path: path.slice() });
                  },
                },
                {
                  icon: 'pencil',
                  title: 'Свойства шага',
                  onClick: () => {
                    if (!isEditingThis) selectCommandById(cmd.id, true);
                    selectedKind = 'step';
                    selectedStepPath = path.slice();
                    inspectorOpen = true;
                    renderBody();
                  },
                },
                {
                  icon: 'trash',
                  title: 'Удалить шаг',
                  onClick: () => {
                    if (!isEditingThis) selectCommandById(cmd.id, true);
                    selectedKind = 'step';
                    selectedStepPath = path.slice();
                    deleteSelectedNode();
                  },
                },
              ],
            });
            if (isEditingThis) bindDragAndDrop(stepRow, path);
            scroll.append(stepWrap);
          }
        }
      }

      return scroll;
    }

    // ── Инспектор выбранной команды / шага ────────────────────────
    function buildStepEditorSection(targetDraft, stepPath, onChange) {
      const node = cmdSteps.getNodeAtPath(targetDraft.steps, stepPath);
      if (!node) return null;

      const box = document.createElement('div');
      box.className = 'lx-ai-card';
      box.style.padding = '12px';

      const head = document.createElement('div');
      head.className = 'lx-cmd-insp-head';
      const title = document.createElement('h4');
      title.className = 'lx-cmd-insp-title';
      title.textContent = `Шаг (${stepPath.map((n) => n + 1).join('.')})`;
      head.append(title);

      const navRow = document.createElement('div');
      navRow.className = 'lx-cmd-step-nav';

      const mkMove = (iconName, tip, handler) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lx-cmd-mini-btn';
        b.title = tip;
        b.setAttribute('aria-label', tip);
        b.append(icon(iconName));
        b.addEventListener('click', handler);
        return b;
      };

      const parentList = stepPath.length <= 1
        ? targetDraft.steps
        : (cmdSteps.getNodeAtPath(targetDraft.steps, stepPath.slice(0, -1))?.children || []);
      const idxInParent = stepPath[stepPath.length - 1];

      const upBtn = mkMove('arrowUp', 'Выше', () => {
        const res = cmdSteps.moveTreeNode(targetDraft.steps, stepPath, -1);
        onChange(res.steps, res.path);
      });
      upBtn.disabled = idxInParent <= 0;

      const downBtn = mkMove('arrowDown', 'Ниже', () => {
        const res = cmdSteps.moveTreeNode(targetDraft.steps, stepPath, 1);
        onChange(res.steps, res.path);
      });
      downBtn.disabled = idxInParent >= parentList.length - 1;

      const indentBtn = mkMove('cornerDownRight', 'Вложить внутрь предыдущего шага', () => {
        const res = cmdSteps.indentTreeNode(targetDraft.steps, stepPath);
        onChange(res.steps, res.path);
      });
      indentBtn.disabled = idxInParent <= 0;

      const outdentBtn = mkMove('cornerUpLeft', 'Вынести на уровень выше', () => {
        const res = cmdSteps.outdentTreeNode(targetDraft.steps, stepPath);
        onChange(res.steps, res.path);
      });
      outdentBtn.disabled = stepPath.length < 2;

      const addChildBtn = document.createElement('button');
      addChildBtn.type = 'button';
      addChildBtn.className = 'lx-cmd-mini-btn';
      addChildBtn.textContent = '+ Вложенный';
      addChildBtn.addEventListener('click', () => {
        const child = makeDefaultStep('wait');
        collapsedStepIds.delete(node.id);
        const curLen = Array.isArray(node.children) ? node.children.length : 0;
        const nextTree = cmdSteps.insertTreeNode(targetDraft.steps, stepPath, curLen, child);
        onChange(nextTree, [...stepPath, curLen]);
      });

      navRow.append(upBtn, downBtn, indentBtn, outdentBtn, addChildBtn);
      box.append(head, navRow);

      // Выбор типа шага
      const typeField = document.createElement('label');
      typeField.className = 'lx-cmd-field';
      const typeLbl = document.createElement('span');
      typeLbl.className = 'lx-cmd-field-label';
      typeLbl.textContent = 'Тип шага';
      const typeSel = document.createElement('select');
      typeSel.className = 'lx-cmd-select';
      for (const st of STEP_TYPES) {
        const opt = document.createElement('option');
        opt.value = st.type;
        opt.textContent = st.label;
        opt.selected = st.type === node.type;
        typeSel.append(opt);
      }
      typeSel.addEventListener('change', () => {
        const meta = STEP_TYPE_META[typeSel.value] || STEP_TYPE_META.wait;
        const nextParams = cmdSteps.defaultStepParams(meta.type, meta.argKey);
        const nextTree = cmdSteps.updateTreeNode(targetDraft.steps, stepPath, (prev) => ({
          ...prev,
          type: meta.type,
          tool: meta.tool,
          params: { ...nextParams },
          args: { ...nextParams },
        }));
        onChange(nextTree, stepPath);
      });
      typeField.append(typeLbl, typeSel);
      box.append(typeField);

      // Поля параметров под конкретный тип шага (общий редактор для карточек и дерева)
      box.append(buildStepArgsEditor(node, (patch) => {
        targetDraft.steps = cmdSteps.updateTreeNode(targetDraft.steps, stepPath, (prev) => ({
          ...prev,
          params: patch,
          args: { ...patch },
        }));
        if (targetDraft === draft) markDirty();
      }));

      return box;
    }

    function buildStepArgsEditor(node, onPatch) {
      const wrap = document.createElement('div');
      const meta = STEP_TYPE_META[node.type] || { argKey: Object.keys(node.params || {})[0] || 'text', placeholder: '' };
      const curParams = (node.params && Object.keys(node.params).length) ? node.params : (node.args || {});

      if (node.type === 'ram_trim') {
        const note = document.createElement('p');
        note.className = 'ae-step-note';
        note.style.margin = '0';
        note.textContent = 'Безопасная очистка неиспользуемой оперативной памяти Windows (без закрытия программ).';
        wrap.append(note);
        return wrap;
      }

      if (node.type === 'media') {
        const f = document.createElement('label');
        f.className = 'lx-cmd-field';
        const l = document.createElement('span');
        l.className = 'lx-cmd-field-label';
        l.textContent = 'Действие плеера';
        const sel = document.createElement('select');
        sel.className = 'lx-cmd-select';
        const curAct = String(curParams.action || 'toggle');
        for (const [val, label] of [
          ['toggle', 'Воспроизвести / Пауза'],
          ['play', 'Играть'],
          ['pause', 'Пауза'],
          ['next', 'Следующий трек'],
          ['previous', 'Предыдущий трек'],
        ]) {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = label;
          opt.selected = curAct === val;
          sel.append(opt);
        }
        sel.addEventListener('change', () => onPatch({ action: sel.value }));
        f.append(l, sel);
        wrap.append(f);
        return wrap;
      }

      if (node.type === 'click') {
        const grid = document.createElement('div');
        grid.className = 'lx-cmd-grid-2';

        const targetIn = document.createElement('input');
        targetIn.className = 'lx-cmd-input';
        targetIn.placeholder = 'Элемент / подпись кнопки';
        targetIn.value = String(curParams.target || curParams.name || '');

        const coordsWrap = document.createElement('div');
        coordsWrap.className = 'lx-cmd-grid-2';
        const xIn = document.createElement('input');
        xIn.type = 'number';
        xIn.className = 'lx-cmd-input';
        xIn.placeholder = 'X';
        xIn.value = curParams.x !== undefined ? String(curParams.x) : '';
        const yIn = document.createElement('input');
        yIn.type = 'number';
        yIn.className = 'lx-cmd-input';
        yIn.placeholder = 'Y';
        yIn.value = curParams.y !== undefined ? String(curParams.y) : '';
        coordsWrap.append(xIn, yIn);

        const syncClick = () => {
          const patch = {};
          if (targetIn.value.trim()) patch.target = targetIn.value.trim();
          if (xIn.value !== '') patch.x = Number(xIn.value);
          if (yIn.value !== '') patch.y = Number(yIn.value);
          onPatch(patch);
        };
        targetIn.addEventListener('input', syncClick);
        xIn.addEventListener('input', syncClick);
        yIn.addEventListener('input', syncClick);

        const f1 = document.createElement('label');
        f1.className = 'lx-cmd-field';
        const l1 = document.createElement('span');
        l1.className = 'lx-cmd-field-label';
        l1.textContent = 'Цель клика';
        f1.append(l1, targetIn);

        const f2 = document.createElement('div');
        f2.className = 'lx-cmd-field';
        const l2 = document.createElement('span');
        l2.className = 'lx-cmd-field-label';
        l2.textContent = 'Координаты (необяз.)';
        f2.append(l2, coordsWrap);

        grid.append(f1, f2);
        wrap.append(grid);
        return wrap;
      }

      const paramField = document.createElement('label');
      paramField.className = 'lx-cmd-field';
      const paramLbl = document.createElement('span');
      paramLbl.className = 'lx-cmd-field-label';
      paramLbl.textContent = node.type === 'url_open' ? 'Адрес сайта или вкладки (URL)'
        : node.type === 'youtube' ? 'Название трека или видео'
          : node.type === 'app_start' ? 'Программа'
            : node.type === 'hotkey' ? 'Сочетание клавиш'
              : node.type === 'volume' ? 'Громкость (%)'
                : node.type === 'wait' ? `Пауза, мс (0–${cmdSteps.WAIT_MAX_MS})`
                  : node.type === 'type_text' ? 'Текст для ввода'
                    : node.type === 'ai' ? 'Что сказать вслух'
                      : 'Параметр';
      const paramIn = document.createElement('input');
      paramIn.className = 'lx-cmd-input';
      paramIn.placeholder = meta.placeholder || '';
      const primaryKey = node.type === 'app_start' && curParams.url !== undefined ? 'url' : (meta.argKey || 'text');
      const val = curParams[primaryKey] !== undefined ? curParams[primaryKey]
        : (curParams.url ?? curParams.query ?? curParams.name ?? curParams.target ?? curParams.keys ?? curParams.percent ?? curParams.ms ?? curParams.text ?? '');
      paramIn.type = (node.type === 'volume' || node.type === 'wait') ? 'number' : 'text';
      if (node.type === 'wait') {
        paramIn.min = '0';
        paramIn.max = String(cmdSteps.WAIT_MAX_MS);
      } else if (node.type === 'volume') {
        paramIn.min = '0';
        paramIn.max = '100';
      }
      paramIn.value = String(val);
      paramIn.addEventListener('input', () => {
        const parsed = paramIn.type === 'number' && paramIn.value !== '' ? Number(paramIn.value) : paramIn.value;
        onPatch({ ...curParams, [primaryKey]: parsed });
      });
      paramField.append(paramLbl, paramIn);
      wrap.append(paramField);
      return wrap;
    }

    function renderEditableStepsPanel(targetDraft, { isMainDraft = true, onUpdate = null } = {}) {
      const section = document.createElement('div');
      section.className = 'lx-cmd-field';

      const head = document.createElement('div');
      head.className = 'lx-cmd-insp-head';
      const lbl = document.createElement('span');
      lbl.className = 'lx-cmd-field-label';
      lbl.textContent = `Шаги команды (${cmdSteps.countTreeSteps(targetDraft.steps)})`;
      head.append(lbl);
      section.append(head);

      const list = document.createElement('div');
      list.className = 'ae-step-list';

      const commit = (nextTree, refreshUi = false) => {
        targetDraft.steps = nextTree;
        if (isMainDraft) markDirty();
        if (typeof onUpdate === 'function') onUpdate();
        if (refreshUi) renderBody();
      };

      targetDraft.steps.forEach((step, idx) => {
        const stepPath = [idx];
        const card = document.createElement('div');
        const isSel = isMainDraft && selectedKind === 'step' && Array.isArray(selectedStepPath) && selectedStepPath.join('.') === String(idx);
        card.className = isSel ? 'ae-step-card is-selected' : 'ae-step-card';

        const top = document.createElement('div');
        top.className = 'ae-step-card-top';

        const num = document.createElement('span');
        num.className = 'ae-step-num';
        num.textContent = String(idx + 1);

        const typeSel = document.createElement('select');
        typeSel.className = 'lx-cmd-select';
        typeSel.setAttribute('aria-label', `Тип шага ${idx + 1}`);
        for (const st of STEP_TYPES) {
          const opt = document.createElement('option');
          opt.value = st.type;
          opt.textContent = st.label;
          opt.selected = st.type === step.type;
          typeSel.append(opt);
        }
        typeSel.addEventListener('change', () => {
          const meta = STEP_TYPE_META[typeSel.value] || STEP_TYPE_META.wait;
          const nextParams = cmdSteps.defaultStepParams(meta.type, meta.argKey);
          const nextTree = cmdSteps.updateTreeNode(targetDraft.steps, stepPath, (prev) => ({
            ...prev,
            type: meta.type,
            tool: meta.tool,
            params: { ...nextParams },
            args: { ...nextParams },
          }));
          commit(nextTree, true);
        });

        const nav = document.createElement('div');
        nav.className = 'lx-cmd-step-nav';

        const upB = document.createElement('button');
        upB.type = 'button';
        upB.className = 'lx-cmd-mini-btn';
        upB.title = 'Переместить шаг выше';
        upB.disabled = idx <= 0;
        upB.append(icon('arrowUp'));
        upB.addEventListener('click', () => {
          const moved = cmdSteps.moveTreeNode(targetDraft.steps, stepPath, -1);
          commit(moved.steps, true);
        });

        const downB = document.createElement('button');
        downB.type = 'button';
        downB.className = 'lx-cmd-mini-btn';
        downB.title = 'Переместить шаг ниже';
        downB.disabled = idx >= targetDraft.steps.length - 1;
        downB.append(icon('arrowDown'));
        downB.addEventListener('click', () => {
          const moved = cmdSteps.moveTreeNode(targetDraft.steps, stepPath, 1);
          commit(moved.steps, true);
        });

        const delB = document.createElement('button');
        delB.type = 'button';
        delB.className = 'lx-cmd-mini-btn';
        delB.title = 'Удалить шаг';
        delB.disabled = targetDraft.steps.length <= 1;
        delB.append(icon('trash'));
        delB.addEventListener('click', () => {
          const nextTree = cmdSteps.deleteTreeNode(targetDraft.steps, stepPath);
          if (isMainDraft && selectedStepPath && selectedStepPath[0] === idx) selectedStepPath = null;
          commit(nextTree, true);
        });

        nav.append(upB, downB, delB);
        top.append(num, typeSel, nav);
        card.append(top);

        card.append(buildStepArgsEditor(step, (patch) => {
          const nextTree = cmdSteps.updateTreeNode(targetDraft.steps, stepPath, (prev) => ({
            ...prev,
            params: patch,
            args: { ...patch },
          }));
          commit(nextTree, false);
        }));

        if (Array.isArray(step.children) && step.children.length) {
          const childNote = document.createElement('div');
          childNote.className = 'ae-step-note';
          childNote.textContent = `Вложенных подшагов: ${step.children.length} (раскройте в дереве слева для тонкой правки)`;
          card.append(childNote);
        }

        list.append(card);
      });

      const quickAdd = document.createElement('div');
      quickAdd.className = 'ae-step-quick-add';
      const addLabel = document.createElement('span');
      addLabel.className = 'ae-cmd-examples-lbl';
      addLabel.textContent = 'Добавить шаг:';
      quickAdd.append(addLabel);
      for (const [type, label] of [
        ['url_open', '+ Вкладка / сайт'],
        ['ram_trim', '+ Очистить ОЗУ'],
        ['youtube', '+ Музыка'],
        ['app_start', '+ Программа'],
        ['hotkey', '+ Клавиши'],
        ['wait', '+ Пауза'],
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lx-cmd-mini-btn';
        b.textContent = label;
        b.addEventListener('click', () => {
          const nextStep = makeDefaultStep(type);
          const nextTree = cmdSteps.insertTreeNode(targetDraft.steps, [], targetDraft.steps.length, nextStep);
          commit(nextTree, true);
        });
        quickAdd.append(b);
      }

      section.append(list, quickAdd);
      return section;
    }

    function renderTriggerEditor(targetDraft, hotkeyInput) {
      const section = document.createElement('div');
      section.className = 'ae-cmd-trigger-editor';
      const heading = document.createElement('span');
      heading.className = 'lx-cmd-field-label';
      heading.textContent = 'Способы автоматического запуска';
      section.append(heading);

      const triggers = cmdSteps.normalizeTriggersModel(targetDraft.triggers, targetDraft.hotkey);
      targetDraft.triggers = triggers;
      const rows = [];
      const fields = document.createElement('div');
      fields.className = 'ae-cmd-trigger-fields';

      function field(labelText, input) {
        const wrap = document.createElement('label');
        wrap.className = 'lx-cmd-field';
        const label = document.createElement('span');
        label.className = 'lx-cmd-field-label';
        label.textContent = labelText;
        wrap.append(label, input);
        return wrap;
      }

      function select(options, value, onChange) {
        const sel = document.createElement('select');
        sel.className = 'lx-cmd-select';
        for (const [val, text] of options) {
          const opt = document.createElement('option');
          opt.value = String(val);
          opt.textContent = text;
          opt.selected = String(val) === String(value);
          sel.append(opt);
        }
        sel.addEventListener('change', () => onChange(sel.value));
        return sel;
      }

      function numberInput(value, min, max, onChange) {
        const input = document.createElement('input');
        input.type = 'number';
        input.className = 'lx-cmd-input';
        input.min = String(min);
        input.max = String(max);
        input.value = String(value);
        input.addEventListener('input', () => onChange(Number(input.value)));
        return input;
      }

      function renderScheduleFields() {
        const schedule = triggers.schedule;
        const type = select([
          ['interval', 'Каждые N минут'],
          ['daily', 'Каждый день'],
          ['weekdays', 'По будням'],
          ['weekly', 'Раз в неделю'],
        ], schedule.type, (value) => {
          schedule.type = value;
          markDirty();
          renderScheduleFields();
        });
        const grid = document.createElement('div');
        grid.className = 'lx-cmd-grid-2';
        grid.append(field('Расписание', type));
        if (schedule.type === 'interval') {
          grid.append(field('Интервал, минут', numberInput(schedule.minutes, 1, 10080, (value) => {
            schedule.minutes = value;
            markDirty();
          })));
        } else {
          const at = document.createElement('input');
          at.type = 'time';
          at.className = 'lx-cmd-input';
          at.value = schedule.at;
          at.addEventListener('input', () => {
            schedule.at = at.value;
            markDirty();
          });
          grid.append(field('Время', at));
          if (schedule.type === 'weekly') {
            grid.append(field('День недели', select(
              cmdSteps.TRIGGER_WEEKDAYS.map((day) => [day.value, day.label]),
              schedule.weekday,
              (value) => { schedule.weekday = Number(value); markDirty(); },
            )));
          }
        }
        const zone = document.createElement('input');
        zone.className = 'lx-cmd-input';
        zone.value = schedule.timeZone || '';
        zone.placeholder = 'Например, Europe/Moscow';
        zone.addEventListener('input', () => {
          schedule.timeZone = zone.value.trim() || null;
          markDirty();
        });
        grid.append(field('Часовой пояс (необязательно)', zone));
        return grid;
      }

      function renderEventFields() {
        const event = triggers.event;
        const type = select(
          cmdSteps.TRIGGER_EVENT_OPTIONS.map((item) => [item.type, item.label]),
          event.eventType || cmdSteps.TRIGGER_EVENT_OPTIONS[0]?.type || 'app:startup',
          (value) => {
            event.eventType = value;
            markDirty();
            renderEventFields();
          },
        );
        const grid = document.createElement('div');
        grid.className = 'lx-cmd-grid-2';
        grid.append(field('Событие', type));
        if (event.eventType === 'user:custom') {
          const name = document.createElement('input');
          name.className = 'lx-cmd-input';
          name.value = event.eventName || '';
          name.placeholder = 'morning';
          name.addEventListener('input', () => {
            event.eventName = name.value.trim() || null;
            markDirty();
          });
          grid.append(field('Имя события', name));
        }
        const match = document.createElement('input');
        match.className = 'lx-cmd-input';
        match.value = event.match || '';
        match.placeholder = 'Совпадение в имени файла или окна';
        match.addEventListener('input', () => {
          event.match = match.value.trim() || null;
          markDirty();
        });
        grid.append(field('Фильтр (необязательно)', match));
        grid.append(field('Пауза, секунд', numberInput(event.cooldownSec, 0, 86400, (value) => {
          event.cooldownSec = value;
          markDirty();
        })));
        return grid;
      }

      function refreshFields() {
        const activeFields = [];
        if (triggers.schedule.enabled) activeFields.push(renderScheduleFields());
        if (triggers.event.enabled) activeFields.push(renderEventFields());
        fields.replaceChildren(...activeFields);
        fields.hidden = !activeFields.length;
      }

      for (const [kind, id, label] of [
        ['hotkey', 'lxCmdTrHotkeyOn', 'Горячая клавиша'],
        ['schedule', 'lxCmdTrSchedOn', 'Расписание'],
        ['event', 'lxCmdTrEventOn', 'Событие'],
      ]) {
        const row = document.createElement('div');
        row.className = 'ae-cmd-trigger-row';
        const toggleLabel = document.createElement('label');
        toggleLabel.className = 'lx-cmd-check-item';
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.id = id;
        toggle.setAttribute('role', 'switch');
        toggle.checked = Boolean(triggers[kind].enabled);
        const text = document.createElement('span');
        text.textContent = label;
        toggleLabel.append(toggle, text);
        const hint = document.createElement('span');
        hint.className = 'ae-item-meta';
        hint.textContent = cmdSteps.describeTriggerMethod(kind, triggers).text;
        toggle.addEventListener('change', () => {
          if (kind === 'hotkey' && toggle.checked && !triggers.hotkey.key) {
            toggle.checked = false;
            store.toast('Сначала укажите горячую клавишу выше', 'error');
            hotkeyInput.focus();
            return;
          }
          triggers[kind].enabled = toggle.checked;
          if (kind === 'hotkey') hotkeyInput.disabled = !toggle.checked;
          hint.textContent = cmdSteps.describeTriggerMethod(kind, triggers).text;
          markDirty();
          refreshFields();
        });
        row.append(toggleLabel, hint);
        rows.push(row);
      }

      hotkeyInput.disabled = !triggers.hotkey.enabled;
      section.append(...rows, fields);
      refreshFields();
      return section;
    }

    function renderInspectorPanel() {
      const aside = document.createElement('aside');
      aside.className = 'lx-cmd-inspector';

      if (!draft) {
        const title = document.createElement('h3');
        title.className = 'lx-cmd-insp-title';
        title.textContent = 'Выберите команду';
        const hint = document.createElement('p');
        hint.className = 'lx-ai-step-detail';
        hint.textContent = 'Нажмите на любую команду слева, чтобы посмотреть или изменить её, либо опишите новую команду выше — Nox соберёт её сам.';
        aside.append(title, hint);
        return aside;
      }

      const head = document.createElement('div');
      head.className = 'lx-cmd-insp-head';
      const title = document.createElement('h3');
      title.className = 'lx-cmd-insp-title';
      title.textContent = draft.id ? (draft.name || 'Команда') : 'Новая команда (черновик)';

      const headBtns = document.createElement('div');
      headBtns.className = 'lx-cmd-step-nav';
      if (draft.id) {
        const runBtn = document.createElement('button');
        runBtn.type = 'button';
        runBtn.className = 'lx-cmd-mini-btn is-primary';
        runBtn.append(icon('play'), spanText('Запустить'));
        runBtn.addEventListener('click', () => runCommandById(draft.id));
        headBtns.append(runBtn);
      }
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'lx-cmd-mini-btn';
      closeBtn.title = 'Свернуть панель';
      closeBtn.append(icon('x'));
      closeBtn.addEventListener('click', () => {
        inspectorOpen = false;
        renderBody();
      });
      headBtns.append(closeBtn);
      head.append(title, headBtns);
      aside.append(head);

      if (draftError) {
        const errBox = document.createElement('div');
        errBox.className = 'lx-error-box';
        errBox.textContent = draftError;
        aside.append(errBox);
      }

      // ── 1. Главное: Название и голосовая фраза на полную ширину (ничего не обрезается) ──
      const basics = document.createElement('div');
      basics.className = 'ae-cmd-simple-section';

      const nameField = document.createElement('label');
      nameField.className = 'lx-cmd-field';
      const nameLbl = document.createElement('span');
      nameLbl.className = 'lx-cmd-field-label';
      nameLbl.textContent = 'Название команды';
      const nameIn = document.createElement('input');
      nameIn.className = 'lx-cmd-input';
      nameIn.value = draft.name;
      nameIn.placeholder = 'Например: Закрыть вкладку';
      nameIn.addEventListener('input', () => {
        draft.name = nameIn.value;
        title.textContent = draft.name || (draft.id ? 'Команда' : 'Новая команда (черновик)');
        markDirty();
      });
      nameField.append(nameLbl, nameIn);

      const phraseField = document.createElement('div');
      phraseField.className = 'lx-cmd-field';
      const phHead = document.createElement('div');
      phHead.className = 'lx-cmd-insp-head';
      const mainPhraseLbl = document.createElement('span');
      mainPhraseLbl.className = 'lx-cmd-field-label';
      mainPhraseLbl.textContent = 'Что сказать Nox, чтобы запустить';
      const addPhBtn = document.createElement('button');
      addPhBtn.type = 'button';
      addPhBtn.className = 'lx-cmd-mini-btn';
      addPhBtn.textContent = '+ Ещё вариант фразы';
      addPhBtn.addEventListener('click', () => {
        draft.phrases.push('');
        markDirty();
        renderBody();
      });
      phHead.append(mainPhraseLbl, addPhBtn);

      const mainPhraseIn = document.createElement('input');
      mainPhraseIn.className = 'lx-cmd-input';
      mainPhraseIn.value = draft.phrases[0] || '';
      mainPhraseIn.placeholder = 'Например: закрой вкладку';
      mainPhraseIn.addEventListener('input', () => {
        draft.phrases[0] = mainPhraseIn.value;
        markDirty();
      });
      phraseField.append(phHead, mainPhraseIn);

      if (draft.phrases.length > 1) {
        const phList = document.createElement('div');
        phList.className = 'lx-cmd-phrases-list';
        draft.phrases.slice(1).forEach((p, relIdx) => {
          const idx = relIdx + 1;
          const row = document.createElement('div');
          row.className = 'lx-cmd-phrase-row';
          const pIn = document.createElement('input');
          pIn.className = 'lx-cmd-input';
          pIn.value = p;
          pIn.placeholder = 'Другой вариант, как вы можете сказать';
          pIn.addEventListener('input', () => {
            draft.phrases[idx] = pIn.value;
            markDirty();
          });
          const remBtn = document.createElement('button');
          remBtn.type = 'button';
          remBtn.className = 'lx-cmd-mini-btn';
          remBtn.title = 'Убрать фразу';
          remBtn.append(icon('x'));
          remBtn.addEventListener('click', () => {
            draft.phrases.splice(idx, 1);
            markDirty();
            renderBody();
          });
          row.append(pIn, remBtn);
          phList.append(row);
        });
        phraseField.append(phList);
      }

      basics.append(nameField, phraseField);
      aside.append(basics);

      // ── 2. Что сделать: понятные шаги ──────────────────────────
      aside.append(renderEditableStepsPanel(draft, { isMainDraft: true }));

      // Тонкая настройка вложенного шага, если выбран подшаг глубже 1-го уровня в дереве
      if (selectedKind === 'step' && Array.isArray(selectedStepPath) && selectedStepPath.length > 1) {
        const stepSec = buildStepEditorSection(draft, selectedStepPath, (nextTree, nextPath) => {
          draft.steps = nextTree;
          selectedStepPath = nextPath;
          markDirty();
          renderBody();
        });
        if (stepSec) aside.append(stepSec);
      }

      // ── 3. Активность и основные кнопки ────────────────────────
      const actionBar = document.createElement('div');
      actionBar.className = 'ae-cmd-simple-foot';

      const activeLbl = document.createElement('label');
      activeLbl.className = 'lx-cmd-check-item';
      const activeChk = document.createElement('input');
      activeChk.type = 'checkbox';
      activeChk.checked = draft.enabled !== false;
      activeChk.addEventListener('change', () => {
        draft.enabled = activeChk.checked;
        markDirty();
      });
      activeLbl.append(activeChk, spanText('Команда активна'));

      const footBtns = document.createElement('div');
      footBtns.className = 'lx-cmd-step-nav';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'lx-cmd-mini-btn';
      cancelBtn.textContent = !draft.id ? 'Закрыть' : 'Отмена';
      cancelBtn.disabled = !dirty && Boolean(draft.id);
      cancelBtn.addEventListener('click', cancelDraftChanges);

      const applySaveBtn = document.createElement('button');
      applySaveBtn.type = 'button';
      applySaveBtn.className = 'lx-cmd-mini-btn is-primary';
      applySaveBtn.textContent = !draft.id ? 'Сохранить команду' : 'Сохранить';
      applySaveBtn.addEventListener('click', saveActiveDraft);
      footBtns.append(cancelBtn, applySaveBtn);

      actionBar.append(activeLbl, footBtns);
      aside.append(actionBar);

      // ── 4. Дополнительные настройки (свёрнуты по умолчанию, чтобы не перегружать экран) ──
      const adv = document.createElement('details');
      adv.className = 'ae-cmd-advanced';
      const advSum = document.createElement('summary');
      advSum.className = 'ae-cmd-advanced-summary';
      const advMeta = [draft.folder, draft.hotkey, draft.program].filter(Boolean).join(' · ');
      advSum.textContent = advMeta ? `Дополнительно (${advMeta})` : 'Дополнительные настройки';

      const advBody = document.createElement('div');
      advBody.className = 'ae-cmd-advanced-body';

      const gridMid = document.createElement('div');
      gridMid.className = 'lx-cmd-grid-2';

      const folderField = document.createElement('label');
      folderField.className = 'lx-cmd-field';
      const folderLbl = document.createElement('span');
      folderLbl.className = 'lx-cmd-field-label';
      folderLbl.textContent = 'Папка';
      const folderIn = document.createElement('input');
      folderIn.className = 'lx-cmd-input';
      folderIn.value = draft.folder || '';
      folderIn.placeholder = 'Без папки';
      folderIn.addEventListener('input', () => {
        draft.folder = folderIn.value;
        markDirty();
      });
      folderField.append(folderLbl, folderIn);

      const hkField = document.createElement('label');
      hkField.className = 'lx-cmd-field';
      const hkLbl = document.createElement('span');
      hkLbl.className = 'lx-cmd-field-label';
      hkLbl.textContent = 'Горячая клавиша';
      const hkIn = document.createElement('input');
      hkIn.id = 'lxCmdHotkey';
      hkIn.className = 'lx-cmd-input';
      hkIn.value = draft.hotkey || '';
      hkIn.placeholder = 'Ctrl+Alt+1';
      hkIn.addEventListener('input', () => {
        draft.hotkey = hkIn.value;
        draft.triggers.hotkey.key = hkIn.value.trim() || null;
        draft.triggers.hotkey.enabled = Boolean(hkIn.value.trim());
        markDirty();
      });
      hkField.append(hkLbl, hkIn);
      gridMid.append(folderField, hkField);

      const progField = document.createElement('label');
      progField.className = 'lx-cmd-field';
      const progLbl = document.createElement('span');
      progLbl.className = 'lx-cmd-field-label';
      progLbl.textContent = 'Только в программе (необязательно)';
      const progIn = document.createElement('input');
      progIn.className = 'lx-cmd-input';
      progIn.value = draft.program || '';
      progIn.placeholder = 'Chrome, OBS, Photoshop…';
      progIn.addEventListener('input', () => {
        draft.program = progIn.value;
        markDirty();
      });
      progField.append(progLbl, progIn);

      // Необязательные слова перед фразой
      const optBox = document.createElement('div');
      optBox.className = 'lx-cmd-field';
      const optHead = document.createElement('div');
      optHead.className = 'lx-cmd-insp-head';
      const optLbl = document.createElement('span');
      optLbl.className = 'lx-cmd-field-label';
      optLbl.textContent = 'Необязательные слова перед фразой';
      const optPreset = document.createElement('button');
      optPreset.type = 'button';
      optPreset.className = 'lx-cmd-mini-btn';
      optPreset.textContent = '+ Базовые глаголы';
      const optIn = document.createElement('input');
      optIn.className = 'lx-cmd-input';
      optIn.placeholder = 'открой, запусти, включи, пожалуйста';
      optIn.value = (Array.isArray(draft.optionalPhrases) ? draft.optionalPhrases : []).join(', ');
      optIn.addEventListener('input', () => {
        draft.optionalPhrases = optIn.value.split(',').map((s) => s.trim()).filter(Boolean);
        markDirty();
      });
      optPreset.addEventListener('click', () => {
        const cur = new Set(Array.isArray(draft.optionalPhrases) ? draft.optionalPhrases : []);
        for (const w of ['открой', 'запусти', 'включи', 'перейди в', 'пожалуйста']) cur.add(w);
        draft.optionalPhrases = [...cur];
        optIn.value = draft.optionalPhrases.join(', ');
        markDirty();
      });
      optHead.append(optLbl, optPreset);
      optBox.append(optHead, optIn);

      // Проверка распознавания фразы
      const testBox = document.createElement('div');
      testBox.className = 'lx-cmd-field';
      const testLbl = document.createElement('span');
      testLbl.className = 'lx-cmd-field-label';
      testLbl.textContent = 'Проверить голосовую фразу';
      const testIn = document.createElement('input');
      testIn.className = 'lx-cmd-input';
      testIn.placeholder = 'Напишите, как бы вы сказали вслух…';
      const testOut = document.createElement('span');
      testOut.className = 'ae-item-meta';
      const normText = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
      testIn.addEventListener('input', () => {
        const spoken = normText(testIn.value);
        if (!spoken) { testOut.textContent = ''; return; }
        const basePhrases = (draft.phrases || []).map(normText).filter(Boolean);
        const optVerbs = ['открой', 'запусти', 'включи', 'перейди в', 'пожалуйста', ...(draft.optionalPhrases || [])].map(normText).filter(Boolean);
        let cleaned = spoken;
        for (const v of optVerbs) {
          if (cleaned.startsWith(`${v} `)) cleaned = cleaned.slice(v.length + 1).trim();
        }
        const matched = basePhrases.some((p) => p === spoken || p === cleaned);
        testOut.textContent = matched ? 'Совпадает — команда сработает' : 'Не совпадает с фразами этой команды';
      });
      testBox.append(testLbl, testIn, testOut);

      const confirmLbl = document.createElement('label');
      confirmLbl.className = 'lx-cmd-check-item';
      const confirmChk = document.createElement('input');
      confirmChk.type = 'checkbox';
      confirmChk.checked = Boolean(draft.confirm);
      confirmChk.addEventListener('change', () => {
        draft.confirm = confirmChk.checked;
        markDirty();
      });
      confirmLbl.append(confirmChk, spanText('Спрашивать подтверждение перед запуском'));

      const advFoot = document.createElement('div');
      advFoot.className = 'lx-cmd-insp-footer';
      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'lx-cmd-mini-btn';
      previewBtn.textContent = 'Проверить шаги';
      previewBtn.addEventListener('click', () => {
        const lines = cmdSteps.describeSteps(draft.steps, toolTitle, argsBrief);
        store.toast(lines.length ? lines.join(' → ') : 'Шагов пока нет');
      });
      advFoot.append(previewBtn);
      if (draft.id) {
        const delCmdBtn = document.createElement('button');
        delCmdBtn.type = 'button';
        delCmdBtn.className = 'lx-cmd-mini-btn is-danger';
        delCmdBtn.textContent = 'Удалить команду';
        delCmdBtn.addEventListener('click', () => deleteSelectedNode());
        advFoot.append(delCmdBtn);
      }

      advBody.append(gridMid, renderTriggerEditor(draft, hkIn), progField, optBox, testBox, confirmLbl, advFoot);
      adv.append(advSum, advBody);
      aside.append(adv);

      return aside;
    }

    // ── «Опишите словами»: шаги 1 Описание -> 2 Проверка -> 3 Готово ──
    async function runAiDescribeAssemble() {
      const desc = aiDescription.trim();
      if (!desc) {
        aiError = 'Опишите словами, что должна делать команда.';
        renderBody();
        return;
      }
      if (!bridge.has('buildCommandFromText')) {
        aiError = 'Сборщик команд сейчас недоступен.';
        renderBody();
        return;
      }
      aiBusy = true;
      aiError = '';
      aiMissing = [];
      renderBody();
      try {
        const res = await bridge.call('buildCommandFromText', { text: desc });
        aiBusy = false;
        if (!res || res.ok === false) {
          aiError = (res && res.error) || 'Не удалось собрать команду из описания.';
          aiMissing = res && Array.isArray(res.missing) ? res.missing : [];
          aiDraft = null;
          aiStep = aiMissing.length ? 2 : 1;
          renderBody();
          return;
        }
        const cmd = res.command || {};
        const normSteps = cmdSteps.normalizeStepTree(Array.isArray(cmd.steps) ? cmd.steps : []);
        aiMissing = Array.isArray(res.missing) ? res.missing : [];
        if (!normSteps.length) {
          aiDraft = null;
          aiStep = 2;
          aiError = aiMissing.length
            ? 'Не найдено подходящих действий в каталоге.'
            : 'Опишите конкретное действие (например: открыть программу, нажать клавиши, изменить громкость).';
          renderBody();
          return;
        }
        aiDraft = {
          name: String(cmd.name || desc.slice(0, 48)),
          program: cmd.program ? String(cmd.program) : '',
          phrases: Array.isArray(cmd.phrases) && cmd.phrases.length ? cmd.phrases.map(String) : [desc.toLowerCase()],
          hotkey: cmd.hotkey ? String(cmd.hotkey) : '',
          confirm: Boolean(cmd.confirm),
          steps: normSteps.map((step) => ({ step, checked: true })),
        };
        aiStep = 2;
        renderBody();
      } catch (err) {
        aiBusy = false;
        aiError = bridge.errText(err);
        renderBody();
      }
    }

    function renderDescribeTab() {
      const wrap = document.createElement('div');
      wrap.className = 'lx-ai-card';

      // Шаги 1 Описание -> 2 Проверка -> 3 Готово
      const stepper = document.createElement('div');
      stepper.className = 'lx-stepper';
      const STEP_DEFS = [
        [1, 'Описание'],
        [2, 'Проверка'],
        [3, 'Готово'],
      ];
      for (const [num, title] of STEP_DEFS) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.id = `lxDescribeStep_${num}`;
        const active = aiStep === num;
        const done = aiStep > num;
        pill.className = 'lx-stepper-pill' + (active ? ' is-active' : '') + (done ? ' is-done' : '');
        const badge = document.createElement('span');
        badge.className = 'lx-stepper-num';
        badge.textContent = String(num);
        const lbl = document.createElement('span');
        lbl.textContent = title;
        pill.append(badge, lbl);
        pill.addEventListener('click', () => {
          if (num === 1 || (num === 2 && (aiDraft || aiMissing.length)) || (num === 3 && aiDraft)) {
            aiStep = num;
            renderBody();
          }
        });
        stepper.append(pill);
      }
      wrap.append(stepper);

      if (aiError) {
        const err = document.createElement('div');
        err.className = 'lx-error-box';
        err.textContent = aiError;
        wrap.append(err);
      }

      if (aiStep === 1) {
        const f = document.createElement('label');
        f.className = 'lx-cmd-field';
        const lbl = document.createElement('span');
        lbl.className = 'lx-cmd-field-label';
        lbl.textContent = 'Опишите сценарий простыми словами';
        const ta = document.createElement('textarea');
        ta.id = 'lxDescribeInput';
        ta.className = 'lx-cmd-textarea';
        ta.placeholder = 'Например: Открытие вкладки youtube.com, очищение оперативной памяти и музыку moonlight';
        ta.value = aiDescription;
        ta.addEventListener('input', () => { aiDescription = ta.value; });
        f.append(lbl, ta);

        const examples = document.createElement('div');
        examples.className = 'lx-cmd-step-nav';
        for (const sample of [
          'Открытие вкладки youtube.com, очищение оперативной памяти и музыку moonlight',
          'Открой Блокнот и подожди 2 секунды',
          'Открой Chrome и сделай громкость 40%',
        ]) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'lx-cmd-mini-btn';
          chip.textContent = sample;
          chip.addEventListener('click', () => {
            aiDescription = sample;
            ta.value = sample;
          });
          examples.append(chip);
        }

        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.id = 'lxDescribeBuildBtn';
        goBtn.className = 'lx-pill-btn lx-pill-primary';
        goBtn.disabled = aiBusy;
        goBtn.append(icon('sparkles'), spanText(aiBusy ? 'Собираю из действий…' : 'Собрать из действий'));
        goBtn.addEventListener('click', runAiDescribeAssemble);

        wrap.append(f, examples, goBtn);
        return wrap;
      }

      if (aiStep === 2) {
        if (aiMissing.length) {
          const miss = document.createElement('div');
          miss.className = 'lx-missing-box';
          miss.textContent = `Не удалось подобрать из каталога: ${aiMissing.join(' · ')}. Недостающие действия не добавлены.`;
          wrap.append(miss);
        }

        if (!aiDraft || !aiDraft.steps.length) {
          const back = document.createElement('button');
          back.type = 'button';
          back.className = 'lx-pill-btn lx-pill-secondary';
          back.textContent = '← Изменить описание';
          back.addEventListener('click', () => {
            aiStep = 1;
            aiError = '';
            renderBody();
          });
          wrap.append(back);
          return wrap;
        }

        const metaGrid = document.createElement('div');
        metaGrid.className = 'lx-cmd-grid-2';

        const nField = document.createElement('label');
        nField.className = 'lx-cmd-field';
        const nLbl = document.createElement('span');
        nLbl.className = 'lx-cmd-field-label';
        nLbl.textContent = 'Название команды';
        const nIn = document.createElement('input');
        nIn.className = 'lx-cmd-input';
        nIn.value = aiDraft.name;
        nIn.addEventListener('input', () => { aiDraft.name = nIn.value; });
        nField.append(nLbl, nIn);

        const pField = document.createElement('label');
        pField.className = 'lx-cmd-field';
        const pLbl = document.createElement('span');
        pLbl.className = 'lx-cmd-field-label';
        pLbl.textContent = 'Фраза запуска';
        const pIn = document.createElement('input');
        pIn.className = 'lx-cmd-input';
        pIn.value = aiDraft.phrases[0] || '';
        pIn.addEventListener('input', () => { aiDraft.phrases[0] = pIn.value; });
        pField.append(pLbl, pIn);

        metaGrid.append(nField, pField);
        wrap.append(metaGrid);

        const list = document.createElement('div');
        list.className = 'lx-ai-checklist';
        aiDraft.steps.forEach((item, idx) => {
          const row = document.createElement('label');
          row.className = 'lx-ai-step-row';
          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = item.checked;
          chk.addEventListener('change', () => { item.checked = chk.checked; });

          const info = document.createElement('div');
          info.className = 'lx-ai-step-main';
          const vis = stepVisual(item.step);
          const t = document.createElement('span');
          t.className = 'lx-ai-step-title';
          t.textContent = `${idx + 1}. ${vis.label}`;
          const d = document.createElement('span');
          d.className = 'lx-ai-step-detail';
          d.textContent = `Тип: ${STEP_TYPE_META[item.step.type]?.label || item.step.type}`;
          info.append(t, d);

          row.append(chk, icon(vis.iconName, 'lx-tree-row-ico'), info);
          list.append(row);
        });
        wrap.append(list);

        const nav = document.createElement('div');
        nav.className = 'lx-cmd-insp-footer';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'lx-pill-btn lx-pill-secondary';
        backBtn.textContent = '← К описанию';
        backBtn.addEventListener('click', () => { aiStep = 1; renderBody(); });

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.id = 'lxDescribeNextBtn';
        nextBtn.className = 'lx-pill-btn lx-pill-primary';
        nextBtn.textContent = 'Далее →';
        nextBtn.addEventListener('click', () => {
          const kept = aiDraft.steps.filter((s) => s.checked);
          if (!kept.length) {
            aiError = 'Оставьте хотя бы один шаг с галочкой.';
            renderBody();
            return;
          }
          aiError = '';
          aiStep = 3;
          renderBody();
        });
        nav.append(backBtn, nextBtn);
        wrap.append(nav);
        return wrap;
      }

      // Step 3: Готово
      const chosenSteps = aiDraft ? aiDraft.steps.filter((s) => s.checked).map((s) => s.step) : [];
      const sumTitle = document.createElement('h3');
      sumTitle.className = 'lx-cmd-insp-title';
      sumTitle.textContent = `Готово к сохранению: «${aiDraft?.name || 'Новая команда'}»`;
      const sumSub = document.createElement('p');
      sumSub.className = 'lx-ai-step-detail';
      sumSub.textContent = `Фраза: «${aiDraft?.phrases?.[0] || ''}» · Шагов: ${chosenSteps.length}`;

      const previewList = document.createElement('div');
      previewList.className = 'lx-ai-checklist';
      for (const line of cmdSteps.describeSteps(chosenSteps, toolTitle, argsBrief)) {
        const row = document.createElement('div');
        row.className = 'lx-ai-step-row';
        row.textContent = line;
        previewList.append(row);
      }

      const actions = document.createElement('div');
      actions.className = 'lx-cmd-insp-footer';
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'lx-pill-btn lx-pill-secondary';
      prevBtn.textContent = '← Назад к проверке';
      prevBtn.addEventListener('click', () => { aiStep = 2; renderBody(); });

      const commitBtn = document.createElement('button');
      commitBtn.type = 'button';
      commitBtn.id = 'lxDescribeSaveBtn';
      commitBtn.className = 'lx-pill-btn lx-pill-primary';
      commitBtn.textContent = 'Сохранить команду';
      commitBtn.addEventListener('click', async () => {
        if (!aiDraft || !chosenSteps.length) return;
        const payload = buildSavePayload({
          id: null,
          name: aiDraft.name,
          program: aiDraft.program,
          phrases: aiDraft.phrases,
          hotkey: aiDraft.hotkey,
          confirm: aiDraft.confirm,
          folder: '',
          enabled: true,
          steps: chosenSteps,
          origin: 'ai',
        });
        const res = await saveCommandPayload(payload);
        if (!res.ok) {
          aiError = res.error;
          renderBody();
          store.toast(res.error, 'error');
          return;
        }
        const savedId = res.command && res.command.id ? res.command.id : null;
        aiStep = 1;
        aiDescription = '';
        aiDraft = null;
        aiMissing = [];
        viewMode = 'tree';
        inspectorOpen = true;
        if (savedId) selectCommandById(savedId, true);
        store.toast(`Команда «${payload.name}» сохранена`, 'ok');
        renderView();
      });

      actions.append(prevBtn, commitBtn);
      wrap.append(sumTitle, sumSub, previewList, actions);
      return wrap;
    }

    function renderSayTab() {
      const card = document.createElement('div');
      card.className = 'lx-ai-card';
      const title = document.createElement('h3');
      title.className = 'lx-cmd-insp-title';
      title.textContent = 'Скажите команду голосом';
      const hint = document.createElement('p');
      hint.className = 'lx-ai-step-detail';
      hint.textContent = 'Нажмите микрофон и произнесите сценарий, например: «Открой калькулятор и подожди 2 секунды». Используется встроенное распознавание Windows.';

      const active = Boolean(voiceTarget && voiceTarget.mode === 'say');
      const micBtn = document.createElement('button');
      micBtn.type = 'button';
      micBtn.className = active ? 'lx-pill-btn lx-pill-secondary' : 'lx-pill-btn lx-pill-primary';
      micBtn.append(icon(active ? 'stop' : 'mic'), spanText(active ? 'Остановить запись' : 'Начать запись голосом'));
      micBtn.addEventListener('click', () => {
        if (active) stopVoiceCapture(true);
        else startVoiceCapture({ mode: 'say' });
      });

      card.append(title, hint, micBtn);
      return card;
    }

    function renderWriteTab() {
      if (!writeDraft) resetWriteDraft();
      const card = document.createElement('div');
      card.className = 'lx-ai-card';

      if (draftError) {
        const err = document.createElement('div');
        err.className = 'lx-error-box';
        err.textContent = draftError;
        card.append(err);
      }

      const top = document.createElement('div');
      top.className = 'lx-cmd-grid-2';

      const nField = document.createElement('label');
      nField.className = 'lx-cmd-field';
      const nLbl = document.createElement('span');
      nLbl.className = 'lx-cmd-field-label';
      nLbl.textContent = 'Название';
      const nIn = document.createElement('input');
      nIn.className = 'lx-cmd-input';
      nIn.value = writeDraft.name;
      nIn.placeholder = 'Например: Утренний набор';
      nIn.addEventListener('input', () => { writeDraft.name = nIn.value; });
      nField.append(nLbl, nIn);

      const pField = document.createElement('label');
      pField.className = 'lx-cmd-field';
      const pLbl = document.createElement('span');
      pLbl.className = 'lx-cmd-field-label';
      pLbl.textContent = 'Фраза запуска';
      const pIn = document.createElement('input');
      pIn.className = 'lx-cmd-input';
      pIn.value = writeDraft.phrases[0] || '';
      pIn.placeholder = 'Например: доброе утро';
      pIn.addEventListener('input', () => { writeDraft.phrases[0] = pIn.value; });
      pField.append(pLbl, pIn);

      top.append(nField, pField);
      card.append(top);

      card.append(renderEditableStepsPanel(writeDraft, { isMainDraft: false }));

      const foot = document.createElement('div');
      foot.className = 'lx-cmd-insp-footer';
      const cancelB = document.createElement('button');
      cancelB.type = 'button';
      cancelB.className = 'lx-pill-btn lx-pill-secondary';
      cancelB.textContent = 'Отмена';
      cancelB.addEventListener('click', () => {
        resetWriteDraft();
        viewMode = 'tree';
        renderView();
      });
      const saveB = document.createElement('button');
      saveB.type = 'button';
      saveB.className = 'lx-pill-btn lx-pill-primary';
      saveB.textContent = 'Сохранить команду';
      saveB.addEventListener('click', saveWriteDraft);
      foot.append(cancelB, saveB);
      card.append(foot);

      return card;
    }

    function renderNewPanel() {
      const shell = document.createElement('div');
      shell.className = 'lx-new-shell';

      const tabs = document.createElement('div');
      tabs.className = 'lx-new-tabs';
      for (const [id, label] of [
        ['say', 'Скажите'],
        ['write', 'Напишите'],
        ['describe', 'Опишите словами'],
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.id = `lxNewTab_${id}`;
        b.className = newSubTab === id ? 'lx-new-tab is-active' : 'lx-new-tab';
        b.textContent = label;
        b.addEventListener('click', () => {
          newSubTab = id;
          draftError = '';
          renderBody();
        });
        tabs.append(b);
      }
      shell.append(tabs);

      if (newSubTab === 'say') shell.append(renderSayTab());
      else if (newSubTab === 'write') shell.append(renderWriteTab());
      else shell.append(renderDescribeTab());

      return shell;
    }

    // ── Готовые паки: просмотр состава, выборочная установка/удаление и добавление с Nox ──
    function openPackModal(pack) {
      if (!window.NoxAetherPackModal) return;
      window.NoxAetherPackModal.openPackInspectorModal({
        pack,
        store,
        bridge,
        onApplied: async () => {
          await Promise.all([loadPacks(), loadMyCommands()]);
          renderBody();
        },
        onDraftCreated: (cmd) => openDraft(cmd),
      });
    }

    function openDraft(cmd) {
      if (!cmd || typeof cmd !== 'object') return;
      const builtDraft = normCmd({
        ...cmd,
        id: null,
        enabled: true,
        origin: 'ai',
        folder: cmd.folder || '',
        steps: Array.isArray(cmd.steps) ? cmd.steps : [],
      });
      selectedCommandId = null;
      selectedKind = 'command';
      selectedStepPath = builtDraft.steps.length ? [0] : null;
      draft = builtDraft;
      savedSnapshot = null;
      dirty = true;
      draftError = '';
      inspectorOpen = true;
      viewMode = 'tree';
      voiceBannerIsError = false;
      voiceBannerText = `Нокс собрал команду «${builtDraft.name}». Проверьте шаги и нажмите «Сохранить».`;
      syncVoiceBanner();
      renderView();
    }

    function renderPacksPanel() {
      const grid = document.createElement('div');
      grid.className = 'lx-cmd-packs-grid';
      if (!packsList.length) {
        const empty = document.createElement('div');
        empty.className = 'lx-empty-box';
        empty.textContent = 'Паки команд загружаются или отсутствуют.';
        grid.append(empty);
        return grid;
      }

      for (const p of packsList) {
        const total = Number(p.total) || 0;
        const installed = Number(p.installed) || 0;
        const done = total > 0 && installed >= total;

        const card = document.createElement('article');
        card.className = 'lx-cmd-pack-card is-clickable';
        card.dataset.packId = p.id;
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.setAttribute('aria-label', `Пак команд ${p.title || p.id}: открыть список команд`);

        const title = document.createElement('strong');
        title.textContent = p.title || p.id;
        const desc = document.createElement('span');
        desc.className = 'lx-ai-step-detail';
        desc.textContent = p.hint || p.description || '';

        // Короткий предпросмотр первых 2-3 команд прямо на карточке
        const previewCmds = Array.isArray(p.commands) ? p.commands.slice(0, 3).map((c) => c.name).filter(Boolean) : [];
        const preview = document.createElement('span');
        preview.className = 'ae-pack-card-preview';
        preview.textContent = previewCmds.length
          ? `${previewCmds.join(' · ')}${total > previewCmds.length ? ` и ещё ${total - previewCmds.length}` : ''}`
          : '';

        const foot = document.createElement('div');
        foot.className = 'lx-cmd-pack-foot';
        const cnt = document.createElement('span');
        cnt.className = 'lx-tree-row-meta';
        cnt.textContent = done ? `Установлено ${installed}/${total}` : `${installed} из ${total}`;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = done ? 'lx-cmd-mini-btn' : 'lx-cmd-mini-btn is-primary';
        btn.textContent = done ? 'Настроить' : 'Открыть и выбрать';
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openPackModal(p);
        });

        card.addEventListener('click', () => openPackModal(p));
        card.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            openPackModal(p);
          }
        });

        foot.append(cnt, btn);
        card.append(title, desc, ...(preview.textContent ? [preview] : []), foot);
        grid.append(card);
      }

      return grid;
    }

    // ── Журнал запусков и триггеры ───────────────────────────────
    async function reloadLaunches() {
      await Promise.allSettled([loadLaunches(), loadMyCommands()]);
      renderBody();
    }

    async function toggleLaunchTrigger(row, kind, enabled, control) {
      if (!bridge.has('updateCommandTriggers')) return;
      if (kind === 'hotkey' && enabled && !row.triggers.hotkey.key) {
        control.checked = false;
        store.toast('Сначала укажите горячую клавишу в настройках команды', 'error');
        await openCommand(row.id);
        setTimeout(() => document.getElementById('lxCmdHotkey')?.focus(), 50);
        return;
      }
      const triggers = cmdSteps.normalizeTriggersModel(row.triggers, null);
      triggers[kind].enabled = enabled;
      const errors = cmdSteps.validateTriggersDraft(triggers, commandsList, row.id);
      if (errors.length) {
        control.checked = !enabled;
        store.toast(errors[0], 'error');
        return;
      }
      control.disabled = true;
      try {
        const result = await bridge.call('updateCommandTriggers', row.id, triggers);
        if (!result || result.ok === false) throw new Error((result && result.error) || 'не удалось сохранить настройку');
        store.toast(`Способ запуска «${row[kind].title}» ${enabled ? 'включён' : 'выключен'}`, 'ok');
        await reloadLaunches();
      } catch (err) {
        control.checked = !enabled;
        store.toast(`Не получилось обновить способ запуска: ${bridge.errText(err)}`, 'error');
      } finally {
        control.disabled = false;
      }
    }

    async function testLaunchTrigger(row, kind, button) {
      if (!bridge.has('triggerCommandLaunch')) return;
      button.disabled = true;
      try {
        const result = await bridge.call('triggerCommandLaunch', { id: row.id, trigger: kind });
        const message = (result && (result.reason || result.error)) || (result && result.ok ? 'выполнена' : 'не выполнена');
        store.toast(`«${row.name}» (${kind === 'manual' ? 'вручную' : row[kind].title}): ${message}`, result && result.ok ? 'ok' : 'error');
        await reloadLaunches();
      } catch (err) {
        store.toast(`Ошибка проверки запуска: ${bridge.errText(err)}`, 'error');
      } finally {
        button.disabled = false;
      }
    }

    async function fireLaunchEvent(typeSelect, nameInput, button) {
      if (!bridge.has('fireCommandEvent')) return;
      const eventType = typeSelect.value;
      const eventName = nameInput.value.trim();
      button.disabled = true;
      try {
        const result = await bridge.call('fireCommandEvent', { eventType, eventName });
        const matched = Number(result && result.matched) || 0;
        const ran = Number(result && result.ran) || 0;
        store.toast(matched
          ? `Событие отправлено: сработало команд ${ran} из ${matched}`
          : 'Нет включённых команд для этого события', matched && ran > 0 ? 'ok' : undefined);
        await reloadLaunches();
      } catch (err) {
        store.toast(`Не удалось отправить событие: ${bridge.errText(err)}`, 'error');
      } finally {
        button.disabled = false;
      }
    }

    async function clearLaunchLog(button) {
      if (!bridge.has('clearCommandLaunchLog')) return;
      button.disabled = true;
      try {
        const result = await bridge.call('clearCommandLaunchLog', null);
        if (!result || result.ok === false) throw new Error((result && result.error) || 'журнал не очистился');
        store.toast('Журнал запусков очищен', 'ok');
        await reloadLaunches();
      } catch (err) {
        store.toast(`Не удалось очистить журнал: ${bridge.errText(err)}`, 'error');
      } finally {
        button.disabled = false;
      }
    }

    function renderLaunchesPanel() {
      const shell = document.createElement('div');
      shell.className = 'lx-new-shell lx-launch-panel';
      const rawLog = launchOverview && Array.isArray(launchOverview.log) ? launchOverview.log : [];
      const commandSource = launchOverview && Array.isArray(launchOverview.commands) ? launchOverview.commands : commandsList;
      const matrixData = cmdSteps.buildLaunchMatrix(commandSource, rawLog);
      const query = searchQuery.trim().toLowerCase();
      const matrixRows = matrixData.rows.filter((row) => !query || `${row.name} ${row.folder || ''}`.toLowerCase().includes(query));

      const controls = document.createElement('div');
      controls.className = 'lx-cmd-step-nav lx-launch-controls';

      const stSel = document.createElement('select');
      stSel.className = 'lx-cmd-select';
      stSel.setAttribute('aria-label', 'Фильтр журнала по статусу');
      for (const [val, label] of [
        ['all', 'Все статусы'],
        ['succeeded', 'Выполнена'],
        ['partial', 'Частично'],
        ['failed', 'Ошибка'],
        ['blocked', 'Заблокирована'],
        ['cancelled', 'Отменена'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        opt.selected = logFilterStatus === val;
        stSel.append(opt);
      }
      stSel.addEventListener('change', () => { logFilterStatus = stSel.value; renderBody(); });

      const trSel = document.createElement('select');
      trSel.className = 'lx-cmd-select';
      trSel.setAttribute('aria-label', 'Фильтр журнала по способу запуска');
      for (const [val, label] of [
        ['all', 'Все триггеры'],
        ['phrase', 'По фразе'],
        ['hotkey', 'Клавиша'],
        ['schedule', 'Расписание'],
        ['event', 'Событие'],
        ['manual', 'Вручную'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        opt.selected = logFilterTrigger === val;
        trSel.append(opt);
      }
      trSel.addEventListener('change', () => { logFilterTrigger = trSel.value; renderBody(); });

      const refreshB = document.createElement('button');
      refreshB.type = 'button';
      refreshB.className = 'lx-cmd-mini-btn';
      refreshB.textContent = 'Обновить';
      refreshB.addEventListener('click', reloadLaunches);

      const clearB = document.createElement('button');
      clearB.type = 'button';
      clearB.id = 'lxLaunchClear';
      clearB.className = 'lx-cmd-mini-btn is-danger';
      clearB.textContent = 'Очистить журнал';
      clearB.disabled = !bridge.has('clearCommandLaunchLog');
      clearB.addEventListener('click', () => clearLaunchLog(clearB));
      controls.append(stSel, trSel, refreshB, clearB);
      shell.append(controls);

      const stats = document.createElement('div');
      stats.id = 'lxLaunchStats';
      stats.className = 'lx-launch-stats';
      for (const text of [
        `Команд: ${matrixData.summary.totalCommands || 0}`,
        `Горячих клавиш: ${matrixData.summary.withHotkey || 0}`,
        `По расписанию: ${matrixData.summary.withSchedule || 0}`,
        `По событию: ${matrixData.summary.withEvent || 0}`,
      ]) stats.append(spanText(text));
      if (matrixData.summary.recentProblems) {
        const warning = spanText(`Пропусков и ошибок: ${matrixData.summary.recentProblems}`);
        warning.className = 'is-warn';
        stats.append(warning);
      }
      shell.append(stats);

      const eventBar = document.createElement('div');
      eventBar.className = 'lx-cmd-step-nav lx-launch-event-bar';
      const eventType = document.createElement('select');
      eventType.id = 'lxLaunchEventType';
      eventType.className = 'lx-cmd-select';
      eventType.setAttribute('aria-label', 'Событие для проверки');
      for (const item of cmdSteps.TRIGGER_EVENT_OPTIONS) {
        const opt = document.createElement('option');
        opt.value = item.type;
        opt.textContent = item.label;
        eventType.append(opt);
      }
      const eventName = document.createElement('input');
      eventName.id = 'lxLaunchEventName';
      eventName.className = 'lx-cmd-input';
      eventName.placeholder = 'Имя события';
      eventName.hidden = eventType.value !== 'user:custom';
      eventType.addEventListener('change', () => { eventName.hidden = eventType.value !== 'user:custom'; });
      const fireB = document.createElement('button');
      fireB.type = 'button';
      fireB.id = 'lxLaunchFireEvent';
      fireB.className = 'lx-cmd-mini-btn';
      fireB.textContent = 'Отправить событие';
      fireB.disabled = !bridge.has('fireCommandEvent');
      fireB.addEventListener('click', () => fireLaunchEvent(eventType, eventName, fireB));
      eventBar.append(spanText('Проверить событие'), eventType, eventName, fireB);
      shell.append(eventBar);

      const matrix = document.createElement('div');
      matrix.id = 'lx-launch-matrix';
      matrix.className = 'lx-launch-matrix';
      if (!matrixRows.length) {
        const empty = document.createElement('div');
        empty.className = 'lx-empty-box';
        empty.textContent = commandsList.length || commandSource.length ? 'По этому запросу команды не найдены.' : 'Команд пока нет.';
        matrix.append(empty);
      }
      for (const row of matrixRows) {
        const card = document.createElement('article');
        card.className = `lx-launch-card${row.commandEnabled ? '' : ' is-disabled'}`;
        card.dataset.commandId = row.id;

        const head = document.createElement('div');
        head.className = 'lx-launch-card-head';
        const identity = document.createElement('div');
        identity.className = 'lx-launch-identity';
        const name = document.createElement('button');
        name.type = 'button';
        name.className = 'lx-launch-name';
        name.textContent = row.name;
        name.title = 'Настроить команду';
        name.addEventListener('click', () => openCommand(row.id));
        identity.append(name);
        if (row.folder) identity.append(spanText(row.folder));
        if (!row.commandEnabled) {
          const off = spanText('Команда выключена');
          off.className = 'lx-launch-badge is-muted';
          identity.append(off);
        }

        const actions = document.createElement('div');
        actions.className = 'lx-cmd-step-nav';
        const configure = document.createElement('button');
        configure.type = 'button';
        configure.className = 'lx-cmd-mini-btn';
        configure.textContent = 'Настроить';
        configure.addEventListener('click', () => openCommand(row.id));
        const run = document.createElement('button');
        run.type = 'button';
        run.className = 'lx-cmd-mini-btn is-primary';
        run.textContent = 'Запустить';
        run.disabled = !bridge.has('triggerCommandLaunch') || !row.commandEnabled;
        run.addEventListener('click', () => testLaunchTrigger(row, 'manual', run));
        actions.append(configure, run);
        head.append(identity, actions);
        card.append(head);

        const methods = document.createElement('div');
        methods.className = 'lx-launch-methods';
        for (const kind of ['hotkey', 'schedule', 'event']) {
          const info = row[kind];
          const method = document.createElement('div');
          method.className = `lx-launch-method${info.active ? ' is-active' : ''}`;
          const methodHead = document.createElement('div');
          methodHead.className = 'lx-launch-method-head';
          const toggleLabel = document.createElement('label');
          toggleLabel.className = 'lx-cmd-check-item';
          const toggle = document.createElement('input');
          toggle.type = 'checkbox';
          toggle.setAttribute('role', 'switch');
          toggle.setAttribute('aria-label', `${info.title} для «${row.name}»`);
          toggle.checked = Boolean(info.enabled);
          toggle.disabled = !bridge.has('updateCommandTriggers');
          toggle.addEventListener('change', () => toggleLaunchTrigger(row, kind, toggle.checked, toggle));
          toggleLabel.append(toggle, spanText(info.title));
          const check = document.createElement('button');
          check.type = 'button';
          check.className = 'lx-cmd-mini-btn';
          check.textContent = 'Проверить';
          check.disabled = !bridge.has('triggerCommandLaunch');
          check.addEventListener('click', () => testLaunchTrigger(row, kind, check));
          methodHead.append(toggleLabel, check);
          const description = spanText(info.text);
          description.className = 'ae-item-meta';
          method.append(methodHead, description);
          if (kind === 'schedule' && row.nextRunAt) {
            const next = spanText(`Следующий запуск: ${typeof ui.shortTime === 'function' ? ui.shortTime(row.nextRunAt) : String(row.nextRunAt)}`);
            next.className = 'ae-item-meta';
            method.append(next);
          }
          methods.append(method);
        }
        card.append(methods);

        const foot = document.createElement('div');
        foot.className = 'lx-launch-card-foot';
        const status = spanText(row.lastStatusLabel);
        status.className = `lx-launch-badge is-${row.lastStatusTone}`;
        foot.append(status);
        if (row.lastTriggerLabel) foot.append(spanText(row.lastTriggerLabel));
        if (row.lastTriggeredAt) foot.append(spanText(typeof ui.shortTime === 'function' ? ui.shortTime(row.lastTriggeredAt) : String(row.lastTriggeredAt)));
        if (row.lastReason) foot.append(spanText(row.lastReason));
        card.append(foot);
        matrix.append(card);
      }
      shell.append(matrix);

      const logHeading = document.createElement('h3');
      logHeading.className = 'lx-cmd-insp-title';
      logHeading.textContent = 'Журнал запусков';
      const rows = cmdSteps.filterLaunchLog(rawLog, {
        status: logFilterStatus,
        trigger: logFilterTrigger,
        query: searchQuery,
      });
      const list = document.createElement('div');
      list.id = 'lx-launch-table';
      list.className = 'lx-launch-table';
      if (!rows.length) {
        const empty = document.createElement('div');
        empty.className = 'lx-empty-box';
        empty.textContent = 'Записей запусков пока нет.';
        list.append(empty);
      } else {
        for (const r of rows) {
          const row = document.createElement('div');
          row.className = 'lx-launch-row';
          const name = document.createElement('strong');
          name.textContent = r.commandName;
          const trig = document.createElement('span');
          trig.textContent = r.triggerDetail ? `${r.triggerLabel} · ${r.triggerDetail}` : r.triggerLabel;
          const badge = document.createElement('span');
          badge.className = `lx-launch-badge is-${r.statusTone}`;
          badge.textContent = r.statusLabel;
          const dur = document.createElement('span');
          dur.textContent = [r.stepsText !== '—' ? `Шагов ${r.stepsText}` : '', r.durationText, typeof ui.shortTime === 'function' && r.ts ? ui.shortTime(r.ts) : ''].filter(Boolean).join(' · ');
          const reason = document.createElement('span');
          reason.textContent = r.reason || '';
          row.append(name, trig, badge, dur, reason);
          list.append(row);
        }
      }
      shell.append(logHeading, list);
      return shell;
    }

    // ── Синхронизация шапки и тела ────────────────────────────────
    function syncToolbarState() {
      aiBar.hidden = viewMode !== 'tree';
      segEditBtn.classList.toggle('is-active', viewMode === 'tree');
      segNewBtn.classList.toggle('is-active', viewMode === 'new');
      packsBtn.classList.toggle('is-active', viewMode === 'packs');
      launchesBtn.classList.toggle('is-active', viewMode === 'launches');

      saveBtn.hidden = viewMode === 'packs' || viewMode === 'launches';
      saveBtn.classList.toggle('is-dirty', dirty || (viewMode === 'new' && newSubTab === 'write'));
      if (viewMode === 'tree') {
        saveBtn.disabled = !draft || !dirty;
      } else if (viewMode === 'new') {
        saveBtn.hidden = newSubTab !== 'write';
        saveBtn.disabled = false;
      }
    }

    function renderBody() {
      syncToolbarState();
      syncVoiceBanner();
      const showInspector = viewMode === 'tree' && inspectorOpen;
      body.className = showInspector ? 'lx-cmd-workspace has-inspector' : 'lx-cmd-workspace';

      if (viewMode === 'new') {
        body.replaceChildren(renderNewPanel());
      } else if (viewMode === 'packs') {
        body.replaceChildren(renderPacksPanel());
      } else if (viewMode === 'launches') {
        body.replaceChildren(renderLaunchesPanel());
      } else {
        const children = [renderTreePanel()];
        if (showInspector) children.push(renderInspectorPanel());
        body.replaceChildren(...children);
      }
    }

    function scrollSelectedTreeRow(block = 'nearest') {
      if (typeof requestAnimationFrame !== 'function') return;
      requestAnimationFrame(() => {
        const sel = body.querySelector('.lx-tree-row.is-selected');
        if (sel && typeof sel.scrollIntoView === 'function') {
          sel.scrollIntoView({ block });
        }
      });
    }

    function renderView() {
      renderBody();
    }

    function reloadCurrentViewData() {
      return loadMyCommands().then(() => {
        if (viewMode === 'packs') return loadPacks();
        if (viewMode === 'launches') return loadLaunches();
        return null;
      }).then(() => renderView());
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('nox:commands-updated', () => {
        if (loaded && !root.hidden) reloadCurrentViewData();
        else dirtyReload = true;
      });
    }

    function onEvent(ev) {
      if (!ev) return;
      if (ev.type === 'commands:changed') {
        if (loaded && !root.hidden) {
          reloadCurrentViewData();
        } else {
          dirtyReload = true;
        }
      }
    }

    async function openCommand(id) {
      if (!id) return false;
      viewMode = 'tree';
      inspectorOpen = true;
      dirtyReload = false;
      if (!loaded) await loadAll();
      else await loadMyCommands();

      if (selectCommandById(String(id), true)) {
        collapsedCommands.delete(String(id));
        renderView();
        scrollSelectedTreeRow('center');
        return true;
      }
      return false;
    }

    function render(st) {
      const show = st.route === 'commands';
      root.hidden = !show;
      if (!show) return;
      const pendingId = typeof store.consumePendingCommandId === 'function'
        ? store.consumePendingCommandId()
        : (st.pendingCommandId ? (() => { const v = st.pendingCommandId; st.pendingCommandId = null; return v; })() : null);
      if (pendingId) {
        openCommand(pendingId);
      } else if (!loaded || dirtyReload) {
        dirtyReload = false;
        loadAll();
      }
    }

    return {
      el: root,
      render,
      onEvent,
      onDictationEvent,
      refresh: loadAll,
      openCommand,
      openDraft,
      // Для автопроверок и снимков интерфейса (Фаза 2)
      getUiDebugApi: () => ({
        setMode: async (mode, subTab) => {
          viewMode = mode || 'tree';
          if (subTab) newSubTab = subTab;
          if (viewMode === 'packs') await loadPacks();
          if (viewMode === 'launches') await loadLaunches();
          renderView();
        },
        selectCommand: (id, openPanel = false) => {
          viewMode = 'tree';
          inspectorOpen = Boolean(openPanel);
          selectCommandById(String(id || ''), Boolean(openPanel));
          if (id) collapsedCommands.delete(String(id));
          renderView();
          scrollSelectedTreeRow('center');
        },
        setDescribeState: ({ description, step, draftObj, missing } = {}) => {
          viewMode = 'new';
          newSubTab = 'describe';
          if (typeof description === 'string') aiDescription = description;
          if (step) aiStep = step;
          if (draftObj) aiDraft = draftObj;
          if (Array.isArray(missing)) aiMissing = missing;
          renderView();
        },
      }),
    };
  }

  window.NoxAetherCommandsView = { createCommandsView };
})();
