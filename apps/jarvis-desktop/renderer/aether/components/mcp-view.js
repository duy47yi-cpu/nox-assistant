/* Раздел «Дополнения» (маршрут mcp):
 * - Вкладки «Плагины», «Команды» и «Озвучка» + переключатель «Только установленные» и счётчик;
 * - Плагины: короткий список внешних сервисов (вход в аккаунт) и каталог из 80 MCP-серверов
 *   с категориями, поиском, сортировкой и подключением через существующий мост mcpAdd;
 * - Команды: паки и установка; Озвучка: настройка облачного голоса;
 * - Значки сервисов: настоящие Simple Icons (CC0 1.0) из сгенерированного mcp-logos.js,
 *   для остальных — наши монограммы. Знаки сервисов — товарные знаки их владельцев и
 *   используются только как обозначения в каталоге.
 * - Сохраняет реальное подключение MCP-серверов, подтверждение изменений (mcpApprove) и
 *   настройку голоса. Никаких новых каналов ядра не добавляет. */
(() => {
  'use strict';

  const PACK_UI_META = {
    browser: { title: 'Браузер', desc: 'Вкладки, история, обновления страниц и переключение окон.', category: 'browsers', popular: true, icon: 'globe', tint: '#2559E8' },
    windows: { title: 'Окна', desc: 'Сворачивание, развёртывание и распределение окон по экрану.', category: 'default', popular: true, icon: 'layers', tint: '#3D59D7' },
    media: { title: 'Музыка и звук', desc: 'Пауза, переключение треков и быстрая регулировка громкости.', category: 'media', popular: true, icon: 'music', tint: '#5070DD' },
    montage: { title: 'Монтаж', desc: 'Разрезание клипов, отмена, воспроизведение и рендер на таймлайне.', category: 'design', popular: true, icon: 'play', tint: '#346CDB' },
    games: { title: 'Игры', desc: 'Оверлей, скриншоты и игровые функции без отвлечения от процесса.', category: 'games', popular: true, icon: 'gamepad', tint: '#3B66E8' },
    photoshop: { title: 'Photoshop', desc: 'Слои, масштабирование, трансформация, экспорт и отмена в Photoshop.', category: 'design', popular: true, icon: 'palette', tint: '#4B6FEA' },
    minecraft: { title: 'Minecraft', desc: 'Чат, координаты, инвентарь, быстрый бег и пауза в Minecraft.', category: 'games', popular: true, icon: 'gamepad', tint: '#2E7CF6' },
    explorer: { title: 'Проводник', desc: 'Новая папка, переименование, поиск файлов и обновление.', category: 'default', popular: true, icon: 'folder', tint: '#2D5EE0' },
    text: { title: 'Текст', desc: 'Копирование, вставка, выделение, поиск и сохранение в документах.', category: 'default', popular: false, icon: 'pencil', tint: '#2559E8' },
    sites: { title: 'Сайты', desc: 'Быстрое открытие почты, музыки, видео и любимых веб-сервисов.', category: 'browsers', popular: false, icon: 'globe', tint: '#3D59D7' },
    apps: { title: 'Программы', desc: 'Быстрый запуск редакторов, терминала и рабочих утилит.', category: 'dev', popular: true, icon: 'terminal', tint: '#235AE9' },
  };

  const COMMAND_ADDONS = Object.entries(PACK_UI_META).map(([packId, meta]) => ({
    id: 'pack-' + packId,
    packId: packId,
    title: meta.title,
    desc: meta.desc,
    category: meta.category,
    popular: meta.popular,
    icon: meta.icon,
    tint: meta.tint,
    installed: false,
    installedCount: 0,
    totalCount: 0,
  }));

  // Категории паков команд: у каждой вкладки свои подписи.
  const PACK_CATEGORIES = [
    { id: 'popular', label: 'Популярное' },
    { id: 'social', label: 'Соцсети и общение' },
    { id: 'browsers', label: 'Браузеры' },
    { id: 'design', label: 'Дизайн и творчество' },
    { id: 'media', label: 'Видео, музыка и стриминг' },
    { id: 'dev', label: 'Работа и разработка' },
    { id: 'games', label: 'Игровые сервисы' },
    { id: 'default', label: 'Команды по умолчанию' },
  ];

  const TRANSPORT_LABELS = { stdio: 'на компьютере', http: 'через интернет' };
  const SORT_LABELS_PLUGINS = { category: 'По категориям', alpha: 'По алфавиту', verified: 'Сначала проверенные' };
  const SORT_LABELS_COMMANDS = { popular: 'Сортировка', alpha: 'По алфавиту', installed: 'Установленные' };

  // ── Значки и снимок каталога для окна ───────────────────────────
  // mcp-logos.js генерируется scripts/fetch-mcp-logos.js и подключается скриптом из этого
  // компонента: окно не читает node-модули, а прямой тег в index.html чужой файл не меняет.
  // Сеть нужна только генератору; здесь данные уже внутри файла.
  let LOGOS = (typeof window !== 'undefined' && window.NoxMcpLogos) || null;
  let logosRequested = false;
  const logoWaiters = [];

  function loadLogos() {
    if (LOGOS || logosRequested || typeof document === 'undefined') return;
    logosRequested = true;
    const script = document.createElement('script');
    script.src = 'mcp-logos.js';
    script.async = true;
    script.onload = () => {
      LOGOS = (typeof window !== 'undefined' && window.NoxMcpLogos) || null;
      const waiters = logoWaiters.splice(0, logoWaiters.length);
      for (const callback of waiters) {
        try { callback(); } catch (err) { /* чужой сбой не должен ломать раздел */ }
      }
    };
    script.onerror = () => { logosRequested = false; };
    (document.head || document.documentElement).append(script);
  }

  function withLogos(callback) {
    if (LOGOS) { callback(); return; }
    logoWaiters.push(callback);
    loadLogos();
  }

  // В снимке mcp-logos.js адреса хранятся без схемы: в рантайме файл не ходит в сеть,
  // а https:// добавляется только при явном действии владельца (добавить / инструкция).
  function withHttps(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    return 'https://' + raw.replace(/^\/+/, '');
  }

  // Только имена переменных окружения, без значений: значения в каталоге не живут.
  function envKeyNames(envKeys) {
    return (Array.isArray(envKeys) ? envKeys : [])
      .filter((key) => typeof key === 'string' && key.trim() !== '')
      .join(', ');
  }

  function needsKey(service) {
    return Boolean(service && Array.isArray(service.envKeys) && service.envKeys.length > 0);
  }

  function verificationMark(verified) {
    return verified === true ? '' : 'не проверено';
  }

  // Состояние из ядра важнее старых полей connected/disabled: иначе выключенный сервер
  // со свежим status='error' выглядел бы выключенным и причина сбоя исчезала бы.
  function serverStatus(server) {
    if (!server || typeof server !== 'object') return 'legacy';
    let status = '';
    if (server.status) status = String(server.status);
    else if (server.drift) status = 'drift';
    else if (server.disabled) status = 'disabled';
    else if (server.connected) status = 'connected';
    else status = 'legacy';
    return ['connected', 'connecting', 'disabled', 'idle', 'legacy', 'error', 'drift'].includes(status)
      ? status
      : 'legacy';
  }

  function serverGroup(status) {
    if (status === 'error') return 'error';
    if (['connected', 'connecting', 'drift'].includes(status)) return 'connected';
    return 'configured';
  }

  function driftItems(server) {
    const drift = server && server.drift && typeof server.drift === 'object' ? server.drift : {};
    const names = (value) => (Array.isArray(value) ? value : []).filter((name) => typeof name === 'string' && name);
    const changed = (Array.isArray(drift.changed) ? drift.changed : []).flatMap((item) => {
      if (!item || typeof item !== 'object' || typeof item.name !== 'string') return [];
      const fields = (Array.isArray(item.fields) ? item.fields : []).filter((field) => typeof field === 'string' && field);
      return [{ name: item.name, fields }];
    });
    return { added: names(drift.added), removed: names(drift.removed), changed };
  }

  function outcomeOf(name, server) {
    if (!server) return { kind: 'error', text: 'Сервис «' + name + '» не найден в возвращённом состоянии' };
    const status = serverStatus(server);
    const label = 'Сервис «' + name + '»';
    if (status === 'error') return { kind: 'error', text: label + ' не подключён: ' + (server.error || 'неизвестная ошибка') };
    if (status === 'drift') return { kind: 'error', text: label + ': набор действий изменился, нужно подтверждение' };
    if (status === 'connected') return { kind: 'ok', text: label + ' подключён' };
    if (status === 'disabled') return { kind: 'ok', text: label + ' выключен' };
    if (status === 'connecting') return { kind: 'ok', text: label + ' подключается' };
    return { kind: 'ok', text: label + ' настроен, но соединения ещё нет' };
  }

  function explainError(raw) {
    const text = String(raw || '').trim();
    if (!text) return 'Причина не сообщена. Проверьте команду или адрес сервиса и повторите.';
    const low = text.toLowerCase();
    if (low.includes('enoent') || low.includes('не найден') || low.includes('not found')) {
      return 'Не удалось запустить: программы из команды нет на этом компьютере.';
    }
    if (low.includes('eacces') || low.includes('eperm') || low.includes('отказано')) {
      return 'Не удалось запустить: у Windows нет прав на эту программу или папку.';
    }
    if (low.includes('enotfound') || low.includes('econnrefused') || low.includes('econnreset') || low.includes('network') || low.includes('fetch failed')) {
      return 'Не удалось достучаться до сервиса: проверьте адрес и подключение к сети.';
    }
    if (low.includes('timeout') || low.includes('не ответил') || low.includes('истекло')) {
      return 'Сервис не ответил за отведённое время. Возможно, он занят или сеть медленная.';
    }
    if (low.includes('401') || low.includes('403') || low.includes('unauthorized')) {
      return 'Сервис отклонил соединение: проверьте адрес и ключ доступа в настройках сервиса.';
    }
    return text;
  }

  function detailsTitle(server) {
    if (!server) return '';
    const parts = [];
    if (server.protocolVersion) parts.push('Протокол MCP ' + server.protocolVersion);
    const info = server.serverInfo && typeof server.serverInfo === 'object' ? server.serverInfo : null;
    if (info && info.name) parts.push('Сервер: ' + info.name + (info.version ? ' ' + info.version : ''));
    return parts.join(' · ');
  }

  function splitArguments(input) {
    const text = String(input || '').trim();
    if (!text) return [];
    const args = [];
    let current = '';
    let quote = null;
    let started = false;
    for (const ch of text) {
      if (quote) {
        if (ch === quote) quote = null;
        else current += ch;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        started = true;
        continue;
      }
      if (/\s/.test(ch)) {
        if (started) args.push(current);
        current = '';
        started = false;
        continue;
      }
      current += ch;
      started = true;
    }
    if (quote) return null;
    if (started) args.push(current);
    return args;
  }

  // Повторяет проверки src/mcp/client.js до вызова моста: отказ виден рядом с полями,
  // а потенциальный секрет или shell-метасимвол не уходит намеренно в ядро из формы.
  function validateAdd(name, target, args) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return 'Укажите имя сервиса';
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(cleanName)) return 'Имя: латиница, цифры, «-» и «_», до 40 знаков';
    const cleanTarget = String(target || '').trim();
    if (!cleanTarget) return 'Укажите команду или адрес';
    if (cleanTarget.length > 400) return 'Команда или адрес длиннее 400 знаков';
    if (/[\u0000-\u001f\u007f]/.test(cleanTarget)) return 'В команде или адресе есть управляющий символ';
    const argsText = String(args || '').trim();
    if (argsText.length > 4000) return 'Аргументы длиннее 4000 знаков';
    if (/^https?:\/\//i.test(cleanTarget)) {
      if (argsText) return 'Для адреса аргументы не нужны';
      let parsed;
      try { parsed = new URL(cleanTarget); }
      catch { return 'Адрес сервиса не разобран: нужен http:// или https://'; }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Адрес сервиса: только http:// или https://';
      if (!parsed.hostname) return 'В адресе сервиса нет имени хоста';
      if (parsed.username || parsed.password) return 'В адресе нельзя хранить логин и пароль: секреты — в настройках сборки';
      return '';
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(cleanTarget) && !/^[a-z]:[\\/]/i.test(cleanTarget)) {
      return 'Адрес сервиса: только http:// или https://';
    }
    if (/[&|<>;`$%"'\r\n]/.test(cleanTarget)) return 'В команде есть недопустимый символ оболочки';
    const parsed = splitArguments(argsText);
    if (!parsed) return 'В аргументах не закрыта кавычка';
    if (parsed.length > 40) return 'Аргументов слишком много (до 40)';
    let total = 0;
    for (const arg of parsed) {
      if (!arg) return 'Пустой аргумент';
      if (arg.length > 1000) return 'Аргумент длиннее 1000 знаков';
      if (/[\u0000-\u001f\u007f]/.test(arg)) return 'В аргументе есть управляющий символ';
      if (/[&|<>;`$%"']/.test(arg)) return 'В аргументе есть недопустимый символ оболочки';
      total += arg.length;
    }
    if (total > 4000) return 'Аргументы длиннее 4000 знаков';
    return '';
  }

  function hexToRgba(hex, alpha) {
    const value = String(hex || '').replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(value)) return 'rgba(37, 89, 232, ' + alpha + ')';
    const r = parseInt(value.slice(0, 2), 16);
    const g = parseInt(value.slice(2, 4), 16);
    const b = parseInt(value.slice(4, 6), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function createMcpView({ store, bridge, onSendPrompt, onOpenDraftCommand }) {
    const { icon } = window.NoxAetherIcons;

    const root = document.createElement('section');
    root.id = 'aeMcpView';
    root.className = 'ae-page lx-addons-page';
    root.hidden = true;
    root.setAttribute('aria-label', 'Дополнения');

    let activeTab = 'plugins'; // 'plugins' | 'commands' | 'extensions' | 'voices'
    let onlyInstalled = false;
    let pluginQuery = '';
    let commandQuery = '';
    let pluginCategory = 'all';
    let commandCategory = 'popular';
    let pluginSort = 'category';
    let commandSort = 'popular';
    let pluginCollapsed = false;
    let commandCollapsed = false;
    let mcpServers = [];
    let featuredCatalog = [];
    let serverPacks = [];
    let mail = null;
    let mailConnecting = false;
    let showMcpForm = false;
    let serverQuery = '';
    let serverFilter = 'all'; // all | connected | configured | error | drift
    let mcpLoadError = '';
    let mcpLoading = false;
    let loadPromise = null;
    let pollTimer = null;
    let visible = false;
    let addError = '';
    let addTouched = false;
    let addBusy = false;
    let mcpDraft = { name: '', target: '', args: '' };
    const busyServers = new Set();
    let voiceSubTab = 'list'; // 'list' | 'synth';
    let modalState = null;

    function makeButton(text, className = 'lx-pill-btn lx-pill-secondary') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.textContent = text;
      return button;
    }

    function closeModal() {
      if (!modalState) return;
      const current = modalState;
      modalState = null;
      current.dialog.remove();
      let trigger = current.trigger;
      if (trigger && trigger.isConnected === false && current.serverName) {
        const card = findAllByAttribute(root, 'data-server-name', current.serverName);
        trigger = card ? findAllByAttribute(card, 'data-focus-key', current.focusKey)[0] : null;
      }
      if (trigger && typeof trigger.focus === 'function') trigger.focus();
    }

    function openModal(title, body, footer = null, options = {}) {
      closeModal();
      const dialog = document.createElement('div');
      dialog.id = 'lxMcpModal';
      dialog.className = 'ae-modal lx-mcp-modal';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', title);
      const panel = document.createElement('div');
      panel.className = 'ae-modal-panel lx-mcp-modal-panel';
      const head = document.createElement('div');
      head.className = 'lx-mcp-modal-head';
      const heading = document.createElement('h2');
      heading.textContent = title;
      const close = makeButton('Закрыть', 'lx-icon-btn');
      close.id = 'lxMcpModalClose';
      close.setAttribute('aria-label', 'Закрыть');
      close.addEventListener('click', closeModal);
      head.append(heading, close);
      const content = document.createElement('div');
      content.id = 'lxMcpModalBody';
      content.className = 'lx-mcp-modal-body';
      content.append(...(Array.isArray(body) ? body : [body]).filter(Boolean));
      panel.append(head, content);
      if (footer) panel.append(footer);
      dialog.append(panel);
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeModal(); });
      document.body.append(dialog);
      modalState = {
        dialog,
        trigger: options.trigger || document.activeElement,
        serverName: options.serverName || '',
        focusKey: options.focusKey || '',
      };
      close.focus();
      return { dialog, body: content, close };
    }

    function findAllByAttribute(scope, name, value) {
      const found = [];
      const visit = (node) => {
        if (!node || !node.children) return;
        for (const child of node.children) {
          if (!child || typeof child === 'string') continue;
          if (child.getAttribute && child.getAttribute(name) === value) found.push(child);
          visit(child);
        }
      };
      visit(scope);
      return found;
    }

    document.addEventListener('keydown', (event) => {
      if (!modalState) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeModal();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = modalState.dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])');
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    function detailBlock(title, ...children) {
      const section = document.createElement('section');
      section.className = 'lx-mcp-detail-section';
      const heading = document.createElement('h3');
      heading.textContent = title;
      section.append(heading, ...children.filter(Boolean));
      return section;
    }

    function textBlock(text, className = 'lx-hint') {
      const node = document.createElement('p');
      node.className = className;
      node.textContent = text;
      return node;
    }

    function openServerDetails(server, trigger) {
      const status = serverStatus(server);
      const body = [];
      const meta = detailsTitle(server);
      if (meta) body.push(textBlock(meta));
      body.push(textBlock(status === 'error' ? explainError(server.error) : statusLine(server)));
      const target = document.createElement('div');
      target.className = 'lx-mcp-target-box';
      const code = document.createElement('code');
      code.textContent = String(server.target || '');
      target.append(code);
      const copy = makeButton(server.transport === 'http' ? 'Скопировать адрес' : 'Скопировать команду', 'lx-pill-btn lx-pill-secondary');
      copy.addEventListener('click', async () => {
        try {
          if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('Буфер обмена недоступен');
          await navigator.clipboard.writeText(String(server.target || ''));
          store.toast('Скопировано', 'ok');
        } catch (err) {
          store.toast(bridge.errText(err), 'error');
        }
      });
      target.append(copy);
      body.push(detailBlock(server.transport === 'http' ? 'Адрес сервиса' : 'Команда запуска', target));

      const tools = Array.isArray(server.tools) ? server.tools : [];
      if (tools.length) {
        const list = document.createElement('div');
        list.className = 'lx-mcp-tool-list';
        for (const tool of tools) {
          const item = document.createElement('article');
          item.className = 'lx-mcp-tool';
          const name = document.createElement('strong');
          name.textContent = String(tool.title || tool.name || 'Без названия');
          const description = document.createElement('p');
          description.textContent = String(tool.description || '');
          item.append(name, description);
          if (tool.inputSchema && typeof tool.inputSchema === 'object') {
            const schema = document.createElement('pre');
            schema.textContent = JSON.stringify(tool.inputSchema, null, 2);
            item.append(schema);
          }
          list.append(item);
        }
        body.push(detailBlock('Инструменты (' + tools.length + ')', list));
      } else if (status === 'connected') {
        body.push(detailBlock('Инструменты', textBlock('Сервис не сообщил список действий.')));
      }
      const capabilities = server.capabilities && typeof server.capabilities === 'object'
        ? Object.keys(server.capabilities)
        : [];
      body.push(detailBlock('Возможности', textBlock(capabilities.length ? capabilities.join(', ') : 'Сервис не объявил возможности.')));
      if (status === 'drift') body.push(driftDiff(server));
      if (server.error) body.push(textBlock(String(server.error), 'lx-mcp-error'));
      body.push(detailBlock('Разрешения', textBlock('Подключение не расширяет права приложения. Действия сервиса проходят общую политику Nox; подтверждение набора действий не разрешает агенту системные действия.')));
      openModal('Подключение «' + server.name + '»', body, null, {
        trigger,
        serverName: server.name,
        focusKey: 'details:' + server.name,
      });
    }

    function driftDiff(server) {
      const drift = driftItems(server);
      const lines = [];
      for (const name of drift.added) lines.push('+ ' + name);
      for (const name of drift.removed) lines.push('− ' + name);
      for (const item of drift.changed) lines.push('~ ' + item.name + ': ' + item.fields.join(', '));
      return detailBlock('Набор действий изменился', textBlock(lines.length ? lines.join('\n') : 'Изменения не перечислены сервисом.'));
    }

    function statusLine(server) {
      const status = serverStatus(server);
      if (status === 'connected') {
        const count = Number(server.toolCount) || (Array.isArray(server.tools) ? server.tools.length : 0);
        return 'Подключён · ' + count + ' действ.';
      }
      if (status === 'connecting') return 'Подключается…';
      if (status === 'disabled') return 'Выключен · соединения нет, действия недоступны';
      if (status === 'idle') return 'Настроено · сохранено, но ещё не подключалось';
      if (status === 'legacy') return 'Подключится при запуске';
      if (status === 'error') return 'Ошибка: ' + (server.error || 'причина не сообщена');
      if (status === 'drift') return 'Набор действий изменился — нужно подтверждение';
      return '';
    }

    // ── Верхняя панель вкладок и счётчика ────────────────────────
    const topBar = document.createElement('div');
    topBar.className = 'lx-addons-topbar';

    const tabsWrap = document.createElement('div');
    tabsWrap.className = 'lx-pill-tabs';
    tabsWrap.setAttribute('role', 'tablist');
    tabsWrap.setAttribute('aria-label', 'Разделы дополнений');

    const tabBtns = {};
    for (const [id, text] of [
      ['plugins', 'Плагины'],
      ['commands', 'Команды'],
      ['extensions', 'Расширения'],
      ['voices', 'Озвучка'],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'lxAddonsTab_' + id;
      btn.className = 'lx-pill-tab';
      btn.setAttribute('role', 'tab');
      btn.textContent = text;
      btn.addEventListener('click', () => setTab(id));
      tabBtns[id] = btn;
      tabsWrap.append(btn);
    }

    const topRight = document.createElement('div');
    topRight.className = 'lx-addons-top-right';

    const instToggleLabel = document.createElement('label');
    instToggleLabel.className = 'lx-inline-check';
    instToggleLabel.htmlFor = 'lxOnlyInstalledChk';
    const instChk = document.createElement('input');
    instChk.type = 'checkbox';
    instChk.id = 'lxOnlyInstalledChk';
    instChk.className = 'lx-checkbox-input';
    instChk.addEventListener('change', () => {
      onlyInstalled = instChk.checked;
      renderBody();
    });
    const instTxt = document.createElement('span');
    instTxt.textContent = 'Только установленные';
    instToggleLabel.append(instChk, instTxt);

    const installedCount = document.createElement('span');
    installedCount.id = 'lxInstalledCount';
    installedCount.className = 'lx-installed-count';

    topRight.append(installedCount, instToggleLabel);
    topBar.append(tabsWrap, topRight);

    const contentHost = document.createElement('div');
    contentHost.className = 'lx-addons-content';

    root.append(topBar, contentHost);

    function setTab(nextTab) {
      if (!['plugins', 'commands', 'extensions', 'voices'].includes(nextTab)) return;
      activeTab = nextTab;
      renderBody();
    }

    function syncTabsHeader(installedN, totalN) {
      for (const [id, btn] of Object.entries(tabBtns)) {
        const active = id === activeTab;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      }
      const hideCount = activeTab === 'voices' || activeTab === 'extensions';
      instToggleLabel.hidden = hideCount;
      installedCount.hidden = hideCount;
      installedCount.textContent = 'Установлено: ' + installedN + '/' + totalN;
    }

    // ── Общие элементы ───────────────────────────────────────────
    function brandIcon(id) {
      if (!LOGOS) return null;
      return LOGOS.brand(id);
    }

    function brandSvgNode(paths, size) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('aria-hidden', 'true');
      for (const layer of paths) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', layer.d);
        p.setAttribute('fill', layer.fill || 'currentColor');
        svg.append(p);
      }
      return svg;
    }

    function builtinIconBox(kind, size) {
      if (kind === 'youtube') return iconBox('youtube', 'YouTube', size);
      const box = document.createElement('span');
      box.className = 'ae-builtin-ico';
      box.setAttribute('aria-hidden', 'true');
      box.style.width = size + 'px';
      box.style.height = size + 'px';
      box.style.flex = '0 0 ' + size + 'px';
      box.style.borderRadius = Math.max(7, Math.round(size * 0.25)) + 'px';
      box.style.display = 'grid';
      box.style.placeItems = 'center';
      const inner = Math.round(size * 0.62);
      if (kind === 'explorer') {
        box.style.background = '#FFFFFF';
        box.style.boxShadow = 'inset 0 0 0 1px rgba(15, 23, 42, 0.12)';
        box.append(brandSvgNode([
          { d: 'M3 5.5A2.5 2.5 0 0 1 5.5 3h3.6c.7 0 1.4.3 1.8.8l1.2 1.2H18.5A2.5 2.5 0 0 1 21 7.5V9H3V5.5Z', fill: '#F59E0B' },
          { d: 'M2 8.5A1.5 1.5 0 0 1 3.5 7h17A1.5 1.5 0 0 1 22 8.5v10a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18.5v-10Z', fill: '#FBBF24' },
          { d: 'M8 14h8v2H8v-2Z', fill: '#1D4ED8' },
        ], inner));
        return box;
      }
      if (kind === 'console') {
        box.style.background = '#111827';
        box.style.boxShadow = 'inset 0 0 0 1px rgba(255, 255, 255, 0.16)';
        box.append(brandSvgNode([
          { d: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z', fill: '#1E293B' },
          { d: 'M6.5 9.2 10 12l-3.5 2.8 1.2 1.4L12.5 12 7.7 7.8 6.5 9.2ZM12 14.5h5v1.8h-5v-1.8Z', fill: '#38BDF8' },
        ], inner));
        return box;
      }
      box.style.background = '#FFFFFF';
      box.style.boxShadow = 'inset 0 0 0 1px rgba(15, 23, 42, 0.12)';
      box.append(brandSvgNode([
        { d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-3.1a14.4 14.4 0 0 0-1.4-3.7A8 8 0 0 1 18.9 8ZM12 4.1c.8 1.1 1.5 2.4 1.9 3.9h-3.8c.4-1.5 1.1-2.8 1.9-3.9ZM4.3 14a7.8 7.8 0 0 1 0-4h3.3c-.1.7-.1 1.3-.1 2s0 1.3.1 2H4.3Zm.8 2h3.1a14.4 14.4 0 0 0 1.4 3.7A8 8 0 0 1 5.1 16Zm3.1-8H5.1a8 8 0 0 1 4.5-3.7A14.4 14.4 0 0 0 8.2 8ZM12 19.9c-.8-1.1-1.5-2.4-1.9-3.9h3.8c-.4 1.5-1.1 2.8-1.9 3.9Zm2.3-5.9H9.7a12 12 0 0 1 0-4h4.6a12 12 0 0 1 0 4Zm.1 5.7a14.4 14.4 0 0 0 1.4-3.7h3.1a8 8 0 0 1-4.5 3.7Zm2-5.7c.1-.7.1-1.3.1-2s0-1.3-.1-2h3.3a7.8 7.8 0 0 1 0 4h-3.3Z', fill: '#2563EB' },
      ], inner));
      return box;
    }

    function iconBox(id, title, size) {
      const box = document.createElement('span');
      box.setAttribute('aria-hidden', 'true');
      box.style.width = size + 'px';
      box.style.height = size + 'px';
      box.style.flex = '0 0 ' + size + 'px';
      box.style.borderRadius = Math.max(7, Math.round(size * 0.25)) + 'px';
      box.style.display = 'grid';
      box.style.placeItems = 'center';
      box.style.position = 'relative';
      box.style.color = 'var(--lx-text, var(--text))';
      const brand = brandIcon(id);
      if (brand && (Array.isArray(brand.layers) || brand.path)) {
        const isDarkTile = brand.ring === 'dark';
        box.style.background = brand.bg || '#FFFFFF';
        box.style.boxShadow = isDarkTile
          ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.16), 0 1px 2px rgba(0, 0, 0, 0.25)'
          : 'inset 0 0 0 1px rgba(15, 23, 42, 0.12), 0 1px 2px rgba(0, 0, 0, 0.06)';
        const svgSize = Math.round(size * 0.62);
        const layers = Array.isArray(brand.layers) && brand.layers.length
          ? brand.layers
          : [{ d: brand.path, fill: brand.fg || '#18181B' }];
        box.append(brandSvgNode(layers, svgSize));
        return box;
      }
      const mono = LOGOS && LOGOS.monogram(id);
      if (mono) {
        box.style.background = hexToRgba(mono.color, 0.16);
        box.style.boxShadow = 'inset 0 0 0 1px ' + hexToRgba(mono.color, 0.34);
        box.style.color = mono.color;
        const glyph = icon(mono.glyph || 'mcp');
        glyph.style.width = Math.round(size * 0.52) + 'px';
        glyph.style.height = Math.round(size * 0.52) + 'px';
        box.append(glyph);
        return box;
      }
      box.style.background = 'color-mix(in srgb, var(--accent) 12%, var(--surface-2))';
      box.style.boxShadow = 'inset 0 0 0 1px color-mix(in srgb, var(--border) 60%, transparent)';
      box.append(icon('mcp', ''));
      return box;
    }

    function badge(text, tone) {
      const span = document.createElement('span');
      span.className = tone ? 'ae-badge is-' + tone : 'ae-badge';
      span.textContent = text;
      return span;
    }

    function sectionHeading(text) {
      const h = document.createElement('h2');
      h.className = 'ae-section-heading';
      h.textContent = text;
      return h;
    }

    function emptyBox(text) {
      const box = document.createElement('div');
      box.className = 'lx-empty-box';
      box.textContent = text;
      return box;
    }

    function inspectPackItem(item) {
      const found = serverPacks.find((pack) => pack && pack.id === item.packId);
      if (found && window.NoxAetherPackModal) {
        window.NoxAetherPackModal.openPackInspectorModal({
          pack: found,
          store,
          bridge,
          onApplied: async () => {
            await refreshPacks();
            renderBody();
          },
          onDraftCreated: (draftCmd) => {
            if (typeof onOpenDraftCommand === 'function') onOpenDraftCommand(draftCmd);
          },
        });
        return;
      }
      installPackItem(item);
    }

    function installPackItem(item) {
      if (!bridge.has('installPack')) {
        store.toast('Установка паков недоступна в этой сборке', 'error');
        return;
      }
      const found = serverPacks.find((pack) => pack && pack.id === item.packId);
      const ready = found ? Number(found.installed) || 0 : item.installedCount || 0;
      const total = found ? Number(found.total) || 0 : item.totalCount || 0;
      if (total > 0 && ready >= total) {
        store.toast('Пак «' + item.title + '» уже установлен', 'ok');
        return;
      }
      Promise.resolve(bridge.call('installPack', item.packId))
        .then(async (result) => {
          if (result && result.ok === false) throw new Error(result.error || 'Не удалось установить пак');
          await refreshPacks();
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('nox:commands-updated'));
          }
          store.toast(result && result.added
            ? 'Пак «' + item.title + '» установлен (+' + result.added + ')'
            : 'Пак «' + item.title + '» уже установлен', 'ok');
        })
        .catch((err) => store.toast(bridge.errText(err), 'error'));
    }

    function applyServers(result) {
      if (result && Array.isArray(result.servers)) {
        mcpServers = result.servers;
        renderBody();
        return true;
      }
      return false;
    }

    function reportOutcome(name, server) {
      const outcome = outcomeOf(name, server);
      store.toast(outcome.text, outcome.kind);
      return outcome;
    }

    async function toggleServer(server, disabled, trigger) {
      if (!bridge.has('mcpToggle') || busyServers.has(server.name)) return;
      busyServers.add(server.name);
      try {
        const result = await bridge.call('mcpToggle', server.name, disabled === true);
        if (!result || result.ok === false || result.error) throw new Error((result && result.error) || 'Не удалось изменить состояние сервиса');
        const applied = applyServers(result);
        const fresh = result && Array.isArray(result.servers)
          ? result.servers.find((item) => item.name === server.name)
          : (applied ? mcpServers.find((item) => item.name === server.name) : server);
        if (disabled) store.toast('Сервис «' + server.name + '» выключен', 'ok');
        else reportOutcome(server.name, fresh);
      } catch (err) {
        store.toast(bridge.errText(err), 'error');
      } finally {
        busyServers.delete(server.name);
        if (trigger && trigger.isConnected) trigger.disabled = false;
      }
    }

    async function retryServer(server, trigger) {
      if (!bridge.has('mcpToggle') || busyServers.has(server.name)) return;
      busyServers.add(server.name);
      if (trigger) trigger.disabled = true;
      try {
        const result = await bridge.call('mcpToggle', server.name, false);
        if (!result || result.ok === false) throw new Error((result && result.error) || 'Не удалось повторить подключение');
        applyServers(result);
        const fresh = result && Array.isArray(result.servers)
          ? result.servers.find((item) => item.name === server.name)
          : null;
        if (!fresh || serverStatus(fresh) !== 'connected') {
          throw new Error((result && result.error) || (fresh && fresh.error) || 'Сервис не сообщил соединение');
        }
        store.toast('Сервис «' + server.name + '» подключён', 'ok');
      } catch (err) {
        store.toast(bridge.errText(err), 'error');
      } finally {
        busyServers.delete(server.name);
        if (trigger && trigger.isConnected) trigger.disabled = false;
      }
    }

    function openDelete(server, trigger) {
      const body = [];
      body.push(textBlock('Удалить «' + server.name + '»? Сервис и его настройки будут удалены. Это действие нельзя отменить.'));
      const input = document.createElement('input');
      input.id = 'lxMcpDeleteInput';
      input.className = 'lx-input';
      input.value = '';
      input.setAttribute('aria-label', 'Введите точное имя сервиса');
      input.placeholder = server.name;
      const confirm = makeButton('Удалить', 'lx-pill-btn lx-pill-danger');
      confirm.id = 'lxMcpDeleteConfirm';
      confirm.disabled = true;
      const error = textBlock('', 'lx-mcp-error');
      error.id = 'lxMcpDeleteError';
      error.hidden = true;
      input.addEventListener('input', () => {
        confirm.disabled = input.value !== server.name;
        error.hidden = true;
      });
      confirm.addEventListener('click', async () => {
        if (input.value !== server.name || confirm.disabled) return;
        confirm.disabled = true;
        try {
          const result = await bridge.call('mcpRemove', server.name);
          if (!result || result.ok === false || result.error) throw new Error((result && result.error) || 'Не удалось удалить сервис');
          applyServers(result);
          closeModal();
          store.toast('Сервис «' + server.name + '» удалён', 'ok');
        } catch (err) {
          error.textContent = bridge.errText(err);
          error.hidden = false;
          confirm.disabled = false;
        }
      });
      body.push(input, error);
      const footer = document.createElement('div');
      footer.className = 'lx-mcp-modal-footer';
      const cancel = makeButton('Отмена');
      cancel.addEventListener('click', closeModal);
      footer.append(cancel, confirm);
      const modal = openModal('Удаление подключения', body, footer, {
        trigger,
        serverName: server.name,
        focusKey: 'card:' + server.name,
      });
      input.focus();
      return modal;
    }

    function openDrift(server, trigger) {
      const confirm = makeButton('Подтвердить изменения', 'lx-pill-btn lx-pill-primary');
      confirm.id = 'lxMcpDriftConfirm';
      const error = textBlock('', 'lx-mcp-error');
      error.id = 'lxMcpDriftError';
      error.hidden = true;
      confirm.addEventListener('click', async () => {
        confirm.disabled = true;
        error.hidden = true;
        try {
          const result = await bridge.call('mcpApprove', server.name);
          if (!result || result.ok === false || result.error) throw new Error((result && result.error) || 'Не удалось подтвердить изменения');
          applyServers(result);
          const fresh = result && Array.isArray(result.servers)
            ? result.servers.find((item) => item.name === server.name)
            : null;
          if (!fresh || serverStatus(fresh) === 'drift') throw new Error('Набор действий всё ещё требует подтверждения');
          closeModal();
          store.toast('Изменения сервиса «' + server.name + '» подтверждены', 'ok');
        } catch (err) {
          error.textContent = bridge.errText(err);
          error.hidden = false;
          confirm.disabled = false;
        }
      });
      const footer = document.createElement('div');
      footer.className = 'lx-mcp-modal-footer';
      const cancel = makeButton('Отмена');
      cancel.addEventListener('click', closeModal);
      footer.append(error, cancel, confirm);
      return openModal('Набор действий «' + server.name + '» изменился', [
        textBlock('Сверьте изменения и подтвердите их, чтобы Джарвис снова мог пользоваться сервисом.'),
        driftDiff(server),
      ], footer, { trigger, serverName: server.name, focusKey: 'drift:' + server.name });
    }

    async function connectService(name, target, argsText) {
      if (!bridge.has('mcpAdd')) {
        store.toast('Подключение сервисов недоступно в этой сборке', 'error');
        return null;
      }
      try {
        const result = await bridge.call('mcpAdd', name, target, argsText || '');
        if (!result || result.ok === false) throw new Error((result && result.error) || 'Не удалось подключить сервис');
        const applied = applyServers(result);
        const fresh = result && Array.isArray(result.servers)
          ? result.servers.find((server) => server.name === name)
          : (applied ? mcpServers.find((server) => server.name === name) : null);
        if (result.error || (fresh && serverStatus(fresh) === 'error')) {
          store.toast('Сервис сохранён, но не подключился: ' + (result.error || (fresh && fresh.error) || 'неизвестная ошибка'), 'error');
        } else if (fresh && serverStatus(fresh) === 'connected') {
          store.toast('Сервис «' + name + '» добавлен и подключён', 'ok');
        } else {
          store.toast('Сервис «' + name + '» добавлен', 'ok');
        }
        if (!applied) await load();
        return result;
      } catch (err) {
        addError = bridge.errText(err);
        addTouched = true;
        const error = document.getElementById('lxMcpAddError');
        if (error) {
          error.textContent = addError;
          error.hidden = false;
        }
        store.toast(addError, 'error');
        return null;
      }
    }

    // Кнопка «Инструкция»: видимая стрелка скрыта от диктора, имя говорит, куда ведёт.
    function buildGuideButton(service, visibleLabel = 'Инструкция ↗', fallbackText = 'Инструкция для этого сервиса недоступна') {
      const guide = document.createElement('button');
      guide.type = 'button';
      guide.className = 'ae-btn ae-btn-ghost ae-btn-sm';
      guide.dataset.focusKey = 'addon-guide:' + service.id;
      const hasDocs = Boolean(service && service.docs);
      const title = service && service.title ? service.title : 'сервиса';
      guide.setAttribute('aria-label', hasDocs
        ? 'Инструкция по подключению: ' + title
        : fallbackText + ': ' + title);
      const [wordText, ...arrowParts] = String(visibleLabel || 'Инструкция').split(' ');
      const word = document.createElement('span');
      word.textContent = wordText || 'Инструкция';
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = arrowParts.length ? ' ' + arrowParts.join(' ') : '';
      guide.append(word, arrow);
      guide.title = hasDocs ? 'Открыть инструкцию' : fallbackText;
      guide.addEventListener('click', () => {
        if (hasDocs) openDocs(service);
        else store.toast(fallbackText, 'error');
      });
      return guide;
    }

    function openDocs(entry) {
      if (!entry || !entry.docs) {
        store.toast('Инструкция для этого сервиса недоступна', 'error');
        return;
      }
      if (!bridge.has('openSource')) {
        store.toast('Открытие ссылок недоступно в этой сборке', 'error');
        return;
      }
      Promise.resolve(bridge.call('openSource', withHttps(entry.docs)))
        .then((result) => { if (!result || result.ok === false) throw new Error('Не удалось открыть инструкцию'); })
        .catch((err) => store.toast(bridge.errText(err), 'error'));
    }

    // ── «Плагины»: внешние сервисы и каталог MCP ──────────────────
    function featuredStatus(item) {
      if (item.integration === 'mail' || item.id === 'gmail') {
        if (mail && mail.connected) return { text: 'подключена', installed: true, action: 'mail' };
        return { text: mail && mail.credentials ? 'вход в почту' : 'нужна настройка', installed: false, action: 'mail' };
      }
      if (mcpServers.some((server) => server.name === item.id)) return { text: 'добавлен', installed: true, action: 'installed' };
      if (item.ready) return { text: 'можно добавить', installed: false, action: 'add' };
      return { text: 'нужна настройка', installed: false, action: 'docs' };
    }

    async function activateFeatured(item) {
      const status = featuredStatus(item);
      if (status.action === 'mail') {
        if (mail && mail.connected) {
          store.toast('Почта уже подключена', 'ok');
          return;
        }
        if (!mail || !mail.credentials || !bridge.has('mailConnect')) {
          store.toast('Для входа в Gmail нужно настроить доступ в сборке Nox', 'error');
          return;
        }
        if (mailConnecting) return;
        mailConnecting = true;
        store.toast('Открываю вход в Gmail в браузере', 'ok');
        try {
          const result = await bridge.call('mailConnect', true);
          if (!result || result.ok === false || result.error) throw new Error((result && result.error) || 'Не удалось войти в Gmail');
          store.toast('Gmail подключён', 'ok');
          await load();
        } catch (err) {
          store.toast(bridge.errText(err), 'error');
        } finally {
          mailConnecting = false;
        }
        return;
      }
      if (status.action === 'installed') {
        store.toast('Сервис уже добавлен: управляйте им в списке «Мои подключения»', 'ok');
        return;
      }
      if (status.action === 'docs') {
        openDocs(item);
        return;
      }
      if (item.integration === 'mail') return;
      const target = item.url || item.command || '';
      if (!target) {
        store.toast('У сервиса не указан адрес подключения', 'error');
        return;
      }
      const argsText = Array.isArray(item.args) ? item.args.join(' ') : '';
      connectService(item.id, target, argsText);
    }

    function renderPlugins() {
      const services = LOGOS && Array.isArray(LOGOS.services) ? LOGOS.services.slice() : [];
      const categories = LOGOS && Array.isArray(LOGOS.categories) ? LOGOS.categories : [];
      const installedNames = new Set(mcpServers.map((server) => server.name));
      const totals = { installed: mcpServers.length, total: services.length };
      syncTabsHeader(totals.installed, totals.total || (featuredCatalog.length + services.length));

      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.gap = '12px';

      // Строка поиска и кнопка своего сервера
      const searchRow = document.createElement('div');
      searchRow.className = 'lx-search-row';

      const searchBox = document.createElement('div');
      searchBox.className = 'lx-search-box';
      const searchIco = icon('search', 'lx-search-ico');
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.className = 'lx-search-input';
      searchInput.value = pluginQuery;
      searchInput.placeholder = 'Поиск дополнений…';
      searchInput.setAttribute('aria-label', 'Поиск дополнений');
      searchBox.append(searchIco, searchInput);

      const sortBtn = document.createElement('button');
      sortBtn.type = 'button';
      sortBtn.className = 'lx-pill-btn lx-pill-secondary lx-sort-btn';
      sortBtn.append(icon('sort'), document.createTextNode(SORT_LABELS_PLUGINS[pluginSort]));

      const addMcpBtn = document.createElement('button');
      addMcpBtn.id = 'lxMcpAddToggle';
      addMcpBtn.type = 'button';
      addMcpBtn.className = 'lx-pill-btn lx-pill-primary';
      addMcpBtn.textContent = showMcpForm ? 'Скрыть форму' : '+ Свой MCP';

      searchRow.append(searchBox, sortBtn, addMcpBtn);
      wrap.append(searchRow);

      if (showMcpForm) wrap.append(buildMcpForm());

      // Встроенные модули системы: проводник, консоль, браузер и YouTube подключены по умолчанию
      // и не являются внешними MCP-расширениями.
      if (!onlyInstalled && !pluginQuery.trim()) {
        const builtins = document.createElement('section');
        builtins.className = 'ae-builtins-section';
        const builtinsHead = document.createElement('div');
        builtinsHead.style.display = 'flex';
        builtinsHead.style.alignItems = 'baseline';
        builtinsHead.style.justifyContent = 'space-between';
        builtinsHead.append(sectionHeading('Встроено по умолчанию'));
        const builtinsNote = document.createElement('span');
        builtinsNote.style.fontSize = '12px';
        builtinsNote.style.color = 'var(--lx-text-3, var(--text-3))';
        builtinsNote.textContent = 'автоматически подключено в Nox';
        builtinsHead.append(builtinsNote);
        builtins.append(builtinsHead);

        const bGrid = document.createElement('div');
        bGrid.className = 'ae-builtins-grid';
        for (const item of [
          { kind: 'explorer', title: 'Проводник', sub: 'Файлы и папки' },
          { kind: 'console', title: 'Консоль', sub: 'PowerShell и команды' },
          { kind: 'browser', title: 'Браузер', sub: 'Вкладки и веб-поиск' },
          { kind: 'youtube', title: 'YouTube', sub: 'Музыка и видео' },
        ]) {
          const card = document.createElement('div');
          card.className = 'ae-builtin-card';
          card.dataset.builtin = item.kind;
          card.append(builtinIconBox(item.kind, 32));
          const meta = document.createElement('div');
          meta.className = 'ae-builtin-meta';
          const t = document.createElement('span');
          t.className = 'ae-builtin-title';
          t.textContent = item.title;
          const s = document.createElement('span');
          s.className = 'ae-builtin-sub';
          s.textContent = item.sub;
          meta.append(t, s);
          card.append(meta, badge('подключён', 'ok'));
          bGrid.append(card);
        }
        builtins.append(bGrid);
        wrap.append(builtins);
      }

      // Внешние сервисы: короткие карточки с входом в аккаунт, data-service для проверок окна.
      if (featuredCatalog.length) {
        const featuredSection = document.createElement('section');
        featuredSection.style.display = 'flex';
        featuredSection.style.flexDirection = 'column';
        featuredSection.style.gap = '8px';
        const featuredHead = document.createElement('div');
        featuredHead.style.display = 'flex';
        featuredHead.style.alignItems = 'baseline';
        featuredHead.style.justifyContent = 'space-between';
        featuredHead.append(sectionHeading('Внешние сервисы'));
        const note = document.createElement('span');
        note.style.fontSize = '12px';
        note.style.color = 'var(--lx-text-3, var(--text-3))';
        note.textContent = 'вход в аккаунт';
        featuredHead.append(note);
        featuredSection.append(featuredHead);

        const chips = document.createElement('div');
        chips.style.display = 'flex';
        chips.style.flexWrap = 'wrap';
        chips.style.gap = '8px';
        for (const item of featuredCatalog) {
          if (onlyInstalled && !featuredStatus(item).installed) continue;
          const status = featuredStatus(item);
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'ae-subtab';
          chip.dataset.service = item.id;
          chip.disabled = status.action === 'mail' && (!mail || !mail.credentials || Boolean(mail.connected) || mailConnecting);
          chip.title = (item.description || item.title || '') + ' — ' + status.text;
          chip.style.display = 'inline-flex';
          chip.style.alignItems = 'center';
          chip.style.gap = '8px';
          chip.append(iconBox(item.id, item.title, 22));
          const name = document.createElement('span');
          name.textContent = item.title || item.id;
          chip.append(name);
          const state = document.createElement('span');
          state.style.fontSize = '11.5px';
          state.style.color = 'var(--lx-text-3, var(--text-3))';
          state.textContent = status.text;
          chip.append(state);
          chip.addEventListener('click', () => activateFeatured(item));
          chips.append(chip);
        }
        if (chips.childElementCount) featuredSection.append(chips);
        wrap.append(featuredSection);
      }

      // Мои подключения: поиск, фильтры и живые серверы из настроек.
      const mine = document.createElement('section');
      mine.className = 'lx-mcp-installed';
      mine.style.display = 'flex';
      mine.style.flexDirection = 'column';
      mine.style.gap = '8px';
      const mineHead = document.createElement('div');
      mineHead.className = 'lx-mcp-installed-head';
      mineHead.append(sectionHeading('Мои подключения'));
      const reload = makeButton('Обновить', 'lx-pill-btn lx-pill-secondary');
      reload.id = 'lxMcpReload';
      reload.disabled = mcpLoading;
      reload.addEventListener('click', () => { load(); });
      mineHead.append(reload);
      mine.append(mineHead);

      const controls = document.createElement('div');
      controls.className = 'lx-mcp-server-controls';
      const serverSearch = document.createElement('input');
      serverSearch.id = 'lxMcpServerSearch';
      serverSearch.type = 'search';
      serverSearch.className = 'lx-search-input';
      serverSearch.value = serverQuery;
      serverSearch.placeholder = 'Поиск подключений…';
      serverSearch.setAttribute('aria-label', 'Поиск подключений');
      serverSearch.addEventListener('input', () => {
        serverQuery = serverSearch.value;
        renderPlugins();
      });
      const statusFilter = document.createElement('select');
      statusFilter.id = 'lxMcpStatusFilter';
      statusFilter.className = 'ae-select';
      statusFilter.setAttribute('aria-label', 'Фильтр подключений');
      for (const [value, label] of [
        ['all', 'Все состояния'],
        ['connected', 'Подключённые'],
        ['configured', 'Настроенные'],
        ['error', 'Ошибки'],
        ['drift', 'Изменения действий'],
      ]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        statusFilter.append(option);
      }
      statusFilter.value = serverFilter;
      statusFilter.addEventListener('change', () => {
        serverFilter = statusFilter.value;
        renderPlugins();
      });
      controls.append(serverSearch, statusFilter);
      mine.append(controls);

      if (mcpLoadError) {
        const error = textBlock(mcpLoadError, 'lx-mcp-error');
        error.id = 'lxMcpLoadError';
        error.setAttribute('role', 'alert');
        const retryLoad = makeButton('Повторить загрузку', 'lx-pill-btn lx-pill-secondary');
        retryLoad.id = 'lxMcpRetryLoad';
        retryLoad.addEventListener('click', () => { load(); });
        error.append(document.createElement('br'), retryLoad);
        mine.append(error);
      }

      const query = serverQuery.trim().toLowerCase();
      const visibleServers = mcpServers.filter((server) => {
        const status = serverStatus(server);
        const group = serverGroup(status);
        if (serverFilter === 'connected' && group !== 'connected') return false;
        if (serverFilter === 'configured' && group !== 'configured') return false;
        if (serverFilter === 'error' && group !== 'error') return false;
        if (serverFilter === 'drift' && status !== 'drift') return false;
        if (!query) return true;
        const tools = Array.isArray(server.tools) ? server.tools : [];
        const haystack = [
          server.name,
          server.target,
          statusLine(server),
          detailsTitle(server),
          ...tools.map((tool) => [tool && tool.name, tool && tool.title, tool && tool.description].filter(Boolean).join(' ')),
        ].join(' ').toLowerCase();
        return haystack.includes(query);
      });
      if (!visibleServers.length) {
        mine.append(emptyBox(mcpServers.length ? 'По выбранным фильтрам ничего не найдено.' : 'Подключений пока нет. Добавьте сервис из каталога или свою команду.'));
      }
      for (const server of visibleServers) {
        const row = document.createElement('div');
        row.className = 'lx-addon-card lx-mcp-server-card';
        row.dataset.serverName = server.name;
        row.dataset.status = serverStatus(server);
        row.dataset.focusKey = 'card:' + server.name;
        row.style.minHeight = '0';
        row.style.padding = '12px 14px';
        row.style.gap = '12px';
        row.append(iconBox(server.name, server.name, 38));
        const info = document.createElement('div');
        info.className = 'lx-addon-info';
        const titleRow = document.createElement('div');
        titleRow.className = 'lx-addon-title-row';
        const title = document.createElement('span');
        title.className = 'lx-addon-title';
        title.textContent = server.name;
        titleRow.append(title);
        const catalogEntry = LOGOS && LOGOS.service(server.name);
        const statusBadge = serverBadge(server);
        titleRow.append(badge(statusBadge.label, statusBadge.tone));
        if (catalogEntry && catalogEntry.verified === false) titleRow.append(badge('не проверено', 'warn'));
        const meta = document.createElement('p');
        meta.className = 'lx-addon-desc';
        meta.textContent = describeServer(server, catalogEntry);
        const stateLine = document.createElement('p');
        stateLine.className = 'lx-hint';
        stateLine.textContent = [detailsTitle(server), statusLine(server)].filter(Boolean).join(' · ');
        info.append(titleRow, meta, stateLine);
        row.append(info);

        const actions = document.createElement('div');
        actions.className = 'lx-addon-act';
        actions.style.display = 'flex';
        actions.style.flexWrap = 'wrap';
        actions.style.gap = '6px';
        const details = makeButton('Детали');
        details.dataset.focusKey = 'details:' + server.name;
        details.addEventListener('click', () => openServerDetails(server, details));
        actions.append(details);
        if (serverStatus(server) === 'error' && bridge.has('mcpToggle')) {
          const retry = makeButton('Повторить');
          retry.dataset.focusKey = 'retry:' + server.name;
          retry.addEventListener('click', () => retryServer(server, retry));
          actions.append(retry);
        }
        if (serverStatus(server) === 'drift' && bridge.has('mcpApprove')) {
          const inspectDrift = makeButton('Проверить изменения', 'lx-pill-btn lx-pill-primary');
          inspectDrift.dataset.focusKey = 'drift:' + server.name;
          inspectDrift.addEventListener('click', () => openDrift(server, inspectDrift));
          actions.append(inspectDrift);
        }
        if (bridge.has('mcpToggle') && serverStatus(server) !== 'connecting') {
          const toggle = makeButton(server.disabled ? 'Включить' : 'Выключить');
          toggle.dataset.focusKey = 'toggle:' + server.name;
          toggle.addEventListener('click', () => toggleServer(server, !server.disabled, toggle));
          actions.append(toggle);
        }
        if (bridge.has('mcpRemove')) {
          const remove = makeButton('Удалить');
          remove.dataset.focusKey = 'remove:' + server.name;
          remove.addEventListener('click', () => openDelete(server, remove));
          actions.append(remove);
        }
        row.append(actions);
        mine.append(row);
      }
      wrap.append(mine);

      // Каталог: сетка карточек, справа категории
      const layout = document.createElement('div');
      layout.className = 'lx-addons-grid';
      const mainCol = document.createElement('div');
      mainCol.className = 'lx-addons-main';

      const groupHead = document.createElement('button');
      groupHead.type = 'button';
      groupHead.className = pluginCollapsed ? 'lx-group-head is-collapsed' : 'lx-group-head';
      groupHead.setAttribute('aria-expanded', String(!pluginCollapsed));
      groupHead.setAttribute('aria-controls', 'mcpAddonCards');
      const groupTitle = document.createElement('span');
      const groupChevron = document.createElement('span');
      groupChevron.className = 'lx-group-chevron';
      groupChevron.append(icon('chevronDown'));
      groupHead.append(groupTitle, groupChevron);
      groupHead.addEventListener('click', () => {
        pluginCollapsed = !pluginCollapsed;
        groupHead.classList.toggle('is-collapsed', pluginCollapsed);
        groupHead.setAttribute('aria-expanded', String(!pluginCollapsed));
        cardsHost.hidden = pluginCollapsed;
      });

      const cardsHost = document.createElement('div');
      cardsHost.id = 'mcpAddonCards';
      cardsHost.className = 'ae-cards-grid';
      cardsHost.hidden = pluginCollapsed;
      mainCol.append(groupHead, cardsHost);

      const sideCol = document.createElement('aside');
      sideCol.className = 'lx-cat-col';
      sideCol.setAttribute('aria-label', 'Категории дополнений');

      function categoryTitle(id) {
        const found = categories.find((category) => category.id === id);
        return found ? found.title : 'Все';
      }

      function matchesFilter(service) {
        if (onlyInstalled && !installedNames.has(service.id)) return false;
        if (pluginCategory !== 'all' && service.category !== pluginCategory) return false;
        const query = pluginQuery.trim().toLowerCase();
        if (!query) return true;
        const haystack = [
          service.id,
          service.title,
          service.description,
          categoryTitle(service.category),
          TRANSPORT_LABELS[service.transport] || '',
        ].join(' ').toLowerCase();
        return haystack.includes(query);
      }

      function paint() {
        const list = services
          .filter(matchesFilter)
          .sort((a, b) => {
            if (pluginSort === 'alpha') return String(a.title).localeCompare(String(b.title), 'ru');
            if (pluginSort === 'verified') return Number(b.verified) - Number(a.verified) || String(a.title).localeCompare(String(b.title), 'ru');
            return 0;
          });
        groupTitle.textContent = (pluginCategory === 'all' ? 'Каталог сервисов' : categoryTitle(pluginCategory)) + ' (' + list.length + ')';
        if (!services.length) {
          cardsHost.classList.remove('is-grouped');
          cardsHost.replaceChildren(emptyBox('Каталог дополнений загружается…'));
          return;
        }
        if (!list.length) {
          cardsHost.classList.remove('is-grouped');
          cardsHost.replaceChildren(emptyBox('По выбранным фильтрам ничего не найдено.'));
          return;
        }
        const canGroup = pluginCategory === 'all' && !pluginQuery.trim() && !onlyInstalled && pluginSort === 'category';
        if (canGroup) {
          cardsHost.classList.add('is-grouped');
          const blocks = [];
          for (const category of categories) {
            const items = list.filter((service) => service.category === category.id);
            if (!items.length) continue;
            const block = document.createElement('section');
            block.className = 'ae-cat-block';
            const head = document.createElement('div');
            head.className = 'ae-cat-block-head';
            const titleEl = document.createElement('span');
            titleEl.textContent = category.title;
            const cntEl = document.createElement('span');
            cntEl.className = 'ae-cat-block-count';
            cntEl.textContent = String(items.length);
            head.append(titleEl, cntEl);
            const subGrid = document.createElement('div');
            subGrid.className = 'ae-cards-grid';
            subGrid.replaceChildren(...items.map((service) => buildServiceCard(service)));
            block.append(head, subGrid);
            blocks.push(block);
          }
          cardsHost.replaceChildren(...blocks);
          return;
        }
        cardsHost.classList.remove('is-grouped');
        cardsHost.replaceChildren(...list.map((service) => buildServiceCard(service)));
      }

      function buildServiceCard(service) {
        const card = document.createElement('div');
        card.className = 'ae-grid-card';
        card.dataset.addon = service.id;
        card.dataset.focusKey = 'addon:' + service.id;
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.setAttribute('aria-expanded', 'false');
        card.setAttribute('aria-label', 'Открыть карточку: ' + service.title);
        card.setAttribute('aria-controls', 'mcpAddonDetails-' + service.id);
        card.style.cursor = 'pointer';
        // Кольцо фокуса карточки задаёт CSS: .ae-grid-card:focus-visible { outline: 2px solid var(--focus); }

        const head = document.createElement('div');
        head.className = 'ae-grid-card-head';
        const headLeft = document.createElement('div');
        headLeft.style.display = 'flex';
        headLeft.style.alignItems = 'center';
        headLeft.style.gap = '9px';
        headLeft.style.minWidth = '0';
        headLeft.append(iconBox(service.id, service.title, 34));
        const titleWrap = document.createElement('div');
        titleWrap.style.display = 'flex';
        titleWrap.style.flexDirection = 'column';
        titleWrap.style.minWidth = '0';
        const title = document.createElement('strong');
        title.textContent = service.title;
        title.style.fontSize = '13.5px';
        title.style.lineHeight = '1.25';
        const sub = document.createElement('span');
        sub.style.fontSize = '11.5px';
        sub.style.color = 'var(--lx-text-3, var(--text-3))';
        sub.textContent = categoryTitle(service.category) + ' · ' + (TRANSPORT_LABELS[service.transport] || '');
        titleWrap.append(title, sub);
        headLeft.append(titleWrap);
        head.append(headLeft);
        const verifiedMark = verificationMark(service.verified);
        if (verifiedMark) head.append(badge(verifiedMark, 'warn'));
        card.append(head);

        const desc = document.createElement('p');
        desc.className = 'ae-grid-card-desc';
        desc.textContent = service.description;
        desc.style.display = '-webkit-box';
        desc.style.webkitLineClamp = '3';
        desc.style.webkitBoxOrient = 'vertical';
        desc.style.overflow = 'hidden';
        card.append(desc);

        const footer = document.createElement('div');
        footer.className = 'ae-grid-card-foot';

        if (installedNames.has(service.id)) {
          const done = document.createElement('span');
          done.className = 'ae-badge is-ok';
          done.textContent = 'Добавлен';
          footer.append(done);
        } else if (needsKey(service)) {
          const keyNote = document.createElement('span');
          keyNote.className = 'ae-badge';
          keyNote.textContent = 'нужен ключ';
          keyNote.title = 'Переменные окружения: ' + envKeyNames(service.envKeys);
          footer.append(keyNote);
          // У сервиса с ключами «Инструкция» есть всегда: без ссылки честно говорим, что её нет.
          footer.append(buildGuideButton(service, 'Инструкция ↗', 'Инструкция для этого сервиса недоступна'));
        } else {
          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
          addBtn.dataset.focusKey = 'addon-add:' + service.id;
          addBtn.textContent = service.transport === 'http' ? 'Подключить' : 'Добавить';
          addBtn.title = service.transport === 'http'
            ? 'Добавить облачный сервер: ' + withHttps(service.url)
            : 'Добавить локальный сервер: ' + service.command;
          addBtn.addEventListener('click', () => {
            addBtn.disabled = true;
            const target = service.transport === 'http' ? withHttps(service.url) : service.command;
            const argsText = service.transport === 'http' ? '' : (service.args || []).join(' ');
            connectService(service.id, target, argsText);
          });
          footer.append(addBtn);
          if (service.docs) {
            footer.append(buildGuideButton(service, 'Инструкция ↗'));
          }
        }
        card.append(footer);

        // Карточка раскрывается: видно подключение, имена переменных (не значения)
        // и честное объяснение, что без ключа сервис не добавляется молча.
        const details = document.createElement('div');
        details.id = 'mcpAddonDetails-' + service.id;
        details.className = 'ae-grid-card-details';
        details.hidden = true;
        details.style.marginTop = '8px';
        details.style.paddingTop = '8px';
        details.style.borderTop = '1px solid color-mix(in srgb, var(--border) 55%, transparent)';
        details.style.display = 'none';
        details.style.flexDirection = 'column';
        details.style.gap = '5px';
        details.style.fontSize = '12px';
        details.style.lineHeight = '1.4';
        details.style.color = 'var(--lx-text-2, var(--text-2))';

        const transportLine = document.createElement('span');
        transportLine.textContent = service.transport === 'http'
          ? 'Подключение: через интернет · ' + withHttps(service.url)
          : 'Подключение: на компьютере · ' + service.command;
        details.append(transportLine);

        const keysLine = document.createElement('span');
        if (needsKey(service)) {
          keysLine.textContent = 'Нужны ключи (только имена): ' + envKeyNames(service.envKeys)
            + '. Значения в каталоге не хранятся — их задаёт владелец в настройках сборки.';
          keysLine.style.color = 'var(--lx-warn, var(--warn, inherit))';
        } else {
          keysLine.textContent = 'Отдельные ключи не нужны.';
        }
        details.append(keysLine);

        const verifiedLine = document.createElement('span');
        verifiedLine.textContent = service.verified
          ? 'Запись проверена в реестрах npm/PyPI и по HTTP-статусу.'
          : 'Запись ещё не проверена — доверять ей как проверенной нельзя.';
        details.append(verifiedLine);

        card.append(details);

        const toggleDetails = () => {
          const open = details.hidden;
          details.hidden = !open;
          details.style.display = open ? 'flex' : 'none';
          card.setAttribute('aria-expanded', String(open));
          card.setAttribute('aria-label', (open ? 'Свернуть карточку: ' : 'Открыть карточку: ') + service.title);
          card.style.boxShadow = open ? 'inset 0 0 0 1px rgba(80, 112, 221, 0.55)' : '';
        };
        card.addEventListener('click', (event) => {
          if (event.target.closest('button')) return;
          if (details.contains(event.target)) return;
          toggleDetails();
        });
        card.addEventListener('keydown', (event) => {
          // Esc закрывает раскрытые подробности из любого элемента карточки.
          if (event.key === 'Escape' && !details.hidden) {
            event.preventDefault();
            event.stopPropagation();
            toggleDetails();
            card.focus({ preventScroll: true });
            return;
          }
          if (event.target !== card) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggleDetails();
          }
        });

        return card;
      }

      searchInput.addEventListener('input', () => {
        pluginQuery = searchInput.value;
        paint();
      });
      sortBtn.addEventListener('click', () => {
        const order = ['category', 'alpha', 'verified'];
        pluginSort = order[(order.indexOf(pluginSort) + 1) % order.length];
        sortBtn.replaceChildren(icon('sort'), document.createTextNode(SORT_LABELS_PLUGINS[pluginSort]));
        paint();
      });
      addMcpBtn.addEventListener('click', () => {
        showMcpForm = !showMcpForm;
        renderBody();
      });

      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = pluginCategory === 'all' ? 'lx-cat-btn is-active' : 'lx-cat-btn';
      allBtn.textContent = 'Все (' + services.length + ')';
      allBtn.addEventListener('click', () => {
        pluginCategory = 'all';
        renderBody();
      });
      sideCol.append(allBtn);
      for (const category of categories) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = pluginCategory === category.id ? 'lx-cat-btn is-active' : 'lx-cat-btn';
        const count = services.filter((service) => service.category === category.id).length;
        btn.textContent = category.title + ' (' + count + ')';
        btn.addEventListener('click', () => {
          pluginCategory = category.id;
          renderBody();
        });
        sideCol.append(btn);
      }

      layout.append(mainCol, sideCol);
      wrap.append(layout);

      const legal = document.createElement('p');
      legal.className = 'ae-muted';
      legal.style.margin = '0';
      legal.textContent = 'Значки: Simple Icons (CC0 1.0); названия сервисов — товарные знаки их владельцев. Монограммы нарисованы для Nox.';
      wrap.append(legal);

      contentHost.replaceChildren(wrap);
      paint();
    }

    function serverBadge(server) {
      const status = serverStatus(server);
      if (status === 'connected') {
        const count = Number(server.toolCount) || (Array.isArray(server.tools) ? server.tools.length : 0);
        return { label: 'подключён · ' + count + ' действ.', tone: 'ok' };
      }
      if (status === 'connecting') return { label: 'подключается', tone: 'info' };
      if (status === 'disabled') return { label: 'выключен', tone: 'muted' };
      if (status === 'idle') return { label: 'не подключён', tone: 'muted' };
      if (status === 'legacy') return { label: 'при запуске', tone: 'muted' };
      if (status === 'error') return { label: 'ошибка', tone: 'danger' };
      return { label: 'набор действий изменился', tone: 'warn' };
    }

    function describeServer(server, entry) {
      if (server.error) return String(server.error).slice(0, 240);
      const transport = server.transport === 'http' ? 'через интернет' : 'на компьютере';
      const address = server.target ? ' · ' + server.target : '';
      const title = entry ? entry.title : server.name;
      return title + ' · ' + transport + address;
    }

    function buildMcpForm() {
      const form = document.createElement('form');
      form.className = 'lx-card lx-mcp-form';
      form.noValidate = true;
      const heading = document.createElement('div');
      heading.className = 'lx-card-subtitle';
      heading.textContent = 'Подключить свой MCP-сервер';
      const row = document.createElement('div');
      row.className = 'lx-mcp-form-row';
      const nameIn = document.createElement('input');
      nameIn.id = 'lxMcpName';
      nameIn.className = 'lx-input';
      nameIn.placeholder = 'Имя сервиса';
      nameIn.setAttribute('aria-label', 'Имя сервиса');
      nameIn.maxLength = 40;
      nameIn.autocomplete = 'off';
      nameIn.value = mcpDraft.name;
      const targetIn = document.createElement('input');
      targetIn.id = 'lxMcpTarget';
      targetIn.className = 'lx-input';
      targetIn.placeholder = 'Команда или адрес (https://…)';
      targetIn.setAttribute('aria-label', 'Команда или адрес');
      targetIn.maxLength = 400;
      targetIn.autocomplete = 'off';
      targetIn.value = mcpDraft.target;
      const argsIn = document.createElement('input');
      argsIn.id = 'lxMcpArgs';
      argsIn.className = 'lx-input';
      argsIn.placeholder = 'Аргументы через пробел (необязательно)';
      argsIn.setAttribute('aria-label', 'Аргументы команды');
      argsIn.maxLength = 4000;
      argsIn.autocomplete = 'off';
      argsIn.value = mcpDraft.args;
      const error = document.createElement('div');
      error.id = 'lxMcpAddError';
      error.className = 'lx-mcp-form-error';
      error.hidden = !addError;
      error.setAttribute('role', 'alert');
      error.textContent = addError;
      const submit = document.createElement('button');
      submit.id = 'lxMcpAddSubmit';
      submit.type = 'submit';
      submit.className = 'lx-pill-btn lx-pill-primary';
      submit.textContent = addBusy ? 'Добавляю…' : 'Добавить';
      submit.disabled = addBusy;
      row.append(nameIn, targetIn, argsIn, submit);

      const fields = [nameIn, targetIn, argsIn];
      for (const field of fields) {
        field.addEventListener('input', () => {
          mcpDraft = { name: nameIn.value, target: targetIn.value, args: argsIn.value };
          if (!addTouched) return;
          addError = validateAdd(mcpDraft.name, mcpDraft.target, mcpDraft.args);
          error.textContent = addError;
          error.hidden = !addError;
          for (const input of fields) input.setAttribute('aria-invalid', String(Boolean(addError)));
        });
      }

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (addBusy) return;
        addTouched = true;
        addError = validateAdd(nameIn.value, targetIn.value, argsIn.value);
        error.textContent = addError;
        error.hidden = !addError;
        for (const field of fields) field.setAttribute('aria-invalid', String(Boolean(addError)));
        if (addError) {
          const first = fields.find((field) => !field.value.trim()) || fields[0];
          first.focus();
          return;
        }
        addBusy = true;
        submit.disabled = true;
        submit.textContent = 'Добавляю…';
        const result = await connectService(nameIn.value.trim(), targetIn.value.trim(), argsIn.value.trim());
        addBusy = false;
        if (!result) {
          submit.disabled = false;
          submit.textContent = 'Добавить';
        } else {
          mcpDraft = { name: '', target: '', args: '' };
          addError = '';
          addTouched = false;
        }
      });
      form.append(heading, row, error);
      return form;
    }

    // ── «Команды»: паки команд ───────────────────────────────────
    function renderCommands() {
      const packItems = serverPacks.length
        ? serverPacks.map((pack) => {
            const meta = PACK_UI_META[pack.id] || {};
            const totalCount = Number(pack.total) || 0;
            const installed = Number(pack.installed) || 0;
            const isFull = totalCount > 0 && installed >= totalCount;
            const partial = installed > 0 && installed < totalCount
              ? ' (установлено ' + installed + '/' + totalCount + ')'
              : (totalCount ? ' (' + totalCount + ' команд)' : '');
            return {
              id: 'pack-' + pack.id,
              packId: pack.id,
              title: pack.title || meta.title || pack.id,
              desc: (pack.hint || meta.desc || '') + partial,
              category: meta.category || 'default',
              popular: meta.popular !== undefined ? meta.popular : true,
              icon: meta.icon || 'archive',
              tint: meta.tint || '#2559E8',
              installed: isFull,
              installedCount: installed,
              totalCount: totalCount,
            };
          })
        : COMMAND_ADDONS;

      const installedN = packItems.filter((item) => item.installed).length;
      syncTabsHeader(installedN, packItems.length);

      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.gap = '12px';

      const searchRow = document.createElement('div');
      searchRow.className = 'lx-search-row';
      const searchBox = document.createElement('div');
      searchBox.className = 'lx-search-box';
      const searchIco = icon('search', 'lx-search-ico');
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.className = 'lx-search-input';
      searchInput.value = commandQuery;
      searchInput.placeholder = 'Поиск команд…';
      searchInput.setAttribute('aria-label', 'Поиск команд');
      searchBox.append(searchIco, searchInput);

      const sortBtn = document.createElement('button');
      sortBtn.type = 'button';
      sortBtn.className = 'lx-pill-btn lx-pill-secondary lx-sort-btn';
      sortBtn.append(icon('sort'), document.createTextNode(SORT_LABELS_COMMANDS[commandSort]));
      sortBtn.addEventListener('click', () => {
        const order = ['popular', 'alpha', 'installed'];
        commandSort = order[(order.indexOf(commandSort) + 1) % order.length];
        sortBtn.replaceChildren(icon('sort'), document.createTextNode(SORT_LABELS_COMMANDS[commandSort]));
        paint();
      });
      searchRow.append(searchBox, sortBtn);
      wrap.append(searchRow);

      const layout = document.createElement('div');
      layout.className = 'lx-addons-grid';
      const mainCol = document.createElement('div');
      mainCol.className = 'lx-addons-main';

      const groupHead = document.createElement('button');
      groupHead.type = 'button';
      groupHead.className = commandCollapsed ? 'lx-group-head is-collapsed' : 'lx-group-head';
      groupHead.setAttribute('aria-expanded', String(!commandCollapsed));
      const groupTitle = document.createElement('span');
      const groupChevron = document.createElement('span');
      groupChevron.className = 'lx-group-chevron';
      groupChevron.append(icon('chevronDown'));
      groupHead.append(groupTitle, groupChevron);

      const cardsHost = document.createElement('div');
      cardsHost.className = 'lx-addon-cards';
      cardsHost.hidden = commandCollapsed;
      groupHead.addEventListener('click', () => {
        commandCollapsed = !commandCollapsed;
        groupHead.classList.toggle('is-collapsed', commandCollapsed);
        groupHead.setAttribute('aria-expanded', String(!commandCollapsed));
        cardsHost.hidden = commandCollapsed;
      });
      mainCol.append(groupHead, cardsHost);

      const sideCol = document.createElement('aside');
      sideCol.className = 'lx-cat-col';
      sideCol.setAttribute('aria-label', 'Категории команд');

      function categoryLabel(id) {
        const found = PACK_CATEGORIES.find((category) => category.id === id);
        return found ? found.label : 'Все';
      }

      function paint() {
        const query = commandQuery.trim().toLowerCase();
        let list = packItems.filter((item) => {
          if (onlyInstalled && !item.installed) return false;
          if (commandCategory === 'popular' && !item.popular && !query) return false;
          if (commandCategory !== 'popular' && item.category !== commandCategory) return false;
          if (query && !(String(item.title) + ' ' + String(item.desc)).toLowerCase().includes(query)) return false;
          return true;
        });
        if (commandSort === 'alpha') list = list.slice().sort((a, b) => String(a.title).localeCompare(String(b.title), 'ru'));
        else if (commandSort === 'installed') list = list.slice().sort((a, b) => Number(b.installed) - Number(a.installed));
        groupTitle.textContent = categoryLabel(commandCategory) + ' (' + list.length + ')';
        if (!list.length) {
          cardsHost.replaceChildren(emptyBox('По выбранным фильтрам ничего не найдено.'));
          return;
        }
        cardsHost.replaceChildren(...list.map((item) => buildCommandCard(item)));
      }

      function buildCommandCard(item) {
        const card = document.createElement('div');
        card.className = 'lx-addon-card';
        card.setAttribute('role', 'button');
        card.tabIndex = 0;
        card.dataset.installed = String(Boolean(item.installed));
        card.title = item.installed ? 'Нажмите для настройки или переключения' : 'Нажмите для установки';
        const box = document.createElement('div');
        box.className = 'lx-addon-ico-box';
        box.append(icon(item.icon || 'archive'));
        const info = document.createElement('div');
        info.className = 'lx-addon-info';
        const titleRow = document.createElement('div');
        titleRow.className = 'lx-addon-title-row';
        const title = document.createElement('span');
        title.className = 'lx-addon-title';
        title.textContent = item.title;
        titleRow.append(title);
        if (item.installed) titleRow.append(badge('установлен', 'ok'));
        const desc = document.createElement('p');
        desc.className = 'lx-addon-desc';
        desc.textContent = item.desc;
        info.append(titleRow, desc);
        card.append(box, info);
        const act = document.createElement('div');
        act.className = 'lx-addon-act';
        const install = document.createElement('button');
        install.type = 'button';
        install.className = item.installed ? 'lx-pill-btn lx-pill-secondary' : 'lx-pill-btn lx-pill-primary';
        install.textContent = item.installed ? 'Состав' : 'Открыть';
        install.addEventListener('click', (event) => {
          event.stopPropagation();
          inspectPackItem(item);
        });
        act.append(install);
        card.append(act);
        const activate = () => inspectPackItem(item);
        card.addEventListener('click', activate);
        card.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activate();
          }
        });
        return card;
      }

      searchInput.addEventListener('input', () => {
        commandQuery = searchInput.value;
        paint();
      });

      for (const category of PACK_CATEGORIES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = category.id === commandCategory ? 'lx-cat-btn is-active' : 'lx-cat-btn';
        btn.textContent = category.label;
        btn.addEventListener('click', () => {
          commandCategory = category.id;
          renderBody();
        });
        sideCol.append(btn);
      }

      layout.append(mainCol, sideCol);
      wrap.append(layout);
      contentHost.replaceChildren(wrap);
      paint();
    }

    // ── «Озвучка»: голоса и синтез ───────────────────────────────
    function renderVoices() {
      syncTabsHeader(0, 0);
      const wrap = document.createElement('div');
      wrap.className = 'lx-voices-wrap';

      const subTabs = document.createElement('div');
      subTabs.className = 'lx-subtabs';
      for (const [id, text] of [['list', 'Голоса'], ['synth', 'Синтез голоса']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = voiceSubTab === id ? 'lx-pill-tab is-active' : 'lx-pill-tab';
        b.textContent = text;
        b.addEventListener('click', () => {
          voiceSubTab = id;
          renderBody();
        });
        subTabs.append(b);
      }
      wrap.append(subTabs);

      const settings = store.state.settings;
      const cloud = settings.voiceOutput === 'cloud';
      const available = settings.voiceCloudAvailable === true;
      const card = document.createElement('div');
      card.className = 'lx-card lx-synth-card';
      const heading = document.createElement('h3');
      heading.className = 'lx-section-title';
      heading.textContent = voiceSubTab === 'synth' ? 'Настройки синтеза голоса Nox' : 'Облачный голос';
      const status = document.createElement('p');
      status.className = 'lx-hint';
      status.setAttribute('role', 'status');
      if (!available) status.textContent = 'Облачная озвучка не настроена.';
      else if (!cloud) status.textContent = 'Озвучка выключена.';
      else if (settings.quiet) status.textContent = 'Включён тихий режим.';
      else status.textContent = 'Облачная озвучка включена.';
      card.append(heading);

      if (voiceSubTab === 'synth') {
        const field = document.createElement('label');
        field.className = 'ae-field';
        field.textContent = 'Режим озвучки';
        const select = document.createElement('select');
        select.className = 'ae-select';
        select.add(new Option('Выключена (по умолчанию)', 'off'));
        select.add(new Option('Облачная', 'cloud'));
        select.value = cloud ? 'cloud' : 'off';
        select.addEventListener('change', async () => {
          select.disabled = true;
          await store.setSetting('voiceOutput', select.value);
          renderBody();
          contentHost.querySelector('.ae-select')?.focus();
        });
        field.append(select);
        card.append(field);
      }

      const preview = document.createElement('button');
      preview.type = 'button';
      preview.className = 'lx-pill-btn lx-pill-primary';
      preview.append(icon('play'), document.createTextNode(voiceSubTab === 'synth' ? 'Проверить озвучку' : 'Прослушать'));
      preview.disabled = !cloud || !available || settings.quiet === true;
      preview.addEventListener('click', async () => {
        preview.disabled = true;
        status.textContent = 'Воспроизводится…';
        const result = await bridge.call('voiceTest').catch(() => null);
        status.textContent = result && result.ok ? 'Прослушивание завершилось.' : (result && result.error) || 'Не удалось воспроизвести голос.';
        preview.disabled = false;
      });
      card.append(status, preview);
      wrap.append(card);
      contentHost.replaceChildren(wrap);
    }

    let extPanel = null;
    function renderExtensions() {
      syncTabsHeader(0, 0);
      if (!extPanel && typeof window !== 'undefined' && window.NoxAetherExtensionsPanel) {
        extPanel = window.NoxAetherExtensionsPanel.createExtensionsPanel({ store, bridge, onSendPrompt });
      }
      if (!extPanel) {
        const p = document.createElement('p');
        p.className = 'lx-hint';
        p.textContent = 'Панель расширений недоступна.';
        contentHost.replaceChildren(p);
        return;
      }
      contentHost.replaceChildren(extPanel.el);
      extPanel.load();
    }

    function renderBody() {
      const focused = document.activeElement;
      const focusKey = focused && contentHost.contains(focused)
        ? (focused.closest('[data-focus-key]')?.dataset.focusKey || focused.dataset.focusKey || focused.id)
        : '';
      const focusedId = focused && contentHost.contains(focused) ? focused.id : '';
      if (activeTab === 'voices') renderVoices();
      else if (activeTab === 'extensions') renderExtensions();
      else if (activeTab === 'commands') renderCommands();
      else renderPlugins();
      if (!focusKey || !visible) return;
      const restored = findAllByAttribute(contentHost, 'data-focus-key', focusKey)[0]
        || (focusedId ? contentHost.querySelector('#' + focusedId) : null);
      if (restored && typeof restored.focus === 'function') restored.focus({ preventScroll: true });
    }

    async function refreshPacks() {
      if (!bridge.has('installPack')) return;
      try {
        const packsRes = await bridge.call('installPack');
        if (packsRes && packsRes.ok && Array.isArray(packsRes.packs)) {
          serverPacks = packsRes.packs;
          renderBody();
        }
      } catch (err) { /* сбой паков не ломает раздел */ }
    }

    function load() {
      if (loadPromise) return loadPromise;
      loadPromise = (async () => {
        mcpLoading = true;
        let mcpRes = null;
        let nextError = '';
        try {
          if (!bridge.has('mcpState')) throw new Error('Состояние подключений недоступно в этой сборке');
          mcpRes = await bridge.call('mcpState');
          if (!mcpRes || mcpRes.ok === false) throw new Error((mcpRes && mcpRes.error) || 'Состояние подключений не получено');
          if (!Array.isArray(mcpRes.servers)) throw new Error('Состояние подключений пришло в неверном формате');
        } catch (err) {
          nextError = bridge.errText(err);
        }
        const [packsRes, mailRes] = await Promise.all([
          bridge.has('installPack') ? bridge.call('installPack').catch(() => null) : null,
          bridge.has('mailState') ? bridge.call('mailState').catch(() => null) : null,
        ]);
        if (!nextError) {
          mcpServers = mcpRes.servers;
          if (Array.isArray(mcpRes.catalog)) featuredCatalog = mcpRes.catalog;
        }
        if (packsRes && packsRes.ok && Array.isArray(packsRes.packs)) serverPacks = packsRes.packs;
        if (mailRes) mail = mailRes;
        mcpLoadError = nextError;
        mcpLoading = false;
        renderBody();
      })().finally(() => { loadPromise = null; });
      return loadPromise;
    }

    function stopPolling() {
      if (pollTimer === null) return;
      if (typeof window !== 'undefined' && typeof window.clearInterval === 'function') window.clearInterval(pollTimer);
      pollTimer = null;
    }

    function startPolling() {
      if (pollTimer !== null || typeof window === 'undefined' || typeof window.setInterval !== 'function') return;
      pollTimer = window.setInterval(() => {
        if (visible && !loadPromise) load();
      }, 3000);
    }

    let dirtyPacksReload = false;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('nox:commands-updated', () => {
        if (!root.hidden) refreshPacks();
        else dirtyPacksReload = true;
      });
    }

    // Значки и снимок каталога подгружаются один раз; когда готовы — перерисовываем раздел.
    withLogos(() => {
      if (!root.hidden) renderBody();
    });
    load();

    let wasActive = false;
    function render(st) {
      const active = st.route === 'mcp';
      visible = active;
      root.hidden = !active;
      if (active) {
        startPolling();
        if (!wasActive || dirtyPacksReload) {
          dirtyPacksReload = false;
          load();
        }
      } else {
        stopPolling();
      }
      wasActive = active;
    }

    function onEvent(ev) {
      if (ev && ev.type === 'commands:changed') {
        if (!root.hidden) refreshPacks();
        else dirtyPacksReload = true;
      }
    }

    return {
      el: root,
      load,
      onEvent,
      setTab,
      render,
    };
  }

  window.NoxAetherMcpView = {
    createMcpView,
    withHttps,
    envKeyNames,
    needsKey,
    verificationMark,
    serverStatus,
    serverGroup,
    validateAdd,
  };
})();
