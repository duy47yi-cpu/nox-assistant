/* «Главная»: просторная 3-колоночная сцена (Сессия и Погода слева · Сфера и «Перейти в чат» по центру · живой «Диалог» справа),
 * плавающий нижний док столов и сетка настраиваемых виджетов ниже. */
(() => {
  'use strict';

  const SEED_KEY = 'aether.homeSeeded.v1';
  const ORDER_KEY = 'aether.homeOrder.v1';
  const WIDTH_KEY = 'aether.homeWidths.v1';
  const HEIGHT_KEY = 'aether.homeHeights.v1';
  const STAGE_PREFS_KEY = 'aether.homeStagePrefs.v1';
  const DEFAULT_STAGE_PREFS = {
    sideWidth: 'medium', // 'narrow' | 'medium' | 'wide'
    stageHeight: 'normal', // 'compact' | 'normal' | 'tall'
    showSession: true,
    showClock: true,
    showWeather: true,
    showDialog: true,
    showHotkeyHint: true,
    swapped: false,
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const MODE_LABELS = {
    ask: 'Спрашивать',
    auto: 'Авто-умный',
    full: 'Полный доступ',
  };

  function readJson(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null');
      return v && typeof v === 'object' ? v : fallback;
    } catch { return fallback; }
  }
  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ }
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  // Чёткие аналоговые часы в карточке «Сессия»
  function createAnalogClockSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 68 68', class: 'ae-stage-clock-svg', 'aria-hidden': 'true' });
    svg.append(svgEl('circle', { cx: 34, cy: 34, r: 30, class: 'ae-clock-ring' }));
    for (let i = 0; i < 12; i += 1) {
      const ang = (i * 30 - 90) * (Math.PI / 180);
      const major = i % 3 === 0;
      const r1 = major ? 24.5 : 26.5;
      const r2 = 29;
      svg.append(svgEl('line', {
        x1: (34 + Math.cos(ang) * r1).toFixed(1),
        y1: (34 + Math.sin(ang) * r1).toFixed(1),
        x2: (34 + Math.cos(ang) * r2).toFixed(1),
        y2: (34 + Math.sin(ang) * r2).toFixed(1),
        class: major ? 'ae-clock-tick is-major' : 'ae-clock-tick',
      }));
    }
    const hourHand = svgEl('line', { x1: 34, y1: 34, x2: 34, y2: 19, class: 'ae-clock-hand is-hour' });
    const minHand = svgEl('line', { x1: 34, y1: 34, x2: 34, y2: 13, class: 'ae-clock-hand is-min' });
    const secHand = svgEl('line', { x1: 34, y1: 37, x2: 34, y2: 11, class: 'ae-clock-hand is-sec' });
    const dot = svgEl('circle', { cx: 34, cy: 34, r: 2.3, class: 'ae-clock-center' });
    svg.append(hourHand, minHand, secHand, dot);

    function update(now = new Date()) {
      const s = now.getSeconds();
      const m = now.getMinutes() + s / 60;
      const h = (now.getHours() % 12) + m / 60;
      hourHand.setAttribute('transform', `rotate(${(h * 30).toFixed(1)} 34 34)`);
      minHand.setAttribute('transform', `rotate(${(m * 6).toFixed(1)} 34 34)`);
      secHand.setAttribute('transform', `rotate(${(s * 6).toFixed(1)} 34 34)`);
    }
    update();
    return { svg, update };
  }

  function createWeatherGlyph(conditionText) {
    const s = String(conditionText || '').toLowerCase();
    const svg = svgEl('svg', { viewBox: '0 0 36 36', class: 'ae-stage-weather-ico', 'aria-hidden': 'true' });
    if (/дожд|лив|морос/.test(s)) {
      svg.append(
        svgEl('path', { d: 'M10 22h15a5 5 0 0 0 .8-9.9A7 7 0 0 0 12 11.2 4.8 4.8 0 0 0 10 22Z', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round' }),
        svgEl('line', { x1: 13, y1: 26, x2: 11.5, y2: 30, stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }),
        svgEl('line', { x1: 19, y1: 26, x2: 17.5, y2: 30, stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }),
        svgEl('line', { x1: 25, y1: 26, x2: 23.5, y2: 30, stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }),
      );
    } else if (/снег|метел/.test(s)) {
      svg.append(
        svgEl('path', { d: 'M10 21h15a5 5 0 0 0 .8-9.9A7 7 0 0 0 12 10.2 4.8 4.8 0 0 0 10 21Z', fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }),
        svgEl('circle', { cx: 13, cy: 27, r: 1.5, fill: 'currentColor' }),
        svgEl('circle', { cx: 19, cy: 29, r: 1.5, fill: 'currentColor' }),
        svgEl('circle', { cx: 25, cy: 27, r: 1.5, fill: 'currentColor' }),
      );
    } else if (/ясно|солн|без осад/.test(s)) {
      svg.append(svgEl('circle', { cx: 18, cy: 18, r: 6.2, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
      for (let i = 0; i < 8; i += 1) {
        const a = (i * 45) * (Math.PI / 180);
        svg.append(svgEl('line', {
          x1: (18 + Math.cos(a) * 9.5).toFixed(1),
          y1: (18 + Math.sin(a) * 9.5).toFixed(1),
          x2: (18 + Math.cos(a) * 13).toFixed(1),
          y2: (18 + Math.sin(a) * 13).toFixed(1),
          stroke: 'currentColor',
          'stroke-width': 2,
          'stroke-linecap': 'round',
        }));
      }
    } else {
      // Переменная облачность (как в референсе)
      svg.append(
        svgEl('circle', { cx: 13.5, cy: 13, r: 4.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }),
        svgEl('path', { d: 'M12 25h14.5a4.5 4.5 0 0 0 .7-8.9 6.2 6.2 0 0 0-11.8-1.2A4.4 4.4 0 0 0 12 25Z', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round' }),
      );
    }
    return svg;
  }

  function createPersonalView({ store, bridge, openConversation, onOpenPalette, onOpenSettings, onOpenExtensions }) {
    const { icon } = window.NoxAetherIcons;
    const { scrub } = window.JarvisUI;
    const HW = window.NoxAetherHomeWidgets;

    const root = document.createElement('section');
    root.id = 'aePersonalView';
    root.className = 'ae-page lx-main-page ae-home-page';
    root.hidden = true;
    root.setAttribute('aria-label', 'Главная');

    const sessionStart = Date.now();
    let editMode = false;
    let stagePrefs = { ...DEFAULT_STAGE_PREFS, ...readJson(STAGE_PREFS_KEY, {}) };
    let deskState = null;
    let fallbackWeather = null;
    let loading = false;
    let seeding = false;
    let refreshTimer = null;
    let clockTimer = null;
    let widgetTickers = [];
    let widgetCleanups = [];

    // ── Главная 3-колоночная сцена (в стиле IMG_6473.mp4) ──────────
    const stage = document.createElement('section');
    stage.className = 'ae-home-stage';
    stage.setAttribute('aria-label', 'Основная сцена Nox');

    // Левая колонка: «Сессия» + «Погода»
    const leftCol = document.createElement('div');
    leftCol.className = 'ae-stage-col ae-stage-left';

    // Карточка «СЕССИЯ»
    const sessionCard = document.createElement('article');
    sessionCard.className = 'ae-stage-card ae-stage-session';

    const sessHead = document.createElement('div');
    sessHead.className = 'ae-stage-card-head';
    sessHead.append(icon('clock', 'ae-stage-head-ico'), document.createTextNode('СЕССИЯ'));

    const sessMain = document.createElement('div');
    sessMain.className = 'ae-stage-session-main';
    const sessTimeBox = document.createElement('div');
    sessTimeBox.className = 'ae-stage-time-box';
    const sessionText = document.createElement('div');
    sessionText.className = 'ae-stage-timer';
    sessionText.setAttribute('role', 'timer');
    sessionText.setAttribute('aria-label', 'Время сессии');
    sessionText.textContent = '00:00:00';
    const sessionSub = document.createElement('span');
    sessionSub.className = 'ae-stage-micro';
    sessionSub.textContent = 'ВРЕМЯ СЕССИИ';
    sessTimeBox.append(sessionText, sessionSub);

    const analogClock = createAnalogClockSvg();
    sessMain.append(sessTimeBox, analogClock.svg);

    const sessStats = document.createElement('div');
    sessStats.className = 'ae-stage-stats';
    const statMode = document.createElement('div');
    statMode.className = 'ae-stage-stat';
    const statModeVal = document.createElement('strong');
    statModeVal.textContent = 'Спрашивать';
    const statModeLbl = document.createElement('span');
    statModeLbl.className = 'ae-stage-micro';
    statModeLbl.textContent = 'РЕЖИМ';
    statMode.append(statModeVal, statModeLbl);

    const statVoice = document.createElement('div');
    statVoice.className = 'ae-stage-stat';
    const statVoiceVal = document.createElement('strong');
    statVoiceVal.textContent = 'Ctrl + Alt';
    const statVoiceLbl = document.createElement('span');
    statVoiceLbl.className = 'ae-stage-micro';
    statVoiceLbl.textContent = 'ГОЛОС';
    statVoice.append(statVoiceVal, statVoiceLbl);
    sessStats.append(statMode, statVoice);

    sessionCard.append(sessHead, sessMain, sessStats);

    // Карточка «ПОГОДА»
    const weatherCard = document.createElement('article');
    weatherCard.className = 'ae-stage-card ae-stage-weather';
    const wHead = document.createElement('div');
    wHead.className = 'ae-stage-card-head ae-stage-head-split';
    const wTitle = document.createElement('span');
    wTitle.className = 'ae-stage-head-left';
    wTitle.textContent = 'ПОГОДА';
    const wCityBtn = document.createElement('button');
    wCityBtn.type = 'button';
    wCityBtn.className = 'ae-stage-mini-link';
    wCityBtn.textContent = 'Город';
    wHead.append(wTitle, wCityBtn);

    const wBody = document.createElement('div');
    wBody.className = 'ae-stage-weather-body';
    const wLeft = document.createElement('div');
    wLeft.className = 'ae-stage-weather-info';
    const wCityEl = document.createElement('div');
    wCityEl.className = 'ae-stage-weather-city';
    wCityEl.textContent = 'Москва';
    const wTempEl = document.createElement('div');
    wTempEl.className = 'ae-stage-weather-temp';
    wTempEl.textContent = '—°C';
    const wCondEl = document.createElement('div');
    wCondEl.className = 'ae-stage-micro ae-stage-weather-cond';
    wCondEl.textContent = 'Загружаю погоду…';
    wLeft.append(wCityEl, wTempEl, wCondEl);
    const wIconHost = document.createElement('div');
    wIconHost.className = 'ae-stage-weather-ico-wrap';
    wIconHost.append(createWeatherGlyph(''));
    wBody.append(wLeft, wIconHost);

    // Инлайн смена города (по кнопке «Город»)
    const wCityForm = document.createElement('form');
    wCityForm.className = 'ae-stage-city-form';
    wCityForm.hidden = true;
    const wCityInp = document.createElement('input');
    wCityInp.type = 'text';
    wCityInp.className = 'lx-input';
    wCityInp.placeholder = 'Например: Душанбе';
    wCityInp.maxLength = 60;
    const wCityOk = document.createElement('button');
    wCityOk.type = 'submit';
    wCityOk.className = 'ae-btn ae-btn-primary ae-btn-xs';
    wCityOk.textContent = 'OK';
    wCityForm.append(wCityInp, wCityOk);
    wCityBtn.addEventListener('click', () => {
      wCityForm.hidden = !wCityForm.hidden;
      if (!wCityForm.hidden) {
        wCityInp.value = wCityEl.textContent === '—' ? '' : wCityEl.textContent;
        wCityInp.focus();
      }
    });
    wCityForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const city = wCityInp.value.trim();
      wCityForm.hidden = true;
      if (!city) return;
      if (bridge.has('widgetsSetCity')) await bridge.call('widgetsSetCity', city).catch(() => {});
      else await persistSetting('city', city);
      await store.refreshSettings();
      await load(true);
      store.toast(`Город для погоды: ${city}`, 'ok');
    });

    weatherCard.append(wHead, wBody, wCityForm);
    leftCol.append(sessionCard, weatherCard);

    // Центральная колонка: парящая Сфера + подсказка Ctrl + Alt + кнопка «Перейти в чат»
    const centerCol = document.createElement('div');
    centerCol.className = 'ae-stage-col ae-stage-center';

    const orbHost = document.createElement('div');
    orbHost.className = 'lx-home-orb ae-stage-orb-host';

    const centerActions = document.createElement('div');
    centerActions.className = 'ae-stage-center-actions';

    const hotkeyHint = document.createElement('div');
    hotkeyHint.className = 'ae-stage-hotkey-hint';
    const kbdWrap = document.createElement('span');
    kbdWrap.className = 'ae-stage-kbd-group';
    const k1 = document.createElement('kbd');
    k1.textContent = 'Ctrl';
    const plus = document.createElement('span');
    plus.textContent = '+';
    const k2 = document.createElement('kbd');
    k2.textContent = 'Alt';
    kbdWrap.append(k1, plus, k2);
    const hkText = document.createElement('span');
    hkText.textContent = 'чтобы говорить с Nox';
    hotkeyHint.append(kbdWrap, hkText);

    const openChatBtn = document.createElement('button');
    openChatBtn.type = 'button';
    openChatBtn.id = 'aeHomeGoChatBtn';
    openChatBtn.className = 'ae-stage-chat-btn';
    openChatBtn.append(icon('chat'), document.createTextNode('Перейти в чат'));
    openChatBtn.addEventListener('click', openConversation);

    centerActions.append(hotkeyHint, openChatBtn);
    centerCol.append(orbHost, centerActions);

    // Правая колонка: живая лента «ДИАЛОГ»
    const rightCol = document.createElement('div');
    rightCol.className = 'ae-stage-col ae-stage-right';

    const dialogCard = document.createElement('article');
    dialogCard.className = 'ae-stage-card ae-stage-dialog-card';
    const dlgHead = document.createElement('div');
    dlgHead.className = 'ae-stage-card-head ae-stage-head-split';
    const dlgTitle = document.createElement('span');
    dlgTitle.className = 'ae-stage-head-left';
    dlgTitle.textContent = 'ДИАЛОГ';
    const dlgOpenLink = document.createElement('button');
    dlgOpenLink.type = 'button';
    dlgOpenLink.className = 'ae-stage-mini-link';
    dlgOpenLink.textContent = 'Открыть чат ↗';
    dlgOpenLink.addEventListener('click', openConversation);
    dlgHead.append(dlgTitle, dlgOpenLink);

    const dlgFeed = document.createElement('div');
    dlgFeed.className = 'ae-stage-dialog-feed';

    // Совместимые узлы последнего обмена (используются экранным диктором и автопроверками)
    const promptEl = document.createElement('p');
    promptEl.className = 'lx-home-prompt ae-stage-turn-user';
    const replyEl = document.createElement('p');
    replyEl.className = 'lx-home-reply ae-stage-turn-nox';
    replyEl.setAttribute('role', 'status');

    dialogCard.append(dlgHead, dlgFeed);
    rightCol.append(dialogCard);

    stage.append(leftCol, centerCol, rightCol);

    const approvalHost = document.createElement('div');
    approvalHost.className = 'lx-home-approval';

    // ── Плавающий док столов и управления виджетами (как нижняя панель в IMG_6473.mp4) ──
    const dockBar = document.createElement('nav');
    dockBar.className = 'ae-home-dock';
    dockBar.setAttribute('aria-label', 'Столы и настройка виджетов');

    const tabsWrap = document.createElement('div');
    tabsWrap.className = 'ae-desk-tabs';
    tabsWrap.setAttribute('role', 'tablist');
    tabsWrap.setAttribute('aria-label', 'Рабочие столы');

    const dockSep = document.createElement('span');
    dockSep.className = 'ae-home-dock-sep';
    dockSep.setAttribute('aria-hidden', 'true');

    const barTools = document.createElement('div');
    barTools.className = 'ae-home-bar-tools';

    const addWidgetBtn = document.createElement('button');
    addWidgetBtn.type = 'button';
    addWidgetBtn.id = 'aeAddWidgetBtn';
    addWidgetBtn.className = 'ae-home-btn is-accent';
    addWidgetBtn.append(icon('plus'), document.createTextNode('Виджет'));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.id = 'aeEditDeskBtn';
    editBtn.className = 'ae-home-btn';
    editBtn.setAttribute('aria-pressed', 'false');
    editBtn.append(icon('pencil'), document.createTextNode('Настроить'));
    editBtn.addEventListener('click', () => {
      editMode = !editMode;
      editBtn.classList.toggle('is-active', editMode);
      editBtn.setAttribute('aria-pressed', String(editMode));
      stageCustomizer.hidden = !editMode;
      stage.classList.toggle('is-editing', editMode);
      renderStageCustomizer();
      renderDeskTabs();
      renderWidgets();
    });

    const paletteBtn = document.createElement('button');
    paletteBtn.type = 'button';
    paletteBtn.className = 'ae-home-btn';
    paletteBtn.title = 'Быстрый поиск команд, столов и тем (Ctrl+K)';
    paletteBtn.append(icon('search'), document.createTextNode('Ctrl+K'));
    paletteBtn.addEventListener('click', () => {
      if (typeof onOpenPalette === 'function') onOpenPalette();
    });

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ae-home-btn is-icon';
    refreshBtn.title = 'Обновить виджеты';
    refreshBtn.setAttribute('aria-label', 'Обновить виджеты');
    refreshBtn.append(icon('refresh'));
    refreshBtn.addEventListener('click', () => load(true));

    barTools.append(addWidgetBtn, editBtn, paletteBtn, refreshBtn);
    dockBar.append(tabsWrap, dockSep, barTools);

    // Скрытый резервный переключатель анимации (для совместимости с motion-qa.js)
    const compatMotion = document.createElement('input');
    compatMotion.type = 'checkbox';
    compatMotion.id = 'lxCtrlAvatarAnim';
    compatMotion.hidden = true;
    compatMotion.setAttribute('aria-hidden', 'true');
    compatMotion.addEventListener('change', () => persistSetting('motion', compatMotion.checked));

    // ── Панель настройки главного экрана (показывается в режиме «Настроить») ──
    const stageCustomizer = document.createElement('section');
    stageCustomizer.className = 'ae-stage-customizer';
    stageCustomizer.hidden = true;
    stageCustomizer.setAttribute('aria-label', 'Настройки главного экрана');

    function applyStagePrefs() {
      stage.dataset.sideWidth = stagePrefs.sideWidth || 'medium';
      stage.dataset.stageHeight = stagePrefs.stageHeight || 'normal';
      stage.dataset.swapped = stagePrefs.swapped ? '1' : '0';

      sessionCard.hidden = stagePrefs.showSession === false;
      analogClock.svg.style.display = stagePrefs.showClock === false ? 'none' : '';
      weatherCard.hidden = stagePrefs.showWeather === false;
      const leftVisible = !sessionCard.hidden || !weatherCard.hidden;
      leftCol.hidden = !leftVisible;
      rightCol.hidden = stagePrefs.showDialog === false;
      hotkeyHint.hidden = stagePrefs.showHotkeyHint === false;
      stage.dataset.cols = `${leftVisible ? 1 : 0}-${!rightCol.hidden ? 1 : 0}`;
    }

    function updateStagePrefs(patch) {
      stagePrefs = { ...stagePrefs, ...patch };
      writeJson(STAGE_PREFS_KEY, stagePrefs);
      applyStagePrefs();
      renderStageCustomizer();
      renderWidgets();
    }

    function renderStageCustomizer() {
      if (stageCustomizer.hidden) return;
      stageCustomizer.replaceChildren();

      const head = document.createElement('div');
      head.className = 'ae-sc-head';
      const title = document.createElement('strong');
      title.textContent = 'Настройка главного экрана и размеров виджетов';
      const hint = document.createElement('span');
      hint.className = 'ae-item-meta';
      hint.textContent = 'Тяните за правый нижний угол любого виджета ниже или нажимайте ¼ / ⅓ / ½ и ↕ S / M / L';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
      resetBtn.textContent = 'Сбросить всё';
      resetBtn.addEventListener('click', () => {
        writeJson(WIDTH_KEY, {});
        writeJson(HEIGHT_KEY, {});
        updateStagePrefs({ ...DEFAULT_STAGE_PREFS });
        store.toast('Размеры и раскладка сброшены', 'ok');
      });
      head.append(title, hint, resetBtn);

      const row1 = document.createElement('div');
      row1.className = 'ae-sc-controls';

      const makeSeg = (label, key, opts) => {
        const grp = document.createElement('div');
        grp.className = 'ae-sc-group';
        const lbl = document.createElement('span');
        lbl.className = 'ae-sc-label';
        lbl.textContent = label;
        const pills = document.createElement('div');
        pills.className = 'ae-sc-pills';
        for (const [val, txt] of opts) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = stagePrefs[key] === val ? 'ae-sc-pill is-active' : 'ae-sc-pill';
          b.textContent = txt;
          b.addEventListener('click', () => updateStagePrefs({ [key]: val }));
          pills.append(b);
        }
        grp.append(lbl, pills);
        return grp;
      };

      row1.append(
        makeSeg('Боковые колонки', 'sideWidth', [['narrow', 'Узкие'], ['medium', 'Средние'], ['wide', 'Широкие']]),
        makeSeg('Высота сцены', 'stageHeight', [['compact', 'Компактная'], ['normal', 'Средняя'], ['tall', 'Крупная']]),
      );

      const togglesGrp = document.createElement('div');
      togglesGrp.className = 'ae-sc-group ae-sc-toggles-group';
      const tLbl = document.createElement('span');
      tLbl.className = 'ae-sc-label';
      tLbl.textContent = 'Блоки сцены';
      const tRow = document.createElement('div');
      tRow.className = 'ae-sc-pills';
      for (const [key, txt] of [
        ['showSession', 'Сессия'],
        ['showClock', 'Часы'],
        ['showWeather', 'Погода'],
        ['showDialog', 'Диалог'],
        ['showHotkeyHint', 'Ctrl + Alt'],
        ['swapped', 'Поменять стороны'],
      ]) {
        const on = Boolean(stagePrefs[key]);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = on ? 'ae-sc-pill is-active' : 'ae-sc-pill';
        b.setAttribute('aria-pressed', String(on));
        b.textContent = txt;
        b.addEventListener('click', () => updateStagePrefs({ [key]: !on }));
        tRow.append(b);
      }
      togglesGrp.append(tLbl, tRow);
      row1.append(togglesGrp);

      stageCustomizer.append(head, row1);
    }

    applyStagePrefs();

    // ── Сетка дополнительных виджетов ниже сцены ───────────────────
    const grid = document.createElement('div');
    grid.id = 'aeHomeWidgetsGrid';
    grid.className = 'ae-w-grid';

    const content = document.createElement('div');
    content.className = 'ae-personal-body ae-home-body';
    content.append(stage, approvalHost, dockBar, stageCustomizer, grid, compatMotion);
    root.append(content);

    function updateSessionTime() {
      const sec = Math.max(0, Math.floor((Date.now() - sessionStart) / 1000));
      sessionText.textContent = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
        .map((p) => String(p).padStart(2, '0')).join(':');
      analogClock.update(new Date());
    }

    function updateHeroWeather() {
      const dataMap = deskState?.data || {};
      const weatherEntry = Object.values(dataMap).find((d) => d && d.type === 'weather' && d.value) || fallbackWeather;
      const val = weatherEntry && weatherEntry.value ? weatherEntry.value : weatherEntry;
      const city = val?.city || store.state.settings?.city || 'Москва';
      wCityEl.textContent = city;
      if (val && Number.isFinite(Number(val.temp))) {
        const t = Math.round(Number(val.temp));
        wTempEl.textContent = `${t > 0 ? `+${t}` : t}°C`;
        const cond = val.condition || val.description || 'Без осадков';
        const wind = Number.isFinite(Number(val.wind)) ? ` · ветер ${Math.round(Number(val.wind))} м/с` : '';
        wCondEl.textContent = `${cond}${wind}`;
        wIconHost.replaceChildren(createWeatherGlyph(cond));
      } else {
        wTempEl.textContent = '—°C';
        wCondEl.textContent = 'Нет данных — нажмите «Город»';
        wIconHost.replaceChildren(createWeatherGlyph(''));
      }
    }

    async function persistSetting(key, val) {
      if (store && typeof store.setSetting === 'function') {
        await store.setSetting(key, val);
        return;
      }
      if (bridge && bridge.has('setSetting')) {
        try { await bridge.call('setSetting', key, val); } catch { /* ignore */ }
      }
    }

    function activeDesk() {
      if (!deskState || !Array.isArray(deskState.desks)) return null;
      return deskState.desks.find((d) => d.id === deskState.activeId) || deskState.desks[0] || null;
    }

    function openRenameDeskModal(desk) {
      const prev = document.getElementById('aeHomeModalBackdrop');
      if (prev) prev.remove();
      const backdrop = document.createElement('div');
      backdrop.id = 'aeHomeModalBackdrop';
      backdrop.className = 'lx-modal-backdrop';
      const modal = document.createElement('div');
      modal.className = 'lx-modal ae-home-modal-sm';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      const head = document.createElement('div');
      head.className = 'lx-modal-head';
      const h = document.createElement('h3');
      h.className = 'lx-modal-title';
      h.textContent = 'Переименовать стол';
      const xBtn = document.createElement('button');
      xBtn.type = 'button';
      xBtn.className = 'lx-icon-btn';
      xBtn.append(icon('x'));
      head.append(h, xBtn);

      const body = document.createElement('div');
      body.className = 'lx-modal-body';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'lx-input';
      inp.maxLength = 40;
      inp.value = desk.name || '';
      const foot = document.createElement('div');
      foot.className = 'ae-cp-foot';
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'ae-btn ae-btn-primary ae-btn-sm';
      save.textContent = 'Сохранить';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'ae-btn ae-btn-ghost ae-btn-sm';
      cancel.textContent = 'Отмена';
      foot.append(cancel, save);
      body.append(inp, foot);
      modal.append(head, body);
      backdrop.append(modal);
      document.body.append(backdrop);

      const close = () => { document.removeEventListener('keydown', onK, true); backdrop.remove(); };
      const onK = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        if (e.key === 'Enter') { e.preventDefault(); save.click(); }
      };
      document.addEventListener('keydown', onK, true);
      xBtn.addEventListener('click', close);
      cancel.addEventListener('click', close);
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
      save.addEventListener('click', async () => {
        const nextName = inp.value.trim();
        close();
        if (!nextName || nextName === desk.name || !bridge.has('desksRename')) return;
        const r = await bridge.call('desksRename', desk.id, nextName).catch(() => null);
        if (r?.ok) await load();
      });
      inp.focus();
      inp.select();
    }

    function renderDeskTabs() {
      tabsWrap.replaceChildren();
      const desks = Array.isArray(deskState?.desks) ? deskState.desks : [];
      const cur = activeDesk();
      for (const d of desks) {
        const active = cur && d.id === cur.id;
        const item = document.createElement('div');
        item.className = active ? 'ae-desk-tab-wrap is-active' : 'ae-desk-tab-wrap';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'tab';
        btn.className = active ? 'ae-desk-tab is-active' : 'ae-desk-tab';
        btn.setAttribute('aria-selected', String(active));
        btn.textContent = d.name;
        btn.title = active ? 'Двойной клик — переименовать' : `Открыть стол «${d.name}»`;
        btn.addEventListener('click', async () => {
          if (active) return;
          if (!bridge.has('desksSelect')) return;
          await bridge.call('desksSelect', d.id).catch(() => {});
          await load();
        });
        btn.addEventListener('dblclick', () => openRenameDeskModal(d));
        item.append(btn);

        if (editMode && active) {
          const ren = document.createElement('button');
          ren.type = 'button';
          ren.className = 'ae-desk-tab-act';
          ren.title = 'Переименовать стол';
          ren.setAttribute('aria-label', `Переименовать стол ${d.name}`);
          ren.append(icon('pencil'));
          ren.addEventListener('click', () => openRenameDeskModal(d));
          item.append(ren);

          if (desks.length > 1) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'ae-desk-tab-act is-danger';
            del.title = 'Удалить стол';
            del.setAttribute('aria-label', `Удалить стол ${d.name}`);
            del.append(icon('x'));
            del.addEventListener('click', async () => {
              if (!bridge.has('desksRemove')) return;
              const res = await bridge.call('desksRemove', d.id).catch(() => null);
              if (res?.ok) {
                store.toast(`Стол «${d.name}» удалён`);
                await load();
              }
            });
            item.append(del);
          }
        }
        tabsWrap.append(item);
      }

      const addDeskBtn = document.createElement('button');
      addDeskBtn.type = 'button';
      addDeskBtn.id = 'aeNewDeskBtn';
      addDeskBtn.className = 'ae-desk-add-btn';
      addDeskBtn.title = 'Создать новый стол из шаблона';
      addDeskBtn.setAttribute('aria-label', 'Создать новый стол');
      addDeskBtn.append(icon('plus'));
      addDeskBtn.addEventListener('click', () => {
        if (!HW) return;
        HW.openNewDeskModal({
          templates: deskState?.templates || [],
          onCreate: async (payload) => {
            if (!bridge.has('desksCreate')) return;
            const res = await bridge.call('desksCreate', payload).catch(() => null);
            if (res?.ok) {
              store.toast(`Стол «${payload.name}» создан`, 'ok');
              await load();
            } else {
              store.toast(res?.error || 'Не удалось создать стол', 'error');
            }
          },
        });
      });
      tabsWrap.append(addDeskBtn);
    }

    addWidgetBtn.addEventListener('click', () => {
      const desk = activeDesk();
      if (!desk || !HW) return;
      HW.openAddWidgetModal({
        existingTypes: (desk.widgets || []).map((w) => w.type),
        onPick: async (type) => {
          if (!bridge.has('desksAddWidget')) return;
          const res = await bridge.call('desksAddWidget', desk.id, { type }).catch(() => null);
          if (res?.ok) {
            store.toast('Виджет добавлен', 'ok');
            await load();
          } else {
            store.toast(res?.error || 'Нет места на столе — освободите или создайте новый стол', 'error');
          }
        },
      });
    });

    function clearWidgetHooks() {
      for (const fn of widgetCleanups) {
        try { fn(); } catch { /* ignore */ }
      }
      widgetCleanups = [];
      widgetTickers = [];
    }

    function orderedWidgets(desk) {
      const list = Array.isArray(desk?.widgets) ? [...desk.widgets] : [];
      const orderMap = readJson(ORDER_KEY, {});
      const savedIds = Array.isArray(orderMap[desk.id]) ? orderMap[desk.id] : [];
      const widthMap = readJson(WIDTH_KEY, {});
      const heightMap = readJson(HEIGHT_KEY, {});
      list.sort((a, b) => {
        const ia = savedIds.indexOf(a.id);
        const ib = savedIds.indexOf(b.id);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return (a.y - b.y) || (a.x - b.x);
      });
      return list.map((w) => {
        const customW = widthMap[w.id];
        const customH = heightMap[w.id];
        return (customW || customH) ? { ...w, ...(customW ? { w: customW } : {}), ...(customH ? { h: customH } : {}) } : w;
      });
    }

    function renderWidgets() {
      clearWidgetHooks();
      grid.replaceChildren();
      const desk = activeDesk();
      if (!desk || !HW) return;

      const allWidgets = orderedWidgets(desk);
      // В обычном режиме не дублируем карточку погоды, если «Погода» включена в левой колонке сцены.
      const widgets = (editMode || stagePrefs.showWeather === false)
        ? allWidgets
        : allWidgets.filter((w) => w.type !== 'weather');
      if (!widgets.length) {
        const emp = document.createElement('div');
        emp.className = 'ae-home-empty';
        const h = document.createElement('strong');
        h.textContent = 'Дополнительных виджетов на этом столе пока нет';
        const p = document.createElement('p');
        p.className = 'ae-muted';
        p.textContent = 'Нажмите «+ Виджет» в панели выше, чтобы добавить курсы валют, таймер фокуса, задачи, управление ПК или быстрые заметки.';
        emp.append(h, p);
        grid.append(emp);
        return;
      }

      const dataMap = deskState?.data || {};
      const ctx = {
        sessionStart,
        settings: store.state.settings || {},
        registerTicker: (fn) => widgetTickers.push(fn),
        onCleanup: (fn) => widgetCleanups.push(fn),
        onRefresh: () => load(true),
        onOpenChat: openConversation,
        onNavigate: (route) => store.setRoute(route),
        onOpenSettings: (sec) => {
          if (typeof onOpenSettings === 'function') onOpenSettings(sec);
          else store.setRoute('settings');
        },
        onOpenExtensions: () => {
          if (typeof onOpenExtensions === 'function') onOpenExtensions();
          else store.setRoute('mcp');
        },
        onSetting: async (key, val) => {
          await persistSetting(key, val);
          if (key === 'motion') compatMotion.checked = Boolean(val);
        },
        onSetCity: async (city) => {
          if (bridge.has('widgetsSetCity')) {
            await bridge.call('widgetsSetCity', city).catch(() => {});
          } else {
            await persistSetting('city', city);
          }
          await store.refreshSettings();
          await load(true);
          store.toast(`Город для погоды: ${city}`, 'ok');
        },
        onRunCommand: async (id, name) => {
          if (!bridge.has('runCommand')) return;
          const r = await bridge.call('runCommand', id).catch(() => null);
          store.toast(r?.ok === false ? (r.error || 'Не удалось выполнить') : `Команда «${name}» запущена`, r?.ok === false ? 'error' : 'ok');
        },
        onOpenMusic: async (last) => {
          if (bridge.has('widgetsOpenMusic')) {
            await bridge.call('widgetsOpenMusic', last || null).catch(() => {});
          }
        },
        onOpenLink: (url) => {
          if (bridge.has('openSource')) bridge.call('openSource', url).catch(() => {});
        },
        onSendToChat: (text) => {
          store.setDraftText(text);
          openConversation();
        },
        onResizeWidget: async (widgetId, nextW, nextH) => {
          const widthMap = readJson(WIDTH_KEY, {});
          const heightMap = readJson(HEIGHT_KEY, {});
          if (nextW) widthMap[widgetId] = nextW;
          if (nextH) heightMap[widgetId] = nextH;
          writeJson(WIDTH_KEY, widthMap);
          writeJson(HEIGHT_KEY, heightMap);
          if (bridge.has('desksResizeWidget')) {
            await bridge.call('desksResizeWidget', desk.id, widgetId, nextW, nextH).catch(() => {});
          }
          renderWidgets();
        },
        onUpdateConfig: async (widgetId, config) => {
          if (!bridge.has('desksUpdateWidget')) return;
          const r = await bridge.call('desksUpdateWidget', desk.id, widgetId, { config }).catch(() => null);
          if (r?.ok) {
            store.toast('Настройки виджета сохранены', 'ok');
            await load(true);
          } else {
            store.toast(r?.error || 'Не удалось сохранить настройки', 'error');
          }
        },
        onRemoveWidget: async (widgetId) => {
          if (!bridge.has('desksRemoveWidget')) return;
          const r = await bridge.call('desksRemoveWidget', desk.id, widgetId).catch(() => null);
          if (r?.ok) {
            const widthMap = readJson(WIDTH_KEY, {});
            delete widthMap[widgetId];
            writeJson(WIDTH_KEY, widthMap);
            await load();
          }
        },
        onSwapWidgets: (fromId, toId) => {
          const ids = allWidgets.map((w) => w.id);
          const a = ids.indexOf(fromId);
          const b = ids.indexOf(toId);
          if (a < 0 || b < 0 || a === b) return;
          [ids[a], ids[b]] = [ids[b], ids[a]];
          const orderMap = readJson(ORDER_KEY, {});
          orderMap[desk.id] = ids;
          writeJson(ORDER_KEY, orderMap);
          renderWidgets();
        },
      };

      for (const w of widgets) {
        grid.append(HW.renderWidgetCard(w, dataMap[w.id], { editMode, ctx }));
      }
    }

    let lastDialogSig = '';
    function renderExchange(st) {
      statModeVal.textContent = MODE_LABELS[st.mode] || 'Спрашивать';
      const rec = Boolean(st.dictation && st.dictation.recording);
      statVoiceVal.textContent = rec ? 'Слушает' : (st.settings?.dictation === false ? 'Выкл' : 'Ctrl + Alt');
      hkText.textContent = rec ? 'слушает · нажмите снова, чтобы остановить' : 'чтобы говорить с Nox';
      hotkeyHint.classList.toggle('is-listening', rec);

      const recent = (Array.isArray(st.feedItems) ? st.feedItems : [])
        .filter((it) => it && (it.kind === 'user' || it.kind === 'assistant' || it.kind === 'error'))
        .slice(-8);
      const activeText = st.activeTurn && (st.trackerBusy || st.sendingLock)
        ? (st.activeTurn.text || store.getLiveWorkText() || 'Обрабатываю запрос…')
        : '';
      const approvalNote = st.approvals.queue.length ? 'Ждёт вашего подтверждения' : '';
      const sig = `${st.historyLoading ? 'L' : 'R'}|${approvalNote}|${activeText}|${recent.map((r) => `${r.id}:${(r.text || '').slice(0, 60)}`).join('|')}`;
      if (sig === lastDialogSig) return;
      lastDialogSig = sig;

      dlgFeed.replaceChildren();
      if (st.historyLoading) {
        replyEl.textContent = 'Загружаю историю…';
        dlgFeed.append(replyEl);
        return;
      }

      if (!recent.length && !activeText && !approvalNote) {
        promptEl.hidden = true;
        replyEl.textContent = 'Нажмите Ctrl + Alt и скажите Nox, что сделать — или откройте чат. Последний диалог появится здесь.';
        dlgFeed.append(replyEl);
        return;
      }

      const lastIdx = recent.length - 1;
      recent.forEach((it, idx) => {
        const isLast = idx === lastIdx && !activeText && !approvalNote;
        const rawText = scrub(it.text || it.artifacts?.[0]?.title || '').trim();
        const text = rawText.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' ').trim();
        if (!text) return;
        const short = text.length > 220 ? `${text.slice(0, 219).trim()}…` : text;
        if (it.kind === 'user') {
          const row = isLast ? promptEl : document.createElement('p');
          row.className = 'lx-home-prompt ae-stage-turn-user';
          row.hidden = false;
          row.textContent = `› ${short}`;
          dlgFeed.append(row);
        } else {
          const row = isLast ? replyEl : document.createElement('p');
          row.className = 'lx-home-reply ae-stage-turn-nox';
          row.textContent = `↳ ${short}`;
          dlgFeed.append(row);
        }
      });

      if (approvalNote || activeText) {
        replyEl.className = 'lx-home-reply ae-stage-turn-nox is-live';
        replyEl.textContent = `↳ ${scrub(approvalNote || activeText)}`;
        dlgFeed.append(replyEl);
      }
      dlgFeed.scrollTop = dlgFeed.scrollHeight;
    }

    async function maybeSeedFirstRun(res) {
      if (seeding || !res?.ok || !Array.isArray(res.desks)) return false;
      try {
        if (localStorage.getItem(SEED_KEY) === '1') return false;
      } catch { return false; }
      if (res.desks.length === 1 && Array.isArray(res.desks[0].widgets) && res.desks[0].widgets.length === 0) {
        if (!bridge.has('desksCreate')) return false;
        seeding = true;
        try {
          const oldId = res.desks[0].id;
          const created = await bridge.call('desksCreate', { name: 'Главная', template: 'home' }).catch(() => null);
          if (created?.ok) {
            if (bridge.has('desksRemove')) await bridge.call('desksRemove', oldId).catch(() => {});
            try { localStorage.setItem(SEED_KEY, '1'); } catch { /* ignore */ }
            return true;
          }
        } finally {
          seeding = false;
        }
      } else if (res.desks.some((d) => Array.isArray(d.widgets) && d.widgets.length > 0)) {
        try { localStorage.setItem(SEED_KEY, '1'); } catch { /* ignore */ }
      }
      return false;
    }

    async function load(manual = false) {
      if (loading) return;
      loading = true;
      if (manual) refreshBtn.classList.add('is-spinning');
      try {
        if (bridge.has('desksState')) {
          const res = await bridge.call('desksState').catch(() => null);
          if (res?.ok) {
            const didSeed = await maybeSeedFirstRun(res);
            if (didSeed) {
              const nextRes = await bridge.call('desksState').catch(() => null);
              if (nextRes?.ok) deskState = nextRes;
            } else {
              deskState = res;
            }
          }
          // Если на текущем столе нет виджета погоды, берём живую погоду напрямую из widgets:data
          const hasWeatherInDesk = Object.values(deskState?.data || {}).some((d) => d && d.type === 'weather' && d.value);
          if (!hasWeatherInDesk && bridge.has('widgetsData')) {
            const wd = await bridge.call('widgetsData', { force: manual }).catch(() => null);
            if (wd && wd.weather) fallbackWeather = wd.weather;
          }
        } else {
          deskState = {
            ok: true,
            activeId: 'local-home',
            desks: [{
              id: 'local-home',
              name: 'Главная',
              widgets: [
                { id: 'w-focus', type: 'focus', x: 1, y: 1, w: 4, h: 3, config: { workMin: 25, breakMin: 5 } },
                { id: 'w-scratch', type: 'scratchpad', x: 5, y: 1, w: 4, h: 3, config: {} },
                { id: 'w-ctrl', type: 'controls', x: 9, y: 1, w: 4, h: 3, config: {} },
              ],
            }],
            templates: Object.keys(HW?.TEMPLATE_META || {}).map((id) => ({ id, title: id })),
            data: {
              'w-focus': { type: 'focus', state: 'ok', value: { workMin: 25, breakMin: 5 } },
              'w-scratch': { type: 'scratchpad', state: 'ok', value: { local: true } },
              'w-ctrl': { type: 'controls', state: 'ok', value: store.state.settings || {} },
            },
          };
        }
        updateHeroWeather();
        renderDeskTabs();
        renderWidgets();
      } finally {
        loading = false;
        refreshBtn.classList.remove('is-spinning');
      }
    }

    function startTimers() {
      updateSessionTime();
      if (!clockTimer) {
        clockTimer = setInterval(() => {
          updateSessionTime();
          for (const fn of widgetTickers) {
            try { fn(); } catch { /* ignore */ }
          }
        }, 1000);
      }
      if (!refreshTimer) {
        refreshTimer = setInterval(() => {
          if (!root.hidden && !editMode) load(false);
        }, 45000);
      }
    }

    function stopTimers() {
      if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
      if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    }

    let wasActive = false;
    function render(st) {
      const active = st.route === 'personal';
      root.hidden = !active;
      if (typeof st.motion === 'boolean') compatMotion.checked = st.motion;
      if (active && !wasActive) {
        startTimers();
        load(false);
      } else if (!active && wasActive) {
        stopTimers();
      }
      if (active) renderExchange(st);
      wasActive = active;
    }

    return {
      el: root,
      orbHost,
      approvalHost,
      load,
      render,
      getDesks: () => (Array.isArray(deskState?.desks) ? deskState.desks : []),
      selectDesk: async (id) => {
        if (bridge.has('desksSelect')) await bridge.call('desksSelect', id).catch(() => {});
        await load(false);
      },
      destroy: () => {
        stopTimers();
        clearWidgetHooks();
      },
    };
  }

  window.NoxAetherPersonalView = { createPersonalView };
})();
