/* Верхняя навигация, быстрые настройки и управление окном. */
(() => {
  'use strict';

  const NAV_ITEMS = [
    { id: 'personal', label: 'Личное пространство', caption: 'Главная', icon: 'home', panel: 'aePersonalView' },
    { id: 'commands', label: 'Готовые команды', caption: 'Команды', icon: 'listChecks', panel: 'aeCommandsView' },
    { id: 'mcp', label: 'MCP-подключения', caption: 'Дополнения', icon: 'personal', panel: 'aeMcpView' },
    { id: 'chat', label: 'Чат', caption: 'Nox AI', icon: 'sparkles', panel: 'noxChat' },
    { id: 'settings', label: 'Настройки', caption: 'Настройки', icon: 'settings', panel: 'aeSettingsView' },
  ];

  const MODE_INFO = [
    { id: 'ask', label: 'Спрашиваю', desc: 'Подтверждать заметные или рискованные шаги' },
    { id: 'auto', label: 'Умный режим', desc: 'Внутри папки свободно, важные шаги спрашивает' },
    { id: 'full', label: 'Полный доступ', desc: 'Выполняет поручение сразу по вашей просьбе' },
  ];

  const QUICK_THEMES = [
    { id: 'dark', name: 'Тёмная', bg: '#0B1429', hue: '#2559E8' },
    { id: 'terracotta', name: 'Терракота', bg: '#15110E', hue: '#F08A5D' },
    { id: 'forest', name: 'Лес', bg: '#0D1411', hue: '#6EE0A8' },
    { id: 'ocean', name: 'Океан', bg: '#0B1426', hue: '#7DB4FF' },
    { id: 'paper', name: 'Бумага', bg: '#F4F1EA', hue: '#9A4420' },
    { id: 'linen', name: 'Лён', bg: '#F3EEE6', hue: '#94302A' },
  ];

  function createTopbar({ store, bridge, aiModal, orbStageId, getStageVisible, onToggleStage, onOpenSettings } = {}) {
    const { icon, logoSphere } = window.NoxAetherIcons;

    const header = document.createElement('header');
    header.className = 'ae-topbar';
    header.id = 'aeTopbar';

    const logoBtn = document.createElement('button');
    logoBtn.type = 'button';
    logoBtn.id = 'lxLogoBtn';
    logoBtn.className = 'lx-topbar-brand';
    logoBtn.title = 'Nox Assistant — Главная';
    logoBtn.setAttribute('aria-label', 'Nox Assistant — на главную');
    const brandTitle = document.createElement('span');
    brandTitle.className = 'lx-brand-title';
    brandTitle.textContent = 'Nox Assistant';
    logoBtn.append(logoSphere(), brandTitle);
    logoBtn.addEventListener('click', () => store.setRoute('personal'));

    // ── Разделы окна ──
    const nav = document.createElement('nav');
    nav.className = 'ae-nav';
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Основные разделы');

    const tabBtns = new Map();
    for (const item of NAV_ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ae-nav-btn';
      btn.id = `aeNav_${item.id}`;
      btn.dataset.route = item.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', 'false');
      btn.setAttribute('aria-controls', item.panel);
      // В tablist только выбранная вкладка входит в обход Tab (правило roving tabindex).
      btn.tabIndex = -1;
      btn.setAttribute('aria-label', item.label);
      btn.title = item.label;
      btn.append(icon(item.icon, 'ae-nav-ico'));
      const txt = document.createElement('span');
      txt.className = 'ae-nav-label';
      txt.textContent = item.caption || item.label;
      btn.append(txt);
      btn.addEventListener('click', () => store.setRoute(item.id));
      nav.append(btn);
      tabBtns.set(item.id, btn);
    }

    // Стрелки клавиатуры между видимыми вкладками: фокус и выбор раздела вместе.
    nav.addEventListener('keydown', (e) => {
      const visible = [...nav.querySelectorAll('.ae-nav-btn')].filter((b) => {
        const s = window.getComputedStyle(b);
        return s.display !== 'none' && !b.hidden;
      });
      const idx = visible.indexOf(document.activeElement);
      if (idx < 0) return;
      function go(next) {
        e.preventDefault();
        next.focus();
        next.click();
      }
      if (e.key === 'ArrowRight') go(visible[(idx + 1) % visible.length]);
      else if (e.key === 'ArrowLeft') go(visible[(idx - 1 + visible.length) % visible.length]);
      else if (e.key === 'Home') go(visible[0]);
      else if (e.key === 'End') go(visible[visible.length - 1]);
      else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        visible[idx].click();
      }
    });

    // ── Правая зона: важный алерт (если вне чата), режим доступа, кнопки окна ──
    const right = document.createElement('div');
    right.className = 'ae-top-right';

    const attentionBtn = document.createElement('button');
    attentionBtn.type = 'button';
    attentionBtn.id = 'aeAttentionPill';
    attentionBtn.className = 'ae-attention-pill';
    attentionBtn.hidden = true;
    attentionBtn.setAttribute('aria-label', 'Есть запросы, ждущие решения. Открыть чат');
    attentionBtn.addEventListener('click', () => store.setRoute('chat'));

    const modeWrap = document.createElement('div');
    modeWrap.className = 'ae-mode-wrap';

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'ae-mode-pill';
    modeBtn.id = 'aeModePill';
    modeBtn.setAttribute('aria-haspopup', 'menu');
    modeBtn.setAttribute('aria-expanded', 'false');
    modeBtn.setAttribute('aria-controls', 'aeModeMenu');
    const modeLabel = document.createElement('span');
    modeBtn.append(icon('shield', 'ae-mode-ico'), modeLabel, icon('chevronDown', 'ae-chev-sm'));

    const modeMenu = document.createElement('div');
    modeMenu.id = 'aeModeMenu';
    modeMenu.className = 'ae-menu-pop ae-mode-menu';
    modeMenu.setAttribute('role', 'menu');
    modeMenu.setAttribute('aria-labelledby', 'aeModePill');
    modeMenu.hidden = true;

    const modeBtns = new Map();
    for (const m of MODE_INFO) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'ae-menu-item ae-menu-item-col';
      opt.setAttribute('role', 'menuitemradio');
      const titleRow = document.createElement('span');
      titleRow.className = 'ae-menu-title';
      titleRow.textContent = m.label;
      const descRow = document.createElement('span');
      descRow.className = 'ae-menu-desc';
      descRow.textContent = m.desc;
      opt.append(titleRow, descRow);
      opt.tabIndex = -1;
      opt.addEventListener('click', () => {
        closeMenus();
        store.setMode(m.id);
        modeBtn.focus();
      });
      modeMenu.append(opt);
      modeBtns.set(m.id, opt);
    }

    modeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = modeMenu.hidden;
      closeMenus();
      if (open) {
        modeMenu.hidden = false;
        modeBtn.setAttribute('aria-expanded', 'true');
        const cur = modeMenu.querySelector('[aria-checked="true"], button');
        if (cur) cur.focus();
      }
    });

    modeMenu.addEventListener('keydown', (e) => {
      const items = [...modeMenu.querySelectorAll('[role="menuitemradio"]')];
      const idx = items.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenus();
        modeBtn.focus();
        return;
      }
      if (e.key === 'Tab') {
        // Меню — не модальное: Tab закрывает его и уводит фокус дальше.
        closeMenus();
        return;
      }
      if (idx < 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1].focus();
      }
    });

    modeWrap.append(modeBtn, modeMenu);

    const quickWrap = document.createElement('div');
    quickWrap.className = 'ae-mode-wrap';
    const quickBtn = document.createElement('button');
    quickBtn.type = 'button';
    quickBtn.id = 'aeQuickBtn';
    quickBtn.className = 'ae-icon-btn';
    quickBtn.title = 'Быстрые настройки и Nox AI';
    quickBtn.setAttribute('aria-label', quickBtn.title);
    quickBtn.setAttribute('aria-haspopup', 'dialog');
    quickBtn.setAttribute('aria-expanded', 'false');
    quickBtn.append(icon('sliders'));
    const quick = document.createElement('div');
    quick.id = 'aeQuickSettings';
    quickBtn.setAttribute('aria-controls', quick.id);
    quick.className = 'ae-menu-pop ae-quick-settings';
    quick.setAttribute('role', 'dialog');
    quick.setAttribute('aria-label', 'Быстрые настройки и Nox AI');
    quick.hidden = true;

    const theme = window.JarvisTheme;

    // Шапка поповера
    const qHead = document.createElement('div');
    qHead.className = 'ae-qs-head';
    const qTitle = document.createElement('span');
    qTitle.className = 'ae-qs-title';
    qTitle.textContent = 'Быстрые настройки';
    const qAllBtn = document.createElement('button');
    qAllBtn.type = 'button';
    qAllBtn.className = 'ae-qs-link';
    qAllBtn.textContent = 'Все настройки →';
    qAllBtn.addEventListener('click', () => {
      closeMenus();
      if (typeof onOpenSettings === 'function') onOpenSettings();
      else store.setRoute('settings');
    });
    qHead.append(qTitle, qAllBtn);
    quick.append(qHead);

    function makeSection(title) {
      const sec = document.createElement('section');
      sec.className = 'ae-qs-sec';
      const cap = document.createElement('div');
      cap.className = 'ae-qs-sec-title';
      cap.textContent = title;
      sec.append(cap);
      quick.append(sec);
      return sec;
    }

    // ── Секция 1: Nox AI и сфера ────────────────────────────────
    const aiSec = makeSection('Nox AI и сфера');

    const aiModalBtn = document.createElement('button');
    aiModalBtn.type = 'button';
    aiModalBtn.id = 'lxAiModalBtn';
    aiModalBtn.className = 'ae-qs-ai-card';
    aiModalBtn.setAttribute('aria-haspopup', 'dialog');
    aiModalBtn.setAttribute('aria-controls', 'lxAiModal');
    aiModalBtn.setAttribute('aria-expanded', 'false');
    const aiIconBox = document.createElement('span');
    aiIconBox.className = 'ae-qs-ai-ico';
    aiIconBox.append(icon('sparkles'));
    const aiTextBox = document.createElement('span');
    aiTextBox.className = 'ae-qs-ai-text';
    const aiCardTitle = document.createElement('strong');
    aiCardTitle.textContent = 'Настройки Nox AI';
    const aiCardSub = document.createElement('span');
    aiCardSub.className = 'ae-qs-ai-sub';
    aiCardSub.textContent = 'Подключено · Быстрая';
    aiTextBox.append(aiCardTitle, aiCardSub);
    const aiArrow = document.createElement('span');
    aiArrow.className = 'ae-qs-ai-chev';
    aiArrow.append(icon('chevronRight'));
    aiModalBtn.append(aiIconBox, aiTextBox, aiArrow);
    aiModalBtn.addEventListener('click', () => {
      closeMenus();
      if (aiModal && typeof aiModal.open === 'function') aiModal.open(quickBtn);
    });
    aiSec.append(aiModalBtn);

    // Быстрый переключатель режима (Быстрая / Умная)
    const tierRow = document.createElement('div');
    tierRow.className = 'ae-qs-row';
    const tierLbl = document.createElement('span');
    tierLbl.className = 'ae-qs-label';
    tierLbl.textContent = 'Режим работы';
    const tierSeg = document.createElement('div');
    tierSeg.className = 'ae-seg-group';
    tierSeg.setAttribute('role', 'group');
    tierSeg.setAttribute('aria-label', 'Режим работы Nox AI');
    const tierBtns = new Map();
    for (const [id, text] of [['fast', 'Быстрая'], ['smart', 'Умная']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ae-seg-btn';
      b.textContent = text;
      b.dataset.tier = id;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', async () => {
        if (typeof store.setTier === 'function') store.setTier(id);
        if (bridge && bridge.has('setSetting')) {
          try { await bridge.call('setSetting', 'tier', id); } catch { /* ignore */ }
        }
      });
      tierBtns.set(id, b);
      tierSeg.append(b);
    }
    tierRow.append(tierLbl, tierSeg);
    aiSec.append(tierRow);

    // Панель сферы
    const stageRow = document.createElement('div');
    stageRow.className = 'ae-qs-row';
    const stageText = document.createElement('div');
    stageText.className = 'ae-qs-label-col';
    const stageLbl = document.createElement('span');
    stageLbl.className = 'ae-qs-label';
    stageLbl.textContent = 'Панель сферы';
    const stageSub = document.createElement('span');
    stageSub.className = 'ae-qs-meta';
    stageSub.textContent = 'Справа от чата';
    stageText.append(stageLbl, stageSub);
    const stageBtn = document.createElement('button');
    stageBtn.type = 'button';
    stageBtn.id = 'aeStageToggle';
    stageBtn.className = 'ae-qs-switch';
    stageBtn.setAttribute('role', 'switch');
    stageBtn.setAttribute('aria-checked', 'true');
    stageBtn.setAttribute('aria-expanded', 'true');
    stageBtn.setAttribute('aria-label', 'Панель сферы');
    if (orbStageId) stageBtn.setAttribute('aria-controls', orbStageId);
    stageBtn.addEventListener('click', () => {
      if (typeof onToggleStage === 'function') onToggleStage();
    });
    stageRow.append(stageText, stageBtn);
    aiSec.append(stageRow);

    // ── Секция 2: Звук и окно ───────────────────────────────────
    const soundSec = makeSection('Звук и окно');

    function quickToggle(label, onChange) {
      const row = document.createElement('label');
      row.className = 'ae-qs-row ae-quick-field';
      const txt = document.createElement('span');
      txt.className = 'ae-qs-label';
      txt.textContent = label;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'ae-checkbox';
      input.setAttribute('role', 'switch');
      input.addEventListener('change', () => onChange(input.checked));
      row.append(txt, input);
      soundSec.append(row);
      return input;
    }
    const quiet = quickToggle('Тихий режим', (v) => store.setSetting('quiet', v));
    const named = quickToggle('Автовключение микрофона', (v) => store.setSetting('alwaysListen', v));
    const pinned = quickToggle('Поверх других окон', (v) => store.setSetting('alwaysOnTop', v));

    const volWrap = document.createElement('label');
    volWrap.className = 'ae-qs-slider-row ae-quick-field';
    const volHead = document.createElement('span');
    volHead.className = 'ae-qs-slider-head';
    const volLbl = document.createElement('span');
    volLbl.className = 'ae-qs-label';
    volLbl.textContent = 'Громкость голоса';
    const volVal = document.createElement('span');
    volVal.className = 'ae-qs-val';
    volVal.textContent = '80 %';
    volHead.append(volLbl, volVal);
    const volume = document.createElement('input');
    volume.type = 'range';
    volume.className = 'ae-qs-range';
    volume.min = '0';
    volume.max = '100';
    volume.addEventListener('input', () => { volVal.textContent = `${volume.value} %`; });
    volume.addEventListener('change', () => store.setSetting('voiceVolume', Number(volume.value) / 100));
    volWrap.append(volHead, volume);
    soundSec.append(volWrap);

    // ── Секция 3: Оформление ────────────────────────────────────
    const lookSec = makeSection('Оформление');

    const themeRow = document.createElement('div');
    themeRow.className = 'ae-qs-row';
    const themeSwatches = document.createElement('div');
    themeSwatches.className = 'ae-qs-swatches';
    themeSwatches.setAttribute('role', 'group');
    themeSwatches.setAttribute('aria-label', 'Быстрый выбор темы');
    const swatchBtns = [];
    for (const qt of QUICK_THEMES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ae-qs-swatch';
      b.dataset.themeId = qt.id;
      b.title = qt.name;
      b.setAttribute('aria-label', `Тема ${qt.name}`);
      b.setAttribute('aria-pressed', 'false');
      b.style.background = qt.bg;
      const dot = document.createElement('i');
      dot.style.background = qt.hue;
      b.append(dot);
      b.addEventListener('click', () => {
        try {
          if (window.NoxAetherBoot) localStorage.setItem(window.NoxAetherBoot.THEME_CHOSEN_KEY, '1');
          localStorage.setItem('jarvis.theme', JSON.stringify(qt.id));
        } catch { /* ignore */ }
        theme.apply(qt.id);
        document.dispatchEvent(new Event('jarvis:themechange'));
        syncQuickLook();
      });
      swatchBtns.push(b);
      themeSwatches.append(b);
    }
    const moreThemesBtn = document.createElement('button');
    moreThemesBtn.type = 'button';
    moreThemesBtn.className = 'ae-qs-link';
    moreThemesBtn.textContent = 'Все темы →';
    moreThemesBtn.addEventListener('click', () => {
      closeMenus();
      if (typeof onOpenSettings === 'function') onOpenSettings('appearance');
      else store.setRoute('settings');
    });
    themeRow.append(themeSwatches, moreThemesBtn);
    lookSec.append(themeRow);

    // Размытие панелей — сегментированный переключатель
    const blurRow = document.createElement('div');
    blurRow.className = 'ae-qs-col-field';
    const blurLbl = document.createElement('span');
    blurLbl.className = 'ae-qs-label';
    blurLbl.textContent = 'Размытие панелей';
    const blurSeg = document.createElement('div');
    blurSeg.className = 'ae-seg-group ae-seg-full';
    blurSeg.setAttribute('role', 'group');
    blurSeg.setAttribute('aria-label', 'Размытие панелей');
    const blurBtns = new Map();
    for (const [id, [text]] of Object.entries(theme.BLURS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ae-seg-btn';
      b.textContent = id === 'off' ? 'Нет' : (id === 'm' ? 'По теме' : text);
      b.dataset.val = id;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        theme.setLook({ blur: id });
        syncQuickLook();
      });
      blurBtns.set(id, b);
      blurSeg.append(b);
    }
    blurRow.append(blurLbl, blurSeg);
    lookSec.append(blurRow);

    // Прозрачность окна — ползунок с %
    const alphaWrap = document.createElement('label');
    alphaWrap.className = 'ae-qs-slider-row ae-quick-field';
    const alphaHead = document.createElement('span');
    alphaHead.className = 'ae-qs-slider-head';
    const alphaLbl = document.createElement('span');
    alphaLbl.className = 'ae-qs-label';
    alphaLbl.textContent = 'Прозрачность окна';
    const alphaVal = document.createElement('span');
    alphaVal.className = 'ae-qs-val';
    alphaVal.textContent = '0 %';
    alphaHead.append(alphaLbl, alphaVal);
    const alpha = document.createElement('input');
    alpha.type = 'range';
    alpha.className = 'ae-qs-range';
    alpha.min = '0';
    alpha.max = '60';
    alpha.step = '5';
    alpha.addEventListener('input', () => {
      const v = String(alpha.value);
      alphaVal.textContent = v === '0' ? '0 %' : `${v} %`;
      theme.setLook({ winAlpha: v });
    });
    alphaWrap.append(alphaHead, alpha);
    lookSec.append(alphaWrap);

    function syncQuickLook() {
      const look = theme.getLook();
      const curTheme = document.documentElement.dataset.theme || 'dark';
      for (const b of swatchBtns) {
        const active = b.dataset.themeId === curTheme;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      for (const [id, b] of blurBtns.entries()) {
        const active = id === look.blur;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      if (document.activeElement !== alpha) {
        alpha.value = String(look.winAlpha || '0');
        alphaVal.textContent = `${alpha.value} %`;
      }
    }

    quickWrap.append(quickBtn, quick);
    quickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = quick.hidden;
      closeMenus();
      if (!open) return;
      syncQuickLook();
      quick.hidden = false;
      quickBtn.setAttribute('aria-expanded', 'true');
      aiModalBtn.focus();
    });
    quick.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeMenus();
      quickBtn.focus();
    });

    // Кнопки управления безрамочным окном Windows
    const winControls = document.createElement('div');
    winControls.className = 'ae-win-controls';
    const winSpecs = [
      { act: 'minimize', ic: 'minus', title: 'Свернуть окно' },
      { act: 'maximize', ic: 'square', title: 'Развернуть окно' },
      { act: 'close', ic: 'x', title: 'Закрыть окно', danger: true },
    ];
    for (const ws of winSpecs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = ws.danger ? 'ae-win-btn is-close' : 'ae-win-btn';
      b.title = ws.title;
      b.setAttribute('aria-label', ws.title);
      b.append(icon(ws.ic));
      b.addEventListener('click', () => bridge.call('windowControl', ws.act).catch(() => {}));
      winControls.append(b);
    }

    right.append(attentionBtn, modeWrap, quickWrap, winControls);
    header.append(logoBtn, nav, right);

    function closeMenus() {
      quick.hidden = true;
      quickBtn.setAttribute('aria-expanded', 'false');
      modeMenu.hidden = true;
      modeBtn.setAttribute('aria-expanded', 'false');
    }

    function focusableTarget(target) {
      return Boolean(target && target.closest
        && target.closest('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'));
    }

    // Клик мимо поповера закрывает его. Если фокус был внутри, а кликнули в пустое место,
    // возвращаем фокус на кнопку, иначе он потерялся бы на body.
    document.addEventListener('click', (e) => {
      if (quickWrap.contains(e.target) || modeWrap.contains(e.target)) return;
      const quickHadFocus = quick.contains(document.activeElement);
      const modeHadFocus = modeMenu.contains(document.activeElement);
      const quickWasOpen = !quick.hidden;
      const modeWasOpen = !modeMenu.hidden;
      if (!quickWasOpen && !modeWasOpen) return;
      closeMenus();
      if (focusableTarget(e.target)) return;
      if (modeHadFocus && modeWasOpen) modeBtn.focus();
      else if (quickHadFocus && quickWasOpen) quickBtn.focus();
    });

    // Уход фокуса из поповера закрывает его — поповеры не модальные.
    document.addEventListener('focusin', (e) => {
      if (!quick.hidden && !quickWrap.contains(e.target)) closeMenus();
      else if (!modeMenu.hidden && !modeWrap.contains(e.target)) closeMenus();
    });

    // Esc в поповере шапки закрывает его и не доходит до глобального «стоп хода».
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (quick.hidden && modeMenu.hidden) return;
      e.preventDefault();
      e.stopPropagation();
      const quickWasOpen = !quick.hidden;
      closeMenus();
      (quickWasOpen ? quickBtn : modeBtn).focus();
    }, true);

    function render(st) {
      for (const item of NAV_ITEMS) {
        const btn = tabBtns.get(item.id);
        const active = st.route === item.id;
        btn.setAttribute('aria-selected', String(active));
        btn.classList.toggle('is-active', active);
        // Roving tabindex: в обходе Tab остаётся только выбранная вкладка.
        btn.tabIndex = active ? 0 : -1;
      }

      quiet.checked = Boolean(st.settings.quiet);
      named.checked = Boolean(st.settings.alwaysListen);
      pinned.checked = Boolean(st.settings.alwaysOnTop);
      if (document.activeElement !== volume) {
        const volPct = Math.round((st.settings.voiceVolume ?? 0.8) * 100);
        volume.value = String(volPct);
        volVal.textContent = `${volPct} %`;
      }

      const tier = st.tier === 'smart' ? 'smart' : 'fast';
      const tierText = tier === 'smart' ? 'Умная' : 'Быстрая';
      const signedIn = Boolean(st.account && st.account.signedIn);
      aiCardSub.textContent = signedIn ? `Аккаунт Nox · ${tierText}` : `Подключено · ${tierText}`;
      const aiOpen = Boolean(aiModal && typeof aiModal.isOpen === 'function' && aiModal.isOpen());
      aiModalBtn.setAttribute('aria-expanded', String(aiOpen));
      aiModalBtn.classList.toggle('is-active', aiOpen);
      for (const [id, b] of tierBtns.entries()) {
        const active = id === tier;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }

      const stageVisible = typeof getStageVisible === 'function' ? Boolean(getStageVisible()) : true;
      const stageState = typeof store.getOrbEffectiveState === 'function' ? store.getOrbEffectiveState() : 'idle';
      const stageStatus = window.NoxAetherOrbStage && window.NoxAetherOrbStage.STATE_LABELS
        ? window.NoxAetherOrbStage.STATE_LABELS[stageState] : '';
      stageBtn.dataset.state = stageState;
      stageBtn.classList.toggle('is-on', stageVisible);
      stageBtn.setAttribute('aria-checked', String(stageVisible));
      stageBtn.setAttribute('aria-expanded', String(stageVisible));
      stageSub.textContent = stageVisible
        ? (stageStatus ? `Показана · ${stageStatus}` : 'Показана рядом с чатом')
        : 'Скрыта';
      if (!quick.hidden) syncQuickLook();

      const mode = st.mode || 'ask';
      const curMode = MODE_INFO.find((m) => m.id === mode) || MODE_INFO[0];
      modeLabel.textContent = curMode.label;
      modeBtn.dataset.mode = mode;
      modeBtn.title = `Режим доступа: ${curMode.label} — ${curMode.desc}`;
      modeBtn.setAttribute('aria-label', modeBtn.title);
      for (const [id, opt] of modeBtns.entries()) {
        const checked = id === mode;
        opt.setAttribute('aria-checked', String(checked));
        opt.classList.toggle('is-active', checked);
      }

      // Сдержанный индикатор внимания показывается только если ждут подтверждения вне вкладки «Чат»
      const urgentCount = (st.approvals.queue ? st.approvals.queue.length : 0);
      if (urgentCount > 0 && st.route !== 'chat') {
        attentionBtn.hidden = false;
        attentionBtn.textContent = `Ждёт решения: ${urgentCount}`;
        attentionBtn.setAttribute('aria-label', `Ждут решения запросы: ${urgentCount}. Открыть чат`);
      } else {
        attentionBtn.hidden = true;
      }
    }

    return { el: header, render, closeMenus };
  }

  window.NoxAetherTopbar = { createTopbar, NAV_ITEMS, MODE_INFO };
})();
