/* Каталог и рендерер настраиваемых виджетов и столов для раздела «Главная» (Nox Aether).
 * Поддерживает все 26 типов виджетов с честными состояниями (ok/empty/not_connected/stale/error),
 * режим редактирования (перемещение, изменение ширины, настройка параметров, удаление),
 * модалку каталога виджетов и мастер создания стола из 12 шаблонов. */
(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const SCRATCHPAD_KEY = 'aether.home.scratchpad';
  const FOCUS_STATS_KEY = 'aether.home.focusStats';

  const WIDGET_META = {
    clock:      { title: 'Часы и сессия',     cat: 'day',    icon: 'clock',       desc: 'Точное время, дата, длительность сессии и ближайшее напоминание' },
    focus:      { title: 'Таймер фокуса',     cat: 'day',    icon: 'target',      desc: 'Интервалы работы и отдыха Помодоро, перерывы для глаз' },
    today:      { title: 'Сегодня',           cat: 'day',    icon: 'listChecks',  desc: 'Напоминания, встречи и миссии на сегодняшний день' },
    tasks:      { title: 'Задачи',            cat: 'day',    icon: 'checkCircle', desc: 'Активная очередь поручений и статусы выполнения' },
    reminders:  { title: 'Напоминания',       cat: 'day',    icon: 'clock',       desc: 'Ближайшие и просроченные напоминания' },
    calendar:   { title: 'Календарь',         cat: 'day',    icon: 'layers',      desc: 'События из подключённого календаря (.ics или ссылка)' },
    meetings:   { title: 'Встречи',           cat: 'day',    icon: 'user',        desc: 'Ближайшие встречи на неделю и пересечения' },
    goals:      { title: 'Цели',              cat: 'day',    icon: 'flag',        desc: 'Активные цели и прогресс по шагам' },
    scratchpad: { title: 'Быстрая заметка',   cat: 'day',    icon: 'pencil',      desc: 'Локальный черновик с быстрой отправкой в чат Nox' },

    system:     { title: 'Компьютер',         cat: 'system', icon: 'sliders',     desc: 'Реальная загрузка процессора, памяти ОЗУ и аптайм' },
    disk:       { title: 'Диск',              cat: 'system', icon: 'archive',     desc: 'Свободное и занятое место на дисках Windows' },
    apps:       { title: 'Программы',         cat: 'system', icon: 'layers',      desc: 'Часто используемые программы по реальным запускам' },
    downloads:  { title: 'Загрузки',          cat: 'system', icon: 'folder',      desc: 'Состояние папки загрузок и кандидаты на уборку' },
    clipboard:  { title: 'Буфер и вставки',   cat: 'system', icon: 'copy',        desc: 'Последние записи буфера обмена и быстрые вставки' },

    controls:   { title: 'Панель управления', cat: 'nox',    icon: 'sliders',     desc: 'Режим префикса, тихий режим, окно поверх, громкость' },
    history:    { title: 'История команд',    cat: 'nox',    icon: 'history',     desc: 'Последние выполненные действия из журнала Nox' },
    commands:   { title: 'Быстрые команды',   cat: 'nox',    icon: 'commands',    desc: 'Запуск сохранённых голосовых команд в один клик' },
    missions:   { title: 'Миссии',            cat: 'nox',    icon: 'sparkles',    desc: 'Фоновые поручения по расписанию' },
    notes:      { title: 'Память',            cat: 'nox',    icon: 'file',        desc: 'Недавние записи памяти Nox (личные скрыты)' },
    mcp:        { title: 'Подключения',       cat: 'nox',    icon: 'mcp',         desc: 'Статус подключённых MCP-сервисов и плагинов' },
    orb:        { title: 'Аватар',            cat: 'nox',    icon: 'orb',         desc: 'Текущее состояние сферы Nox' },

    weather:    { title: 'Погода',            cat: 'useful', icon: 'globe',       desc: 'Текущая температура и осадки в выбранном городе' },
    currency:   { title: 'Курсы валют',       cat: 'useful', icon: 'sort',        desc: 'Официальные курсы ЦБ РФ с изменением за день' },
    music:      { title: 'Музыка',            cat: 'useful', icon: 'music',       desc: 'Последний трек из истории и быстрый запуск плеера' },
    news:       { title: 'Новости',           cat: 'useful', icon: 'globe',       desc: 'Свежие заголовки из подключённых RSS-лент' },
    pet:        { title: 'Питомец',           cat: 'useful', icon: 'heart',       desc: 'Спокойный декоративный компаньон на столе' },
  };

  const WIDGET_CATS = [
    { id: 'day', title: 'День и фокус' },
    { id: 'system', title: 'Система и файлы' },
    { id: 'nox', title: 'Ассистент и команды' },
    { id: 'useful', title: 'Полезное' },
  ];

  const TEMPLATE_META = {
    home:    { title: 'Главная',         icon: 'home',       desc: 'Погода, курсы, фокус, управление, ПК, история, задачи, музыка и заметка' },
    work:    { title: 'Работа',          icon: 'listChecks', desc: 'Задачи, повестка дня, погода, курсы, быстрые команды и ПК' },
    morning: { title: 'Утро',            icon: 'clock',      desc: 'Часы, погода, курсы ЦБ, план на день и свежие новости' },
    study:   { title: 'Учёба',           icon: 'file',       desc: 'Задачи, сегодня, фоновая музыка и нужные программы' },
    time:    { title: 'Время и заметки', icon: 'target',     desc: 'Часы, таймер фокуса, быстрая заметка, напоминания и память' },
    dev:     { title: 'Разработка',      icon: 'terminal',   desc: 'Задачи, быстрые команды, нагрузка ПК, заметки и новости' },
    games:   { title: 'Игры',            icon: 'gamepad',    desc: 'Монитор ЦП/ОЗУ, частые программы и музыка' },
    media:   { title: 'Медиа',           icon: 'music',      desc: 'Крупный блок музыки, программы и состояние системы' },
    night:   { title: 'Ночь',            icon: 'orb',        desc: 'Спокойный вечер: ПК, состояние аватара и напоминания' },
    stream:  { title: 'Стрим',           icon: 'sparkles',   desc: 'Музыка, программы, загрузка системы и питомец' },
    avatar:  { title: 'Только аватар',   icon: 'orb',        desc: 'Минимализм: крупная панель состояния ассистента' },
    empty:   { title: 'Пустой стол',     icon: 'plus',       desc: 'Чистый стол — добавьте только нужные вам виджеты' },
  };

  const ALL_CURRENCY_CODES = ['USD', 'EUR', 'CNY', 'GBP', 'JPY', 'KZT', 'BYN'];
  const WIDTH_STEPS = [3, 4, 6, 8, 12];
  const WIDTH_LABELS = { 3: '¼', 4: '⅓', 6: '½', 8: '⅔', 12: '100%' };
  const HEIGHT_STEPS = [2, 3, 5];
  const HEIGHT_LABELS = { 2: 'S', 3: 'M', 5: 'L' };

  function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    let v = bytes;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
    return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
  }

  function fmtTimeShort(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtUptime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
  }

  function spanClass(w) {
    const n = Number(w) || 4;
    if (n >= 10) return 'ae-w-span-12';
    if (n >= 7) return 'ae-w-span-8';
    if (n >= 5) return 'ae-w-span-6';
    if (n <= 3) return 'ae-w-span-3';
    return 'ae-w-span-4';
  }

  function heightClass(h) {
    const n = Number(h) || 3;
    if (n >= 4) return 'ae-w-h-lg';
    if (n <= 2) return 'ae-w-h-sm';
    return 'ae-w-h-md';
  }

  function heightKey(h) {
    const n = Number(h) || 3;
    if (n >= 4) return 5;
    if (n <= 2) return 2;
    return 3;
  }

  function nextWidth(w) {
    const n = Number(w) || 4;
    const idx = WIDTH_STEPS.findIndex((x) => x >= n);
    return WIDTH_STEPS[(idx + 1) % WIDTH_STEPS.length];
  }

  function nextHeight(h) {
    const k = heightKey(h);
    const idx = HEIGHT_STEPS.indexOf(k);
    return HEIGHT_STEPS[(idx + 1) % HEIGHT_STEPS.length];
  }

  // Авторский векторный питомец (без эмодзи, чистый SVG)
  function makePetSvg(mood) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 88 64');
    svg.setAttribute('class', `ae-w-pet-svg is-${mood}`);
    svg.setAttribute('aria-hidden', 'true');
    const mk = (tag, attrs) => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    svg.append(
      mk('ellipse', { cx: '44', cy: '54', rx: '22', ry: '4.5', fill: 'currentColor', opacity: '0.14' }),
      mk('path', { d: 'M26 30 L31 14 L40 22 L48 22 L57 14 L62 30 C64 42 56 50 44 50 C32 50 24 42 26 30 Z', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linejoin': 'round' }),
    );
    if (mood === 'sleepy') {
      svg.append(
        mk('path', { d: 'M34 34 Q37 37 40 34', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }),
        mk('path', { d: 'M48 34 Q51 37 54 34', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }),
      );
    } else if (mood === 'curious') {
      svg.append(
        mk('circle', { cx: '37', cy: '33', r: '3.2', fill: 'currentColor' }),
        mk('circle', { cx: '51', cy: '33', r: '3.2', fill: 'currentColor' }),
        mk('circle', { cx: '38', cy: '32', r: '1', fill: 'var(--surface)' }),
        mk('circle', { cx: '52', cy: '32', r: '1', fill: 'var(--surface)' }),
      );
    } else {
      svg.append(
        mk('circle', { cx: '37', cy: '34', r: '2.4', fill: 'currentColor' }),
        mk('circle', { cx: '51', cy: '34', r: '2.4', fill: 'currentColor' }),
      );
    }
    svg.append(
      mk('path', { d: 'M41 39 Q44 42 47 39', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
    );
    return svg;
  }

  // Единое живое состояние таймера фокуса (переживает перерисовку сетки)
  const focusRuntime = {
    mode: 'work', // 'work' | 'break'
    running: false,
    remainingSec: 25 * 60,
    workMin: 25,
    breakMin: 5,
    sessionsToday: (() => {
      try {
        const raw = JSON.parse(localStorage.getItem(FOCUS_STATS_KEY) || '{}');
        const today = new Date().toISOString().slice(0, 10);
        return raw.date === today ? Number(raw.count) || 0 : 0;
      } catch { return 0; }
    })(),
    listeners: new Set(),
    timer: null,
  };

  function saveFocusCount() {
    try {
      localStorage.setItem(FOCUS_STATS_KEY, JSON.stringify({
        date: new Date().toISOString().slice(0, 10),
        count: focusRuntime.sessionsToday,
      }));
    } catch { /* ignore */ }
  }

  function emitFocus() {
    for (const fn of focusRuntime.listeners) {
      try { fn(); } catch { /* ignore */ }
    }
  }

  function ensureFocusTicker() {
    if (focusRuntime.timer) return;
    focusRuntime.timer = setInterval(() => {
      if (!focusRuntime.running) return;
      focusRuntime.remainingSec = Math.max(0, focusRuntime.remainingSec - 1);
      if (focusRuntime.remainingSec === 0) {
        focusRuntime.running = false;
        if (focusRuntime.mode === 'work') {
          focusRuntime.sessionsToday += 1;
          saveFocusCount();
          focusRuntime.mode = 'break';
          focusRuntime.remainingSec = focusRuntime.breakMin * 60;
        } else {
          focusRuntime.mode = 'work';
          focusRuntime.remainingSec = focusRuntime.workMin * 60;
        }
      }
      emitFocus();
    }, 1000);
  }

  function openModalShell(titleText, subtitleText) {
    const prev = document.getElementById('aeHomeModalBackdrop');
    if (prev) prev.remove();
    const lastFocus = document.activeElement;

    const backdrop = document.createElement('div');
    backdrop.id = 'aeHomeModalBackdrop';
    backdrop.className = 'lx-modal-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const modal = document.createElement('div');
    modal.className = 'lx-modal ae-home-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', titleText);

    const head = document.createElement('div');
    head.className = 'lx-modal-head';
    const tw = document.createElement('div');
    const h = document.createElement('h3');
    h.className = 'lx-modal-title';
    h.textContent = titleText;
    tw.append(h);
    if (subtitleText) {
      const sub = document.createElement('p');
      sub.className = 'ae-item-meta ae-home-modal-sub';
      sub.textContent = subtitleText;
      tw.append(sub);
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lx-icon-btn';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.append(window.NoxAetherIcons.icon('x'));
    head.append(tw, closeBtn);

    const body = document.createElement('div');
    body.className = 'lx-modal-body';

    modal.append(head, body);
    backdrop.append(modal);
    document.body.append(backdrop);

    function close() {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    }
    document.addEventListener('keydown', onKey, true);
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

    return { backdrop, modal, body, close };
  }

  function openAddWidgetModal({ existingTypes, onPick }) {
    const { icon } = window.NoxAetherIcons;
    const { body, close } = openModalShell('Добавить виджет', 'Все виджеты работают с реальными данными вашего компьютера и Nox.');

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'lx-input';
    search.placeholder = 'Найти виджет…';
    search.setAttribute('aria-label', 'Поиск виджета');
    body.append(search);

    const listHost = document.createElement('div');
    listHost.className = 'ae-w-catalog';
    body.append(listHost);

    const existingSet = new Set(existingTypes || []);

    function renderCatalog(q) {
      const needle = (q || '').trim().toLowerCase();
      listHost.replaceChildren();
      for (const cat of WIDGET_CATS) {
        const entries = Object.entries(WIDGET_META).filter(([id, m]) => {
          if (m.cat !== cat.id) return false;
          if (!needle) return true;
          return `${m.title} ${m.desc} ${id}`.toLowerCase().includes(needle);
        });
        if (!entries.length) continue;
        const sec = document.createElement('div');
        sec.className = 'ae-w-cat-sec';
        const cap = document.createElement('h4');
        cap.className = 'ae-group-label';
        cap.textContent = cat.title;
        const grid = document.createElement('div');
        grid.className = 'ae-w-cat-grid';
        for (const [id, m] of entries) {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'ae-w-cat-card';
          card.dataset.widgetType = id;
          const top = document.createElement('div');
          top.className = 'ae-w-cat-card-top';
          const ico = document.createElement('span');
          ico.className = 'ae-w-cat-ico';
          ico.append(icon(m.icon));
          const title = document.createElement('strong');
          title.textContent = m.title;
          top.append(ico, title);
          if (existingSet.has(id)) {
            const tag = document.createElement('span');
            tag.className = 'ae-w-cat-badge';
            tag.textContent = 'На столе';
            top.append(tag);
          }
          const desc = document.createElement('span');
          desc.className = 'ae-w-cat-desc';
          desc.textContent = m.desc;
          card.append(top, desc);
          card.addEventListener('click', () => {
            close();
            if (typeof onPick === 'function') onPick(id);
          });
          grid.append(card);
        }
        sec.append(cap, grid);
        listHost.append(sec);
      }
      if (!listHost.childElementCount) {
        const empty = document.createElement('p');
        empty.className = 'ae-muted';
        empty.textContent = 'Подходящих виджетов не найдено.';
        listHost.append(empty);
      }
    }

    search.addEventListener('input', () => renderCatalog(search.value));
    renderCatalog('');
    search.focus();
  }

  function openNewDeskModal({ templates, onCreate }) {
    const { icon } = window.NoxAetherIcons;
    const { body, close } = openModalShell('Новый стол', 'Выберите готовый набор виджетов или начните с чистого стола.');

    const nameRow = document.createElement('label');
    nameRow.className = 'ae-field';
    const nameLbl = document.createElement('span');
    nameLbl.textContent = 'Название стола';
    const nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'lx-input';
    nameInp.maxLength = 40;
    nameInp.placeholder = 'Например: Работа, Утро, Игры…';
    nameRow.append(nameLbl, nameInp);
    body.append(nameRow);

    const grid = document.createElement('div');
    grid.className = 'ae-desk-tpl-grid';
    const list = Array.isArray(templates) && templates.length
      ? templates
      : Object.entries(TEMPLATE_META).map(([id, m]) => ({ id, title: m.title || id }));
    let picked = list[0]?.id || 'home';

    const cards = [];
    for (const tpl of list) {
      const meta = TEMPLATE_META[tpl.id] || { icon: 'layers', desc: '' };
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = tpl.id === picked ? 'ae-desk-tpl-card is-active' : 'ae-desk-tpl-card';
      btn.dataset.tpl = tpl.id;
      const top = document.createElement('div');
      top.className = 'ae-w-cat-card-top';
      const ico = document.createElement('span');
      ico.className = 'ae-w-cat-ico';
      ico.append(icon(meta.icon));
      const t = document.createElement('strong');
      t.textContent = tpl.title;
      top.append(ico, t);
      const d = document.createElement('span');
      d.className = 'ae-w-cat-desc';
      d.textContent = meta.desc;
      btn.append(top, d);
      btn.addEventListener('click', () => {
        picked = tpl.id;
        if (!nameInp.value.trim()) nameInp.placeholder = tpl.title;
        for (const c of cards) c.classList.toggle('is-active', c.dataset.tpl === picked);
      });
      cards.push(btn);
      grid.append(btn);
    }
    body.append(grid);

    const foot = document.createElement('div');
    foot.className = 'ae-cp-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ae-btn ae-btn-ghost ae-btn-sm';
    cancel.textContent = 'Отмена';
    cancel.addEventListener('click', close);
    const submit = document.createElement('button');
    submit.type = 'button';
    submit.className = 'ae-btn ae-btn-primary ae-btn-sm';
    submit.textContent = 'Создать стол';
    submit.addEventListener('click', () => {
      const tplObj = list.find((x) => x.id === picked);
      const finalName = nameInp.value.trim() || tplObj?.title || 'Новый стол';
      close();
      if (typeof onCreate === 'function') onCreate({ name: finalName, template: picked });
    });
    foot.append(cancel, submit);
    body.append(foot);
    nameInp.focus();
  }

  function makeEmptyBox(text, actionLabel, onAction) {
    const box = document.createElement('div');
    box.className = 'ae-w-empty';
    const p = document.createElement('p');
    p.textContent = text;
    box.append(p);
    if (actionLabel && typeof onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ae-btn ae-btn-secondary ae-btn-xs';
      btn.textContent = actionLabel;
      btn.addEventListener('click', onAction);
      box.append(btn);
    }
    return box;
  }

  function renderWidgetBody(widget, datum, ctx) {
    const { icon } = window.NoxAetherIcons;
    const type = widget.type;
    const state = datum?.state || 'empty';
    const val = datum?.value || null;
    const body = document.createElement('div');
    body.className = 'ae-w-body';

    if (state === 'error' && type !== 'weather' && type !== 'calendar' && type !== 'meetings') {
      body.append(makeEmptyBox('Не удалось получить данные источника.', 'Обновить', ctx.onRefresh));
      return body;
    }

    if (type === 'clock') {
      const timeEl = document.createElement('div');
      timeEl.className = 'ae-w-clock-time';
      const dateEl = document.createElement('div');
      dateEl.className = 'ae-w-clock-date';
      const sessEl = document.createElement('div');
      sessEl.className = 'ae-w-clock-meta';
      const tick = () => {
        const now = new Date();
        timeEl.textContent = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        dateEl.textContent = now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
        const sec = Math.max(0, Math.floor((Date.now() - ctx.sessionStart) / 1000));
        const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
        const mm = String(Math.floor(sec / 60) % 60).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        sessEl.textContent = `Сессия: ${hh}:${mm}:${ss}`;
      };
      tick();
      ctx.registerTicker(tick);
      body.append(timeEl, dateEl, sessEl);
      if (val?.nextReminder) {
        const rem = document.createElement('div');
        rem.className = 'ae-w-clock-rem';
        rem.textContent = `Ближайшее: ${val.nextReminder.text} (${fmtTimeShort(val.nextReminder.dueAt)})`;
        body.append(rem);
      }
      return body;
    }

    if (type === 'focus') {
      const wMin = Number(val?.workMin) || Number(widget.config?.workMin) || 25;
      const bMin = Number(val?.breakMin) || Number(widget.config?.breakMin) || 5;
      if (!focusRuntime.running && (focusRuntime.workMin !== wMin || focusRuntime.breakMin !== bMin)) {
        focusRuntime.workMin = wMin;
        focusRuntime.breakMin = bMin;
        focusRuntime.remainingSec = (focusRuntime.mode === 'work' ? wMin : bMin) * 60;
      }
      ensureFocusTicker();

      const tabs = document.createElement('div');
      tabs.className = 'ae-w-focus-tabs';
      const mkTab = (modeId, label) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ae-w-mini-pill';
        b.textContent = label;
        b.addEventListener('click', () => {
          focusRuntime.running = false;
          focusRuntime.mode = modeId;
          focusRuntime.remainingSec = (modeId === 'work' ? focusRuntime.workMin : focusRuntime.breakMin) * 60;
          emitFocus();
        });
        return b;
      };
      const workTab = mkTab('work', `Фокус · ${wMin}м`);
      const breakTab = mkTab('break', `Перерыв · ${bMin}м`);
      tabs.append(workTab, breakTab);

      const clockEl = document.createElement('div');
      clockEl.className = 'ae-w-focus-clock';
      const actions = document.createElement('div');
      actions.className = 'ae-w-focus-actions';
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'ae-btn ae-btn-primary ae-btn-xs';
      toggleBtn.addEventListener('click', () => {
        focusRuntime.running = !focusRuntime.running;
        emitFocus();
      });
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
      resetBtn.textContent = 'Сброс';
      resetBtn.addEventListener('click', () => {
        focusRuntime.running = false;
        focusRuntime.remainingSec = (focusRuntime.mode === 'work' ? focusRuntime.workMin : focusRuntime.breakMin) * 60;
        emitFocus();
      });
      const stat = document.createElement('span');
      stat.className = 'ae-w-focus-stat';
      actions.append(toggleBtn, resetBtn, stat);

      const syncFocusUi = () => {
        const mm = String(Math.floor(focusRuntime.remainingSec / 60)).padStart(2, '0');
        const ss = String(focusRuntime.remainingSec % 60).padStart(2, '0');
        clockEl.textContent = `${mm}:${ss}`;
        workTab.classList.toggle('is-active', focusRuntime.mode === 'work');
        breakTab.classList.toggle('is-active', focusRuntime.mode === 'break');
        toggleBtn.textContent = focusRuntime.running ? 'Пауза' : 'Старт';
        stat.textContent = `Сегодня: ${focusRuntime.sessionsToday}`;
      };
      syncFocusUi();
      focusRuntime.listeners.add(syncFocusUi);
      ctx.onCleanup(() => focusRuntime.listeners.delete(syncFocusUi));

      body.append(tabs, clockEl, actions);
      return body;
    }

    if (type === 'weather') {
      if (state === 'empty' || !val || val.temp === undefined || val.temp === null) {
        const form = document.createElement('form');
        form.className = 'ae-w-city-form';
        const hint = document.createElement('p');
        hint.className = 'ae-w-hint';
        hint.textContent = state === 'error'
          ? `Погода для ${val?.city || 'города'} временно недоступна.`
          : 'Укажите город, чтобы видеть погоду:';
        const row = document.createElement('div');
        row.className = 'ae-w-inline-row';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'ae-input';
        inp.placeholder = 'Например, Москва';
        inp.value = val?.city || '';
        inp.maxLength = 60;
        const btn = document.createElement('button');
        btn.type = 'submit';
        btn.className = 'ae-btn ae-btn-primary ae-btn-xs';
        btn.textContent = 'ОК';
        row.append(inp, btn);
        form.append(hint, row);
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const city = inp.value.trim();
          if (!city) return;
          await ctx.onSetCity(city);
        });
        body.append(form);
        return body;
      }
      const main = document.createElement('div');
      main.className = 'ae-w-weather-main';
      const temp = document.createElement('span');
      temp.className = 'ae-w-big-num';
      const sign = val.temp > 0 ? '+' : '';
      temp.textContent = `${sign}${Math.round(val.temp)}°`;
      const meta = document.createElement('div');
      meta.className = 'ae-w-weather-meta';
      const city = document.createElement('strong');
      city.textContent = val.city;
      const feels = document.createElement('span');
      feels.className = 'ae-w-sub';
      const parts = [];
      if (Number.isFinite(val.apparent)) parts.push(`ощущается ${val.apparent > 0 ? '+' : ''}${Math.round(val.apparent)}°`);
      if (Number.isFinite(val.precipitation) && val.precipitation > 0) parts.push(`осадки ${val.precipitation} мм`);
      feels.textContent = parts.join(' · ') || 'Без осадков';
      meta.append(city, feels);
      main.append(temp, meta);
      body.append(main);
      return body;
    }

    if (type === 'currency') {
      const rates = Array.isArray(val?.rates) ? val.rates : [];
      if (!rates.length) {
        body.append(makeEmptyBox('Курсы ЦБ появятся после обновления.', 'Обновить', ctx.onRefresh));
        return body;
      }
      const list = document.createElement('div');
      list.className = 'ae-w-curr-list';
      for (const r of rates.slice(0, 5)) {
        const row = document.createElement('div');
        row.className = 'ae-w-curr-row';
        const code = document.createElement('span');
        code.className = 'ae-w-curr-code';
        code.textContent = r.code;
        const price = document.createElement('span');
        price.className = 'ae-w-curr-val';
        price.textContent = `${r.value.toFixed(2)} ₽`;
        row.append(code, price);
        if (Number.isFinite(r.previous)) {
          const diff = r.value - r.previous;
          const badge = document.createElement('span');
          badge.className = `ae-w-delta ${diff > 0.005 ? 'is-up' : diff < -0.005 ? 'is-down' : ''}`;
          badge.textContent = `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`;
          row.append(badge);
        }
        list.append(row);
      }
      body.append(list);
      return body;
    }

    if (type === 'system') {
      if (!val) {
        body.append(makeEmptyBox('Нет данных о нагрузке компьютера.'));
        return body;
      }
      const mkMeter = (label, pct, detail) => {
        const row = document.createElement('div');
        row.className = 'ae-w-meter';
        const top = document.createElement('div');
        top.className = 'ae-w-meter-top';
        const l = document.createElement('span');
        l.textContent = label;
        const v = document.createElement('strong');
        v.className = 'ae-w-num';
        v.textContent = `${pct}%`;
        top.append(l, v);
        const bar = document.createElement('div');
        bar.className = 'ae-w-bar';
        const fill = document.createElement('div');
        fill.className = pct >= 85 ? 'ae-w-bar-fill is-high' : 'ae-w-bar-fill';
        fill.style.width = `${Math.max(2, Math.min(100, pct))}%`;
        bar.append(fill);
        row.append(top, bar);
        if (detail) {
          const d = document.createElement('span');
          d.className = 'ae-w-sub';
          d.textContent = detail;
          row.append(d);
        }
        return row;
      };
      body.append(
        mkMeter('Процессор (ЦП)', val.cpuPercent, val.uptime ? `Аптайм: ${fmtUptime(val.uptime)}` : ''),
        mkMeter('Память (ОЗУ)', val.memPercent, `${fmtBytes(val.memUsed)} / ${fmtBytes(val.memTotal)}`),
      );
      return body;
    }

    if (type === 'disk') {
      if (!val || !Number.isFinite(val.totalBytes)) {
        body.append(makeEmptyBox('Данные о диске недоступны.'));
        return body;
      }
      const drives = Array.isArray(val.drives) && val.drives.length
        ? val.drives
        : [{ drive: val.drive || 'C:', totalBytes: val.totalBytes, freeBytes: val.freeBytes }];
      for (const drv of drives.slice(0, 3)) {
        const used = Math.max(0, drv.totalBytes - drv.freeBytes);
        const pct = drv.totalBytes > 0 ? Math.round((used / drv.totalBytes) * 100) : 0;
        const row = document.createElement('div');
        row.className = 'ae-w-meter';
        const top = document.createElement('div');
        top.className = 'ae-w-meter-top';
        const l = document.createElement('span');
        l.textContent = `Диск ${drv.drive}`;
        const v = document.createElement('strong');
        v.className = 'ae-w-num';
        v.textContent = `свободно ${fmtBytes(drv.freeBytes)}`;
        top.append(l, v);
        const bar = document.createElement('div');
        bar.className = 'ae-w-bar';
        const fill = document.createElement('div');
        fill.className = pct >= 90 ? 'ae-w-bar-fill is-high' : 'ae-w-bar-fill';
        fill.style.width = `${Math.max(2, Math.min(100, pct))}%`;
        bar.append(fill);
        row.append(top, bar);
        body.append(row);
      }
      return body;
    }

    if (type === 'controls') {
      const s = ctx.settings || val || {};
      const list = document.createElement('div');
      list.className = 'ae-w-ctrl-list';
      const mkSwitch = (id, label, checked, settingKey) => {
        const row = document.createElement('label');
        row.className = 'lx-ctrl-row';
        row.htmlFor = id;
        const sp = document.createElement('span');
        sp.className = 'lx-ctrl-label';
        sp.textContent = label;
        const wrap = document.createElement('span');
        wrap.className = 'lx-toggle-wrap';
        const inp = document.createElement('input');
        inp.type = 'checkbox';
        inp.id = id;
        inp.className = 'lx-toggle-input';
        inp.checked = Boolean(checked);
        inp.setAttribute('role', 'switch');
        inp.setAttribute('aria-checked', String(Boolean(checked)));
        inp.dataset.setting = settingKey;
        const track = document.createElement('span');
        track.className = 'lx-toggle-track';
        inp.addEventListener('change', () => {
          inp.setAttribute('aria-checked', String(inp.checked));
          ctx.onSetting(settingKey, inp.checked);
        });
        wrap.append(inp, track);
        row.append(sp, wrap);
        return row;
      };
      list.append(
        mkSwitch(`wCtrlPrefix_${widget.id}`, 'Режим префикса', s.prefixMode, 'prefixMode'),
        mkSwitch(`wCtrlQuiet_${widget.id}`, 'Тихий режим', s.quiet, 'quiet'),
        mkSwitch(`wCtrlMotion_${widget.id}`, 'Анимация аватара', s.motion !== false, 'motion'),
        mkSwitch(`wCtrlTop_${widget.id}`, 'Окно поверх', s.alwaysOnTop, 'alwaysOnTop'),
      );
      const volRow = document.createElement('div');
      volRow.className = 'lx-ctrl-row lx-ctrl-slider-row';
      const volLbl = document.createElement('span');
      volLbl.className = 'lx-ctrl-label';
      volLbl.textContent = 'Громкость';
      const volBox = document.createElement('div');
      volBox.className = 'lx-slider-box';
      const pct0 = typeof s.voiceVolume === 'number' ? Math.round((s.voiceVolume <= 1 ? s.voiceVolume * 100 : s.voiceVolume)) : 80;
      const rng = document.createElement('input');
      rng.type = 'range';
      rng.min = '0';
      rng.max = '100';
      rng.value = String(pct0);
      rng.className = 'lx-slider';
      rng.style.setProperty('--pct', `${pct0}%`);
      const out = document.createElement('span');
      out.className = 'lx-slider-val';
      out.textContent = `${pct0}%`;
      rng.addEventListener('input', () => {
        const n = Number(rng.value) || 0;
        rng.style.setProperty('--pct', `${n}%`);
        out.textContent = `${n}%`;
      });
      rng.addEventListener('change', () => {
        ctx.onSetting('voiceVolume', (Number(rng.value) || 0) / 100);
      });
      volBox.append(rng, out);
      volRow.append(volLbl, volBox);
      list.append(volRow);
      body.append(list);
      return body;
    }

    if (type === 'scratchpad') {
      const ta = document.createElement('textarea');
      ta.className = 'ae-w-scratch';
      ta.placeholder = 'Запишите мысль, идею или черновик…';
      ta.setAttribute('aria-label', 'Быстрая заметка');
      try { ta.value = localStorage.getItem(SCRATCHPAD_KEY) || ''; } catch { /* ignore */ }
      ta.addEventListener('input', () => {
        try { localStorage.setItem(SCRATCHPAD_KEY, ta.value); } catch { /* ignore */ }
      });
      const foot = document.createElement('div');
      foot.className = 'ae-w-scratch-foot';
      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'ae-btn ae-btn-secondary ae-btn-xs';
      sendBtn.textContent = 'В чат Nox';
      sendBtn.addEventListener('click', () => {
        const txt = ta.value.trim();
        if (!txt) return;
        ctx.onSendToChat(txt);
      });
      const clrBtn = document.createElement('button');
      clrBtn.type = 'button';
      clrBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
      clrBtn.textContent = 'Очистить';
      clrBtn.addEventListener('click', () => {
        ta.value = '';
        try { localStorage.removeItem(SCRATCHPAD_KEY); } catch { /* ignore */ }
      });
      foot.append(sendBtn, clrBtn);
      body.append(ta, foot);
      return body;
    }

    if (type === 'commands') {
      const items = Array.isArray(val?.items) ? val.items : [];
      if (!items.length) {
        body.append(makeEmptyBox('Готовых команд пока нет.', 'Открыть команды', () => ctx.onNavigate('commands')));
        return body;
      }
      const grid = document.createElement('div');
      grid.className = 'ae-w-chips';
      for (const cmd of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ae-w-cmd-chip';
        btn.append(icon('play'), cmd.name);
        btn.addEventListener('click', () => ctx.onRunCommand(cmd.id, cmd.name));
        grid.append(btn);
      }
      body.append(grid);
      return body;
    }

    if (type === 'history') {
      const items = Array.isArray(val?.items) ? val.items : [];
      if (!items.length) {
        body.append(makeEmptyBox('История команд пока пуста.'));
        return body;
      }
      const list = document.createElement('div');
      list.className = 'ae-w-list';
      for (const it of items) {
        const row = document.createElement('div');
        row.className = 'ae-w-row';
        const txt = document.createElement('span');
        txt.className = 'ae-w-row-main';
        txt.textContent = it.summary;
        row.append(txt);
        const t = fmtTimeShort(it.at);
        if (t) {
          const tm = document.createElement('span');
          tm.className = 'ae-w-row-meta';
          tm.textContent = t;
          row.append(tm);
        }
        list.append(row);
      }
      body.append(list);
      return body;
    }

    if (type === 'tasks') {
      const items = Array.isArray(val?.items) ? val.items : [];
      if (!items.length) {
        body.append(makeEmptyBox('Активных задач нет.'));
        return body;
      }
      const list = document.createElement('div');
      list.className = 'ae-w-list';
      for (const t of items) {
        const row = document.createElement('div');
        row.className = 'ae-w-row';
        const main = document.createElement('span');
        main.className = 'ae-w-row-main';
        main.textContent = t.title;
        const st = document.createElement('span');
        st.className = 'ae-w-tag';
        st.textContent = t.status === 'running' ? 'В работе' : t.status === 'waiting_approval' ? 'Ждёт вас' : 'В очереди';
        row.append(main, st);
        list.append(row);
      }
      body.append(list);
      return body;
    }

    if (type === 'today') {
      const rems = Array.isArray(val?.reminders) ? val.reminders : [];
      const miss = Array.isArray(val?.missions) ? val.missions : [];
      const evs = Array.isArray(val?.events) ? val.events : [];
      if (!rems.length && !miss.length && !evs.length) {
        body.append(makeEmptyBox('На сегодня дел и встреч не запланировано.'));
        return body;
      }
      const list = document.createElement('div');
      list.className = 'ae-w-list';
      for (const ev of evs.slice(0, 4)) {
        const row = document.createElement('div');
        row.className = 'ae-w-row';
        const m = document.createElement('span');
        m.className = 'ae-w-row-main';
        m.textContent = ev.title || ev.summary || 'Событие';
        const tm = document.createElement('span');
        tm.className = 'ae-w-row-meta';
        tm.textContent = ev.startLocal || fmtTimeShort(ev.start) || 'Весь день';
        row.append(m, tm);
        list.append(row);
      }
      for (const r of rems.slice(0, 4)) {
        const row = document.createElement('div');
        row.className = 'ae-w-row';
        const m = document.createElement('span');
        m.className = 'ae-w-row-main';
        m.textContent = r.text;
        const tm = document.createElement('span');
        tm.className = r.overdue ? 'ae-w-row-meta is-warn' : 'ae-w-row-meta';
        tm.textContent = fmtTimeShort(r.dueAt);
        row.append(m, tm);
        list.append(row);
      }
      for (const ms of miss.slice(0, 3)) {
        const row = document.createElement('div');
        row.className = 'ae-w-row';
        const m = document.createElement('span');
        m.className = 'ae-w-row-main';
        m.textContent = ms.goal;
        const tm = document.createElement('span');
        tm.className = 'ae-w-row-meta';
        tm.textContent = fmtTimeShort(ms.nextRunAt);
        row.append(m, tm);
        list.append(row);
      }
      body.append(list);
      return body;
    }

    if (type === 'music') {
      const last = val?.last || null;
      if (!last) {
        body.append(makeEmptyBox('История музыки пока пуста.', 'Открыть музыку', () => ctx.onOpenMusic(null)));
        return body;
      }
      const card = document.createElement('div');
      card.className = 'ae-w-music';
      const title = document.createElement('strong');
      title.className = 'ae-w-music-title';
      title.textContent = last.query;
      const sub = document.createElement('span');
      sub.className = 'ae-w-sub';
      sub.textContent = [last.service, fmtTimeShort(last.at)].filter(Boolean).join(' · ') || 'Последний запуск';
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'ae-btn ae-btn-secondary ae-btn-xs ae-mt-xs';
      play.append(icon('play'), 'Открыть плеер');
      play.addEventListener('click', () => ctx.onOpenMusic(last));
      card.append(title, sub, play);
      body.append(card);
      return body;
    }

    if (type === 'news') {
      const items = Array.isArray(val?.items) ? val.items : [];
      if (!items.length) {
        body.append(makeEmptyBox('Новостей пока нет.', 'Обновить', ctx.onRefresh));
        return body;
      }
      const list = document.createElement('div');
      list.className = 'ae-w-list';
      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ae-w-link-row';
        const t = document.createElement('span');
        t.className = 'ae-w-row-main';
        t.textContent = item.title;
        btn.append(t);
        if (item.source) {
          const src = document.createElement('span');
          src.className = 'ae-w-row-meta';
          src.textContent = item.source;
          btn.append(src);
        }
        btn.addEventListener('click', () => ctx.onOpenLink(item.link));
        list.append(btn);
      }
      body.append(list);
      return body;
    }

    if (type === 'clipboard') {
      const items = Array.isArray(val?.items) ? val.items : [];
      const snips = Array.isArray(val?.snippets) ? val.snippets : [];
      if (!items.length && !snips.length) {
        body.append(makeEmptyBox(
          val?.enabled ? 'Буфер обмена пока пуст.' : 'История буфера выключена.',
          'Открыть расширения',
          () => ctx.onOpenExtensions(),
        ));
        return body;
      }
      const list = document.createElement('div');
      list.className = 'ae-w-list';
      for (const it of items.slice(0, 3)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ae-w-link-row';
        const txt = document.createElement('span');
        txt.className = 'ae-w-row-main';
        txt.textContent = it.text;
        btn.append(txt);
        btn.title = 'Отправить в чат Nox';
        btn.addEventListener('click', () => ctx.onSendToChat(it.text));
        list.append(btn);
      }
      if (snips.length) {
        const chips = document.createElement('div');
        chips.className = 'ae-w-chips ae-mt-xs';
        for (const sn of snips.slice(0, 4)) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ae-w-mini-pill';
          b.textContent = sn.trigger;
          b.title = sn.text;
          b.addEventListener('click', () => ctx.onSendToChat(sn.text));
          chips.append(b);
        }
        list.append(chips);
      }
      body.append(list);
      return body;
    }

    if (type === 'calendar' || type === 'meetings') {
      if (state === 'not_connected') {
        body.append(makeEmptyBox('Календарь не подключён.', 'Подключить в Настройках', () => ctx.onOpenSettings('memory')));
        return body;
      }
      const items = Array.isArray(val?.items) ? val.items : [];
      if (!items.length) {
        body.append(makeEmptyBox('Ближайших встреч нет.'));
        return body;
      }
      const list = document.createElement('div');
      list.className = 'ae-w-list';
      for (const ev of items.slice(0, 6)) {
        const row = document.createElement('div');
        row.className = 'ae-w-row';
        const m = document.createElement('span');
        m.className = 'ae-w-row-main';
        m.textContent = ev.title || ev.summary || 'Встреча';
        const tm = document.createElement('span');
        tm.className = ev.ongoing ? 'ae-w-tag is-live' : 'ae-w-row-meta';
        tm.textContent = ev.ongoing ? 'Сейчас' : (ev.startLocal || fmtTimeShort(ev.start) || '');
        row.append(m, tm);
        list.append(row);
      }
      body.append(list);
      return body;
    }

    if (type === 'pet') {
      const moods = ['idle', 'curious', 'sleepy'];
      let idx = moods.indexOf(val?.mood || 'idle');
      if (idx < 0) idx = 0;
      const box = document.createElement('button');
      box.type = 'button';
      box.className = 'ae-w-pet-box';
      box.title = 'Нажмите, чтобы сменить настроение';
      const cap = document.createElement('span');
      cap.className = 'ae-w-sub';
      const labels = { idle: 'Спокоен', curious: 'Прислушивается', sleepy: 'Дремлет' };
      const draw = () => {
        const m = moods[idx];
        box.replaceChildren(makePetSvg(m), cap);
        cap.textContent = labels[m];
      };
      box.addEventListener('click', () => { idx = (idx + 1) % moods.length; draw(); });
      draw();
      body.append(box);
      return body;
    }

    if (type === 'orb') {
      const box = document.createElement('div');
      box.className = 'ae-w-orb-card';
      const badge = document.createElement('span');
      badge.className = 'ae-w-tag';
      badge.textContent = val?.label || 'Готов';
      const hint = document.createElement('p');
      hint.className = 'ae-w-sub';
      hint.textContent = 'Нажмите «Открыть чат», чтобы продолжить диалог или включить голос.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ae-btn ae-btn-secondary ae-btn-xs';
      btn.textContent = 'Открыть чат';
      btn.addEventListener('click', ctx.onOpenChat);
      box.append(badge, hint, btn);
      body.append(box);
      return body;
    }

    // Универсальные списочные виджеты: apps, goals, missions, reminders, notes, downloads, mcp
    if (type === 'downloads') {
      if (!val || (!val.fileCount && !(val.items || []).length)) {
        body.append(makeEmptyBox('Папка загрузок чиста.', 'Открыть уборку', () => ctx.onOpenExtensions()));
        return body;
      }
      const stat = document.createElement('div');
      stat.className = 'ae-w-sub';
      stat.textContent = `Файлов: ${val.fileCount ?? val.items.length} · ${fmtBytes(val.totalBytes)}`;
      body.append(stat);
      const list = document.createElement('div');
      list.className = 'ae-w-list';
      for (const f of (val.items || []).slice(0, 4)) {
        const row = document.createElement('div');
        row.className = 'ae-w-row';
        const n = document.createElement('span');
        n.className = 'ae-w-row-main';
        n.textContent = f.name;
        const s = document.createElement('span');
        s.className = 'ae-w-row-meta';
        s.textContent = fmtBytes(f.size);
        row.append(n, s);
        list.append(row);
      }
      body.append(list);
      return body;
    }

    const items = Array.isArray(val?.items) ? val.items : [];
    if (!items.length) {
      const empties = {
        apps: 'Статистика программ появится по мере работы.',
        goals: 'Активных целей пока нет.',
        missions: 'Фоновых миссий пока нет.',
        reminders: 'Активных напоминаний нет.',
        notes: 'Записей памяти пока нет.',
        mcp: 'Подключённых MCP-сервисов нет.',
      };
      body.append(makeEmptyBox(empties[type] || 'Пока нет данных.'));
      return body;
    }

    const list = document.createElement('div');
    list.className = 'ae-w-list';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'ae-w-row';
      const main = document.createElement('span');
      main.className = 'ae-w-row-main';
      const meta = document.createElement('span');
      meta.className = 'ae-w-row-meta';
      if (type === 'apps') {
        main.textContent = item.name;
        meta.textContent = `${item.launches} зап.`;
      } else if (type === 'goals') {
        main.textContent = item.title;
        meta.textContent = `${item.stepsDone}/${item.stepsTotal}`;
      } else if (type === 'missions') {
        main.textContent = item.goal;
        meta.textContent = item.enabled ? fmtTimeShort(item.nextRunAt) || 'Активна' : 'Выкл';
      } else if (type === 'reminders') {
        main.textContent = item.text;
        meta.textContent = fmtTimeShort(item.dueAt);
        if (item.overdue) meta.classList.add('is-warn');
      } else if (type === 'notes') {
        main.textContent = item.text;
        meta.textContent = item.kind || '';
      } else if (type === 'mcp') {
        main.textContent = item.name;
        meta.textContent = item.status === 'connected' ? `${item.toolCount} инстр.` : item.status;
      }
      row.append(main);
      if (meta.textContent) row.append(meta);
      list.append(row);
    }
    body.append(list);
    return body;
  }

  function openWidgetConfigModal(widget, ctx) {
    const meta = WIDGET_META[widget.type] || { title: widget.type };
    const { body, close } = openModalShell(`Настройка: ${meta.title}`);
    const cfg = { ...(widget.config || {}) };

    if (widget.type === 'weather') {
      const f = document.createElement('label');
      f.className = 'ae-field';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'lx-input';
      inp.value = ctx.settings?.city || '';
      inp.placeholder = 'Например, Москва';
      f.append('Город для погоды', inp);
      body.append(f);
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'ae-btn ae-btn-primary ae-btn-sm';
      save.textContent = 'Сохранить город';
      save.addEventListener('click', async () => {
        close();
        if (inp.value.trim()) await ctx.onSetCity(inp.value.trim());
      });
      body.append(save);
      inp.focus();
      return;
    }

    if (widget.type === 'currency') {
      const picked = new Set(Array.isArray(cfg.codes) && cfg.codes.length ? cfg.codes : ['USD', 'EUR', 'CNY']);
      const row = document.createElement('div');
      row.className = 'ae-chips-row';
      for (const code of ALL_CURRENCY_CODES) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = picked.has(code) ? 'ae-subtab is-active' : 'ae-subtab';
        b.textContent = code;
        b.addEventListener('click', () => {
          if (picked.has(code)) {
            if (picked.size <= 1) return;
            picked.delete(code);
          } else if (picked.size < 5) {
            picked.add(code);
          }
          b.classList.toggle('is-active', picked.has(code));
        });
        row.append(b);
      }
      body.append('Выберите до 5 валют:', row);
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'ae-btn ae-btn-primary ae-btn-sm';
      save.textContent = 'Сохранить';
      save.addEventListener('click', () => {
        close();
        ctx.onUpdateConfig(widget.id, { codes: [...picked] });
      });
      body.append(save);
      return;
    }

    if (widget.type === 'focus') {
      const workInp = document.createElement('input');
      workInp.type = 'number';
      workInp.min = '5';
      workInp.max = '90';
      workInp.className = 'lx-input';
      workInp.value = String(cfg.workMin || 25);
      const brkInp = document.createElement('input');
      brkInp.type = 'number';
      brkInp.min = '1';
      brkInp.max = '30';
      brkInp.className = 'lx-input';
      brkInp.value = String(cfg.breakMin || 5);
      const f1 = document.createElement('label');
      f1.className = 'ae-field';
      f1.append('Фокус (минут)', workInp);
      const f2 = document.createElement('label');
      f2.className = 'ae-field';
      f2.append('Перерыв (минут)', brkInp);
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'ae-btn ae-btn-primary ae-btn-sm';
      save.textContent = 'Сохранить';
      save.addEventListener('click', () => {
        close();
        ctx.onUpdateConfig(widget.id, {
          workMin: Math.max(5, Math.min(90, parseInt(workInp.value, 10) || 25)),
          breakMin: Math.max(1, Math.min(30, parseInt(brkInp.value, 10) || 5)),
        });
      });
      body.append(f1, f2, save);
      return;
    }

    if (widget.type === 'tasks') {
      const sel = document.createElement('select');
      sel.className = 'lx-select';
      for (const [k, l] of [['active', 'Активные'], ['today', 'За сегодня'], ['all', 'Все']]) {
        sel.add(new Option(l, k));
      }
      sel.value = cfg.filter || 'active';
      const lim = document.createElement('input');
      lim.type = 'number';
      lim.min = '1';
      lim.max = '20';
      lim.className = 'lx-input';
      lim.value = String(cfg.limit || 6);
      const f1 = document.createElement('label');
      f1.className = 'ae-field';
      f1.append('Фильтр задач', sel);
      const f2 = document.createElement('label');
      f2.className = 'ae-field';
      f2.append('Сколько показывать', lim);
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'ae-btn ae-btn-primary ae-btn-sm';
      save.textContent = 'Сохранить';
      save.addEventListener('click', () => {
        close();
        ctx.onUpdateConfig(widget.id, { filter: sel.value, limit: Math.max(1, Math.min(20, parseInt(lim.value, 10) || 6)) });
      });
      body.append(f1, f2, save);
      return;
    }

    const lim = document.createElement('input');
    lim.type = 'number';
    lim.min = '1';
    lim.max = '20';
    lim.className = 'lx-input';
    lim.value = String(cfg.limit || 6);
    const f = document.createElement('label');
    f.className = 'ae-field';
    f.append('Сколько строк показывать', lim);
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ae-btn ae-btn-primary ae-btn-sm';
    save.textContent = 'Сохранить';
    save.addEventListener('click', () => {
      close();
      ctx.onUpdateConfig(widget.id, { limit: Math.max(1, Math.min(20, parseInt(lim.value, 10) || 6)) });
    });
    body.append(f, save);
  }

  const CONFIGURABLE_TYPES = new Set([
    'weather', 'currency', 'focus', 'tasks', 'today', 'apps', 'commands',
    'goals', 'missions', 'reminders', 'notes', 'downloads', 'mcp', 'news', 'history', 'clipboard',
  ]);

  function renderWidgetCard(widget, datum, { editMode, ctx }) {
    const { icon } = window.NoxAetherIcons;
    const meta = WIDGET_META[widget.type] || { title: widget.type, icon: 'layers' };

    const curW = WIDTH_STEPS.includes(Number(widget.w)) ? Number(widget.w) : (Number(widget.w) >= 10 ? 12 : Number(widget.w) >= 7 ? 8 : Number(widget.w) >= 5 ? 6 : Number(widget.w) <= 3 ? 3 : 4);
    const curH = heightKey(widget.h);

    const card = document.createElement('article');
    card.className = `ae-w-card ${spanClass(curW)} ${heightClass(curH)}${editMode ? ' is-editing' : ''}`;
    card.dataset.widgetId = widget.id;
    card.dataset.widgetType = widget.type;

    if (editMode) {
      card.draggable = true;
      card.addEventListener('dragstart', (ev) => {
        card.classList.add('is-dragging');
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', widget.id);
        }
      });
      card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
      card.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        card.classList.add('is-drop-target');
      });
      card.addEventListener('dragleave', () => card.classList.remove('is-drop-target'));
      card.addEventListener('drop', (ev) => {
        ev.preventDefault();
        card.classList.remove('is-drop-target');
        const fromId = ev.dataTransfer && ev.dataTransfer.getData('text/plain');
        if (fromId && fromId !== widget.id) ctx.onSwapWidgets(fromId, widget.id);
      });
    }

    const head = document.createElement('header');
    head.className = 'ae-w-head';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'ae-w-title';
    titleWrap.append(icon(meta.icon), document.createTextNode(meta.title));
    head.append(titleWrap);

    if (datum?.state === 'stale' && !editMode) {
      const stale = document.createElement('span');
      stale.className = 'ae-w-stale';
      stale.textContent = 'кэш';
      head.append(stale);
    }

    if (editMode) {
      const tools = document.createElement('div');
      tools.className = 'ae-w-edit-tools';

      const resizeBtn = document.createElement('button');
      resizeBtn.type = 'button';
      resizeBtn.className = 'ae-w-tool';
      resizeBtn.title = 'Изменить ширину виджета (¼ / ⅓ / ½ / ⅔ / 100%)';
      resizeBtn.textContent = WIDTH_LABELS[curW] || `${curW}/12`;
      resizeBtn.addEventListener('click', () => ctx.onResizeWidget(widget.id, nextWidth(curW), curH));
      tools.append(resizeBtn);

      const heightBtn = document.createElement('button');
      heightBtn.type = 'button';
      heightBtn.className = 'ae-w-tool';
      heightBtn.title = 'Изменить высоту виджета (S / M / L)';
      heightBtn.textContent = `↕ ${HEIGHT_LABELS[curH]}`;
      heightBtn.addEventListener('click', () => ctx.onResizeWidget(widget.id, curW, nextHeight(curH)));
      tools.append(heightBtn);

      if (CONFIGURABLE_TYPES.has(widget.type)) {
        const cfgBtn = document.createElement('button');
        cfgBtn.type = 'button';
        cfgBtn.className = 'ae-w-tool';
        cfgBtn.title = 'Настроить виджет';
        cfgBtn.setAttribute('aria-label', `Настроить виджет ${meta.title}`);
        cfgBtn.append(icon('settings'));
        cfgBtn.addEventListener('click', () => openWidgetConfigModal(widget, ctx));
        tools.append(cfgBtn);
      }

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'ae-w-tool is-danger';
      rmBtn.title = 'Удалить виджет';
      rmBtn.setAttribute('aria-label', `Удалить виджет ${meta.title}`);
      rmBtn.append(icon('x'));
      rmBtn.addEventListener('click', () => ctx.onRemoveWidget(widget.id));
      tools.append(rmBtn);

      head.append(tools);
    }

    card.append(head, renderWidgetBody(widget, datum, ctx));

    // Живая ручка изменения размера в правом нижнем углу (потянуть мышью за угол)
    if (editMode) {
      const grip = document.createElement('div');
      grip.className = 'ae-w-resize-handle';
      grip.title = 'Потяните, чтобы изменить ширину и высоту виджета';
      grip.setAttribute('aria-hidden', 'true');

      const badge = document.createElement('span');
      badge.className = 'ae-w-resize-badge';
      badge.hidden = true;

      grip.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        card.draggable = false;
        card.classList.add('is-resizing');
        grip.setPointerCapture(ev.pointerId);

        const startX = ev.clientX;
        const startY = ev.clientY;
        const startRect = card.getBoundingClientRect();
        const gridEl = card.parentElement;
        const gridW = gridEl ? Math.max(360, gridEl.getBoundingClientRect().width) : 1200;
        const colPx = gridW / 12;

        let targetW = curW;
        let targetH = curH;

        const snapW = (px) => {
          const cols = px / colPx;
          let best = WIDTH_STEPS[0];
          let minD = Infinity;
          for (const step of WIDTH_STEPS) {
            const d = Math.abs(step - cols);
            if (d < minD) { minD = d; best = step; }
          }
          return best;
        };
        const snapH = (px) => (px >= 275 ? 5 : (px <= 165 ? 2 : 3));

        const updateBadge = () => {
          badge.hidden = false;
          badge.textContent = `${WIDTH_LABELS[targetW]} · ${HEIGHT_LABELS[targetH]}`;
        };
        updateBadge();

        const onMove = (mv) => {
          const nextW = snapW(startRect.width + (mv.clientX - startX));
          const nextH = snapH(startRect.height + (mv.clientY - startY));
          if (nextW !== targetW || nextH !== targetH) {
            targetW = nextW;
            targetH = nextH;
            card.className = `ae-w-card ${spanClass(targetW)} ${heightClass(targetH)} is-editing is-resizing`;
            updateBadge();
          }
        };
        const onUp = () => {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onUp);
          card.classList.remove('is-resizing');
          card.draggable = true;
          badge.hidden = true;
          if (targetW !== curW || targetH !== curH) {
            ctx.onResizeWidget(widget.id, targetW, targetH);
          }
        };
        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onUp);
      });

      card.append(badge, grip);
    }

    return card;
  }

  window.NoxAetherHomeWidgets = {
    WIDGET_META,
    TEMPLATE_META,
    renderWidgetCard,
    openAddWidgetModal,
    openNewDeskModal,
  };
})();
