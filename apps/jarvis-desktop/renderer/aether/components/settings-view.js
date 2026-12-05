/* Раздел «Настройки» и «Мастерская Nox» Nox Aether:
 * - поиск по всем категориям и отдельные страницы сферы, окна, оформления, доступа и голоса;
 * - единая «Библиотека сфер» (сохраняет обе существующие системы NoxOrb и JarvisOrb и все их варианты без визуальных правок);
 * - независимые настройки для каждой сферы, пресеты и сброс без потери параметров при переключении;
 * - шрифт подписи «The Nox» (IBM Plex Serif, Times New Roman, Georgia, Sitka), сетка превью всех тем,
 *   восемь новых палитр Nox, вложенные гарнитуры (Manrope, Unbounded, Source Serif 4, JetBrains Mono),
 *   акцент, свой фон, 9 эффектов и «Сбросить оформление»;
 * - оболочка одна (Aether): переключателя на прошлый вид в интерфейсе нет. */
(() => {
  'use strict';

  const QUICK_HOTKEY_PRESETS = ['Ctrl+Alt+Space', 'Alt+Space', 'Ctrl+Shift+Space'];

  const THEME_LABELS = {
    dark: 'Тёмная (Nox)',
    light: 'Светлая',
    cobalt: 'Кобальт',
    neon: 'Неон',
    moonlight: 'Лунный свет',
    obsidian: 'Обсидиан',
    terracotta: 'Терракота',
    forest: 'Хвоя',
    slate: 'Сланец',
    velvet: 'Бордо',
    amber: 'Янтарь',
    nord: 'Фьорд',
    'neon-noir': 'Неон-нуар',
    ocean: 'Океан',
    espresso: 'Эспрессо',
    plum: 'Слива',
    moss: 'Мох',
    liquid: 'Жидкое стекло',
    midnight: 'Полночь',
    dusk: 'Сумерки',
    oled: 'Глубокая чёрная',
    gradient: 'Индиго',
    paper: 'Бумага',
    ceramic: 'Керамика',
    sage: 'Шалфей',
    'graphite-day': 'Графит, день',
    snow: 'Снег',
    linen: 'Лён',
    lavender: 'Лаванда',
    sky: 'Небо',
    'rose-day': 'Пыльная роза',
    frost: 'Матовое стекло',
    system: 'Как в системе',
  };

  // Короткая понятная характеристика настроения и палитры каждой темы.
  const THEME_MOODS = {
    dark: 'Тёмно-синяя · фирменная',
    light: 'Светлая · чистая',
    cobalt: 'Насыщенный синий · контраст',
    neon: 'Ночная · яркий пурпур',
    moonlight: 'Лунное стекло · прохладная',
    obsidian: 'Графит · строгий минимал',
    terracotta: 'Тёплая глина · мягкий акцент',
    forest: 'Глубокий хвойный · изумруд',
    slate: 'Холодный камень · голубой',
    velvet: 'Винный бархат · розовый',
    amber: 'Тёплый янтарь · вечерний',
    nord: 'Северный фьорд · бирюза',
    'neon-noir': 'Тёмный нуар · лайм',
    ocean: 'Глубокий океан · лазурь',
    espresso: 'Тёплый кофе · карамель',
    plum: 'Глубокая слива · сирень',
    moss: 'Лесной мох · оливковый',
    liquid: 'Прозрачное стекло · лёд',
    midnight: 'Ночное небо · сапфир',
    dusk: 'Закатные сумерки · роза',
    oled: 'Чистый чёрный · бирюза',
    gradient: 'Ночной индиго · мягкий свет',
    paper: 'Тёплая бумага · книжная',
    ceramic: 'Матовая керамика · терракота',
    sage: 'Нежный шалфей · зелень',
    'graphite-day': 'Дневной графит · строгий',
    snow: 'Снежная · свежий голубой',
    linen: 'Тёплый лён · спокойная',
    lavender: 'Светлая лаванда · фиолет',
    sky: 'Ясное небо · воздушная',
    'rose-day': 'Пыльная роза · мягкая',
    frost: 'Светлое стекло · прохлада',
  };

  // Готовые стили оформления в один клик (тема, акцент, шрифты, поверхность и сфера).
  const STYLE_PRESETS = [
    {
      id: 'studio',
      name: 'Тихая студия',
      desc: 'Обсидиан · Inter + Plex · Астролябия',
      swatch: ['#111214', '#1A1C20', '#7FA8FF'],
      theme: 'obsidian',
      accent: 'theme',
      look: { ui: 'inter', head: 'plex', reply: 'ui', mono: 'jetbrains', round: 'm', blur: 'm', panel: 'm', fx: 'theme', winAlpha: '0' },
      orbId: 'aether:astrolabe',
      orbColor: 'theme',
    },
    {
      id: 'cabinet',
      name: 'Тёплый кабинет',
      desc: 'Эспрессо · Source Serif · Горизонт',
      swatch: ['#171210', '#2B231F', '#EBC6A4'],
      theme: 'espresso',
      accent: 'theme',
      look: { ui: 'manrope', head: 'source', reply: 'ui', mono: 'jetbrains', round: 'l', blur: 'm', panel: 'm', fx: 'off', winAlpha: '0' },
      orbId: 'aether:horizon',
      orbColor: 'gold',
    },
    {
      id: 'classic-nox',
      name: 'Классика Nox',
      desc: 'Тёмная · Стекло · Сетка Nox',
      swatch: ['#0B1429', '#172552', '#2559E8'],
      theme: 'dark',
      accent: 'theme',
      look: { ui: 'theme', head: 'theme', reply: 'theme', mono: 'theme', round: 'm', blur: 'l', panel: 'm', fx: 'theme', winAlpha: '0' },
      orbId: 'nox:wire',
      orbColor: 'theme',
    },
    {
      id: 'day-paper',
      name: 'Светлая бумага',
      desc: 'Бумага · Книжный шрифт · Диафрагма',
      swatch: ['#F4F1EA', '#FAF8F3', '#9A4420'],
      theme: 'paper',
      accent: 'theme',
      look: { ui: 'book', head: 'source', reply: 'head', mono: 'system', round: 'm', blur: 'm', panel: 'm', fx: 'off', winAlpha: '0' },
      orbId: 'aether:aperture',
      orbColor: 'theme',
    },
    {
      id: 'scandi',
      name: 'Скандинавский',
      desc: 'Фьорд · Rubik · Ртуть',
      swatch: ['#131820', '#202835', '#88C0D0'],
      theme: 'nord',
      accent: 'theme',
      look: { ui: 'rubik', head: 'ui', reply: 'ui', mono: 'jetbrains', round: 'm', blur: 'm', panel: 'l', fx: 'off', winAlpha: '0' },
      orbId: 'aether:mercury',
      orbColor: 'silver',
    },
    {
      id: 'lavender-day',
      name: 'Лавандовый день',
      desc: 'Лаванда · Inter + Plex · Ртуть',
      swatch: ['#F1EEF7', '#FAF9FD', '#5D3AA3'],
      theme: 'lavender',
      accent: 'theme',
      look: { ui: 'inter', head: 'plex', reply: 'ui', mono: 'jetbrains', round: 'l', blur: 'm', panel: 'm', fx: 'off', artBg: 'none', winAlpha: '0' },
      orbId: 'aether:mercury',
      orbColor: 'theme',
    },
    {
      id: 'liquid-glass',
      name: 'Жидкое стекло',
      desc: 'Жидкое стекло · Сияние · Горизонт',
      swatch: ['#09111B', '#17263B', '#6FD4FF'],
      theme: 'liquid',
      accent: 'theme',
      look: { ui: 'inter', head: 'manrope', reply: 'ui', mono: 'jetbrains', round: 'l', blur: 'l', panel: 'm', fx: 'off', artBg: 'aurora', winAlpha: '10' },
      orbId: 'aether:horizon',
      orbColor: 'theme',
    },
    {
      id: 'frost-day',
      name: 'Матовый день',
      desc: 'Матовое стекло · Лёгкий воздух',
      swatch: ['#EBF1F6', '#F7FAFC', '#125B7A'],
      theme: 'frost',
      accent: 'theme',
      look: { ui: 'inter', head: 'manrope', reply: 'ui', mono: 'jetbrains', round: 'l', blur: 'l', panel: 'xl', fx: 'off', artBg: 'none', winAlpha: '0' },
      orbId: 'aether:aperture',
      orbColor: 'theme',
    },
    {
      id: 'night-oled',
      name: 'Ночной OLED',
      desc: 'Глубокая чёрная · Строгий контраст',
      swatch: ['#050507', '#0D0E12', '#58D9E8'],
      theme: 'oled',
      accent: 'theme',
      look: { ui: 'inter', head: 'ui', reply: 'ui', mono: 'jetbrains', round: 'm', blur: 'off', panel: 's', fx: 'off', artBg: 'none', winAlpha: '0' },
      orbId: 'nox:wire',
      orbColor: 'theme',
    },
  ];

  const CUSTOM_STYLES_KEY = 'aether.customStyles';
  function loadCustomStyles() {
    try {
      const raw = JSON.parse(localStorage.getItem(CUSTOM_STYLES_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter((item) => item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string');
    } catch { return []; }
  }
  function saveCustomStyles(list) {
    try { localStorage.setItem(CUSTOM_STYLES_KEY, JSON.stringify((list || []).slice(0, 24))); } catch { /* ignore */ }
  }

  // Преобразования HSV ↔ RGB ↔ HEX для 2D-пикера «Свой цвет».
  function hsvToRgb(h, s, v) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0; let g = 0; let b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function rgbToHsv(r, g, b) {
    const rn = r / 255; const gn = g / 255; const bn = b / 255;
    const max = Math.max(rn, gn, bn); const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = 60 * (((gn - bn) / d) % 6);
      else if (max === gn) h = 60 * (((bn - rn) / d) + 2);
      else h = 60 * (((rn - gn) / d) + 4);
    }
    if (h < 0) h += 360;
    return [h, max === 0 ? 0 : d / max, max];
  }
  function rgbToHexStr(r, g, b) {
    return '#' + [r, g, b].map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  function hexToRgbArr(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return [125, 180, 255];
    return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  }

  function openCustomColorModal({ initialHex, themeApi, onApply }) {
    const prev = document.getElementById('aeColorPickerBackdrop');
    if (prev) prev.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'aeColorPickerBackdrop';
    backdrop.className = 'ae-cp-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('div');
    dialog.className = 'ae-cp-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Выбор своего цвета акцента');

    const head = document.createElement('div');
    head.className = 'ae-cp-head';
    const title = document.createElement('h3');
    title.textContent = 'Свой цвет акцента';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ae-cp-close';
    closeBtn.setAttribute('aria-label', 'Закрыть выбор цвета');
    closeBtn.textContent = '×';
    head.append(title, closeBtn);

    const [r0, g0, b0] = hexToRgbArr(initialHex || '#7DB4FF');
    let [hue, sat, val] = rgbToHsv(r0, g0, b0);

    // 2D-поле насыщенности и яркости
    const padWrap = document.createElement('div');
    padWrap.className = 'ae-cp-pad-wrap';
    const padCanvas = document.createElement('canvas');
    padCanvas.width = 280;
    padCanvas.height = 172;
    padCanvas.className = 'ae-cp-pad';
    const reticle = document.createElement('span');
    reticle.className = 'ae-cp-reticle';
    padWrap.append(padCanvas, reticle);

    // Полоса оттенка Hue
    const hueWrap = document.createElement('div');
    hueWrap.className = 'ae-cp-hue-wrap';
    const hueRange = document.createElement('input');
    hueRange.type = 'range';
    hueRange.className = 'ae-cp-hue';
    hueRange.min = '0';
    hueRange.max = '360';
    hueRange.value = String(Math.round(hue));
    hueRange.setAttribute('aria-label', 'Оттенок');
    hueWrap.append(hueRange);

    // Предпросмотр, HEX и контраст
    const infoRow = document.createElement('div');
    infoRow.className = 'ae-cp-info';
    const swatch = document.createElement('span');
    swatch.className = 'ae-cp-swatch';
    const hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.className = 'ae-input ae-cp-hex';
    hexInput.maxLength = 7;
    hexInput.spellcheck = false;
    hexInput.setAttribute('aria-label', 'Цвет в формате HEX');
    const contrastNote = document.createElement('span');
    contrastNote.className = 'ae-cp-contrast';
    infoRow.append(swatch, hexInput, contrastNote);

    // Быстрые оттенки
    const quickRow = document.createElement('div');
    quickRow.className = 'ae-cp-quicks';
    const quickColors = ['#F08A5D', '#6EE0A8', '#7DB4FF', '#CCA6FF', '#E8BA68', '#FF86BC', '#4FD6C8', '#BEDF7E', '#EBC6A4', '#D3DAE2'];
    for (const qc of quickColors) {
      const qb = document.createElement('button');
      qb.type = 'button';
      qb.className = 'ae-cp-qdot';
      qb.style.backgroundColor = qc;
      qb.title = qc;
      qb.setAttribute('aria-label', `Оттенок ${qc}`);
      qb.addEventListener('click', () => {
        const [rr, gg, bb] = hexToRgbArr(qc);
        [hue, sat, val] = rgbToHsv(rr, gg, bb);
        hueRange.value = String(Math.round(hue));
        redraw();
      });
      quickRow.append(qb);
    }

    const foot = document.createElement('div');
    foot.className = 'ae-cp-foot';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ae-btn ae-btn-ghost ae-btn-sm';
    cancelBtn.textContent = 'Отмена';
    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'ae-btn ae-btn-primary ae-btn-sm';
    applyBtn.textContent = 'Применить';
    foot.append(cancelBtn, applyBtn);

    dialog.append(head, padWrap, hueWrap, infoRow, quickRow, foot);
    backdrop.append(dialog);
    document.body.append(backdrop);

    const ctx = padCanvas.getContext('2d');
    function drawPad() {
      const w = padCanvas.width; const h = padCanvas.height;
      const [hr, hg, hb] = hsvToRgb(hue, 1, 1);
      ctx.fillStyle = rgbToHexStr(hr, hg, hb);
      ctx.fillRect(0, 0, w, h);
      const wg = ctx.createLinearGradient(0, 0, w, 0);
      wg.addColorStop(0, '#FFFFFF');
      wg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = wg;
      ctx.fillRect(0, 0, w, h);
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, 'rgba(0,0,0,0)');
      bg.addColorStop(1, '#000000');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    }

    function currentHex() {
      const [r, g, b] = hsvToRgb(hue, sat, val);
      return rgbToHexStr(r, g, b);
    }

    function redraw() {
      drawPad();
      reticle.style.left = `${(sat * 100).toFixed(1)}%`;
      reticle.style.top = `${((1 - val) * 100).toFixed(1)}%`;
      const hexStr = currentHex();
      swatch.style.backgroundColor = hexStr;
      if (document.activeElement !== hexInput) hexInput.value = hexStr;
      if (themeApi && typeof themeApi.contrast === 'function') {
        const cs = getComputedStyle(document.documentElement);
        const surf = cs.getPropertyValue('--surface').trim();
        const surfRgb = /^#[0-9a-f]{6}$/i.test(surf) ? hexToRgbArr(surf) : [20, 24, 34];
        const ratio = themeApi.contrast(hexToRgbArr(hexStr), surfRgb);
        contrastNote.textContent = ratio >= 4.5
          ? `Контраст ${ratio.toFixed(1)}:1`
          : `Контраст ${ratio.toFixed(1)}:1 · подстроится`;
      }
    }

    function pickFromEvent(ev) {
      const rect = padCanvas.getBoundingClientRect();
      sat = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      val = Math.max(0, Math.min(1, 1 - (ev.clientY - rect.top) / rect.height));
      redraw();
    }
    let dragging = false;
    padCanvas.addEventListener('pointerdown', (ev) => {
      dragging = true;
      padCanvas.setPointerCapture(ev.pointerId);
      pickFromEvent(ev);
    });
    padCanvas.addEventListener('pointermove', (ev) => { if (dragging) pickFromEvent(ev); });
    padCanvas.addEventListener('pointerup', () => { dragging = false; });
    hueRange.addEventListener('input', () => { hue = Number(hueRange.value); redraw(); });
    hexInput.addEventListener('input', () => {
      const norm = themeApi ? themeApi.normHex(hexInput.value) : null;
      if (!norm) return;
      const [rr, gg, bb] = hexToRgbArr(norm);
      [hue, sat, val] = rgbToHsv(rr, gg, bb);
      hueRange.value = String(Math.round(hue));
      redraw();
    });

    const lastFocus = document.activeElement;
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
    cancelBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    applyBtn.addEventListener('click', () => {
      if (typeof onApply === 'function') onApply(currentHex());
      close();
    });

    redraw();
    hexInput.focus();
  }

  const ORB_MINI_SHAPES = {
    nox: '<circle cx="12" cy="12" r="7.5" stroke-dasharray="1.5 2.5"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
    wire: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="4" ry="8"/><line x1="4" y1="12" x2="20" y2="12"/>',
    astrolabe: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="8" ry="3.2" transform="rotate(-24 12 12)"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>',
    aperture: '<circle cx="12" cy="12" r="8"/><polygon points="12,6.5 16.8,9.2 16.8,14.8 12,17.5 7.2,14.8 7.2,9.2"/><circle cx="12" cy="12" r="2"/>',
    mercury: '<path d="M12 4.2c4.4 0 7.6 3.1 7.6 7.4 0 4.6-3.3 8.2-7.8 8.2-4.3 0-7.4-3.2-7.4-7.5 0-4.6 3.2-8.1 7.6-8.1Z"/><path d="M8.5 9.2a4.2 4.2 0 0 1 3.6-2.1"/>',
    horizon: '<circle cx="12" cy="12" r="8"/><path d="M5.5 10h13M4.6 12.5c2.2-1.6 4.6 1.6 7.4 0s5.2 1.2 7.4 0M6.2 15h11.6"/>',
    flux: '<circle cx="12" cy="12" r="8"/><path d="M7 15c2.5-5 7.5-5 10 0"/><path d="M8 9c2 3 6 3 8 0"/>',
    membrane: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.8" stroke-dasharray="2 2"/>',
    resonance: '<circle cx="12" cy="12" r="8"/><path d="M5 9.5h14M4.3 12h15.4M5 14.5h14"/>',
    crystal: '<polygon points="12,3.5 19.5,8.5 19.5,15.5 12,20.5 4.5,15.5 4.5,8.5"/><polyline points="12,3.5 12,20.5"/>',
    plasma: '<circle cx="10.5" cy="11" r="4.5"/><circle cx="14.5" cy="13.5" r="3.2"/>',
    comb: '<polygon points="12,4 18.8,8 18.8,16 12,20 5.2,16 5.2,8"/><polygon points="12,8.5 15,10.2 15,13.8 12,15.5 9,13.8 9,10.2"/>',
  };

  function makeOrbMiniIcon(variant) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'ae-orb-mini-ico');
    svg.innerHTML = ORB_MINI_SHAPES[variant] || ORB_MINI_SHAPES.wire;
    return svg;
  }

  function createSettingsView({ store, bridge, onSendPrompt }) {
    const lib = window.NoxOrbLibrary;
    const boot = window.NoxAetherBoot;
    const T = window.JarvisTheme;
    const { icon } = window.NoxAetherIcons;

    const root = document.createElement('section');
    root.className = 'ae-page ae-settings-page';
    root.id = 'aeSettingsView';
    root.hidden = true;
    root.setAttribute('aria-label', 'Настройки');

    let section = 'workshop';
    let searchQuery = '';
    let modelBusy = false;
    let modelMessage;
    const unsubModelProgress = window.jarvis?.onVoiceModelProgress?.((percent) => {
      if (modelMessage?.isConnected) modelMessage.textContent = `Загрузка · ${percent}%`;
    });
    let quickHotkeyState;
    let previewHandle = null;
    let previewOrbId = null;

    const head = document.createElement('div');
    head.className = 'ae-page-head';
    const tw = document.createElement('div');
    const h1 = document.createElement('h1');
    h1.className = 'ae-page-title';
    h1.textContent = 'Настройки';
    tw.append(h1);

    const searchInp = document.createElement('input');
    searchInp.type = 'search';
    searchInp.className = 'ae-input ae-search-wide';
    searchInp.placeholder = 'Поиск';
    searchInp.setAttribute('aria-label', 'Поиск в настройках');
    const searchWrap = document.createElement('label');
    searchWrap.className = 'ae-page-search';
    searchWrap.append(icon('search'), searchInp);
    searchInp.addEventListener('input', () => {
      searchQuery = searchInp.value.trim().toLowerCase();
      render(store.state);
    });
    head.append(tw);

    const tabs = document.createElement('nav');
    tabs.className = 'ae-settings-nav';
    tabs.setAttribute('aria-label', 'Разделы настроек');
    tabs.append(searchWrap);
    const SEC_DEFS = [
      ['workshop', 'Сфера', 'orb'],
      ['window', 'Окно и чат', 'panelLeft'],
      ['appearance', 'Оформление', 'palette'],
      ['general', 'Основные и доступ', 'settings'],
      ['memory', 'Память и планы', 'file'],
      ['voice', 'Голосовой ввод', 'mic'],
      ['speech', 'Озвучка', 'volume'],
    ];
    const tabBtns = new Map();
    for (const [id, label, glyph] of SEC_DEFS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ae-settings-nav-btn';
      b.dataset.section = id;
      b.append(icon(glyph), label);
      b.addEventListener('click', () => {
        section = id;
        clearSearch();
        root.scrollTop = 0;
        render(store.state);
      });
      tabs.append(b);
      tabBtns.set(id, b);
    }

    const body = document.createElement('div');
    body.className = 'ae-settings-body';

    const layout = document.createElement('div');
    layout.className = 'ae-settings-layout';
    layout.append(tabs, body);
    root.append(head, layout);

    function clearSearch() {
      searchInp.value = '';
      searchQuery = '';
    }

    function updateWorkshop(patch) {
      if (!boot) return;
      const next = { ...boot.readWorkshop(), ...patch };
      try { localStorage.setItem(boot.WORKSHOP_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      boot.applyWorkshopToDom(next);
      store.notify(true);
    }

    function destroyPreview() {
      if (previewHandle) {
        previewHandle.destroy();
        previewHandle = null;
        previewOrbId = null;
      }
    }

    // Синхронизируем предпросмотр в Мастерской при изменениях, не перестраивая форму при плавном перетаскивании ползунков
    let lastSig = '';
    const unsubLib = lib ? lib.subscribe((snap) => {
      if (root.hidden || (!searchQuery && section !== 'workshop')) return;
      const activeInput = document.activeElement;
      const isSliderActive = Boolean(activeInput && root.contains(activeInput) && activeInput.tagName === 'INPUT' && activeInput.type === 'range');
      const isOrbMotionActive = () => (
        document.documentElement.dataset.animations !== 'off'
        && document.documentElement.dataset.motion !== 'off'
      );
      if (((previewHandle && previewOrbId === snap.activeId) || isSliderActive) && !snap.activeSettings.presetId) {
        if (previewHandle) {
          previewHandle.applySettings(snap.activeSettings, isOrbMotionActive());
        }
        const cards = root.querySelectorAll('.ae-orb-choice');
        for (const c of cards) {
          const isAct = c.id === `aeOrbCard_${snap.activeId.replace(':', '_')}`;
          c.classList.toggle('is-active', isAct);
          c.setAttribute('aria-pressed', String(isAct));
        }
        const presets = root.querySelectorAll('.ae-preset-row .ae-subtab');
        for (const p of presets) {
          p.classList.remove('is-active');
          p.setAttribute('aria-pressed', 'false');
        }
      } else {
        lastSig = '';
        renderBody();
      }
    }) : () => {};

    function matchesSearch(title, desc = '') {
      if (!searchQuery) return true;
      const normalize = (text) => text.toLowerCase().replaceAll('ё', 'е');
      const haystack = normalize(`${title} ${desc}`);
      return normalize(searchQuery).split(/\s+/).every((word) => haystack.includes(word));
    }

    function makePanel(title, desc = '', onReset = null) {
      const panel = document.createElement('div');
      panel.className = 'ae-panel ae-settings-group';
      if (typeof onReset === 'function') {
        const head = document.createElement('div');
        head.className = 'ae-panel-head-row';
        const th = document.createElement('h2');
        th.textContent = title;
        const rst = document.createElement('button');
        rst.type = 'button';
        rst.className = 'ae-panel-reset-btn';
        rst.title = `Сбросить «${title}»`;
        rst.setAttribute('aria-label', `Сбросить раздел «${title}»`);
        rst.textContent = '↺';
        rst.addEventListener('click', onReset);
        head.append(th, rst);
        panel.append(head);
      } else {
        const th = document.createElement('h2');
        th.textContent = title;
        panel.append(th);
      }
      if (desc) {
        const dp = document.createElement('p');
        dp.className = 'ae-muted';
        dp.textContent = desc;
        panel.append(dp);
      }
      return panel;
    }

    function makeToggleRow(title, hint, checked, onChange) {
      const row = document.createElement('label');
      row.className = 'ae-set-row';
      const txt = document.createElement('div');
      txt.className = 'ae-set-text';
      const nm = document.createElement('strong');
      nm.textContent = title;
      txt.append(nm);
      if (hint) {
        const h = document.createElement('span');
        h.className = 'ae-item-meta';
        h.textContent = hint;
        txt.append(h);
      }
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.className = 'ae-checkbox';
      inp.setAttribute('role', 'switch');
      inp.checked = Boolean(checked);
      inp.addEventListener('change', () => onChange(inp.checked));
      row.append(txt, inp);
      return row;
    }

    function renderWorkshop(group) {
      const wrap = document.createElement('div');
      wrap.className = 'ae-stack';

      // ── 1. Библиотека сфер + Живой предпросмотр ────────────────
      if ((group === 'workshop' || searchQuery) && lib && matchesSearch(
        'Сфера Библиотека сфер вариант пресет Nox Jarvis Контур Точечный Ядро Диафрагма масштаб движение реакция на голос прозрачность ореол свечение скорость плотность',
        lib.getSnapshot().orbs.map((orb) => orb.name).join(' ')
      )) {
        const snap = lib.getSnapshot();
        const activeSpec = snap.activeSpec;
        const activeCfg = snap.activeSettings;

        const panel = makePanel('Библиотека сфер');
        panel.classList.add('ae-workshop-orbs');

        const split = document.createElement('div');
        split.className = 'ae-orb-workshop-split';

        // Живой стенд текущей сферы
        const previewCard = document.createElement('div');
        previewCard.className = 'ae-orb-preview-card';
        const pStage = document.createElement('div');
        pStage.className = 'ae-orb-preview-stage';
        const pCanvas = document.createElement('canvas');
        pCanvas.className = 'ae-orb-preview-canvas';
        pCanvas.style.opacity = String(Number.isFinite(Number(activeCfg.opacity)) ? activeCfg.opacity : 1);
        pStage.append(pCanvas);

        const pCaption = document.createElement('div');
        pCaption.className = 'ae-orb-preview-cap';
        const pSig = document.createElement('div');
        pSig.className = 'ae-orb-signature';
        pSig.textContent = 'The Nox';
        const pSys = document.createElement('div');
        pSys.className = 'ae-item-meta';
        pSys.textContent = `${activeSpec.name} · ${activeSpec.systemLabel}`;

        const testOrbBtn = document.createElement('button');
        testOrbBtn.type = 'button';
        testOrbBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs ae-orb-test-btn';
        testOrbBtn.textContent = 'Проверить отклик';
        let previewTestTimer = 0;
        testOrbBtn.addEventListener('click', () => {
          if (!previewHandle) return;
          clearTimeout(previewTestTimer);
          previewHandle.setState('listening');
          previewHandle.setVoice(0.85);
          previewHandle.pulse(0.95);
          previewTestTimer = setTimeout(() => {
            if (!previewHandle) return;
            previewHandle.setVoice(0.2);
            previewHandle.setState('thinking');
            previewTestTimer = setTimeout(() => {
              if (!previewHandle) return;
              previewHandle.setVoice(0);
              previewHandle.setState('idle');
            }, 900);
          }, 900);
        });
        pCaption.append(pSig, pSys, testOrbBtn);

        previewCard.append(pStage, pCaption);

        requestAnimationFrame(() => {
          if (root.hidden || !pCanvas.isConnected) return;
          destroyPreview();
          previewOrbId = snap.activeId;
          previewHandle = lib.mount(pCanvas, snap.activeId, {
            globalAnimated: document.documentElement.dataset.animations !== 'off'
              && document.documentElement.dataset.motion !== 'off',
            state: 'idle',
            stageEl: pStage,
          });
        });

        // Правая колонка: карточки выбора + цвет сферы + пресеты + параметры выбранной сферы
        const rightCol = document.createElement('div');
        rightCol.className = 'ae-orb-controls-col';

        // Группировка по системам без путаницы
        const bySys = new Map();
        for (const orb of snap.orbs) {
          const g = orb.systemLabel || 'Другие';
          if (!bySys.has(g)) bySys.set(g, []);
          bySys.get(g).push(orb);
        }

        for (const [sysName, orbs] of bySys.entries()) {
          const gHead = document.createElement('div');
          gHead.className = 'ae-group-label';
          gHead.textContent = sysName;
          const cardsRow = document.createElement('div');
          cardsRow.className = 'ae-orb-cards-grid';
          cardsRow.dataset.count = String(orbs.length);
          for (const o of orbs) {
            const c = document.createElement('button');
            c.type = 'button';
            c.id = `aeOrbCard_${o.id.replace(':', '_')}`;
            c.className = o.id === snap.activeId ? 'ae-orb-choice is-active' : 'ae-orb-choice';
            c.setAttribute('aria-pressed', String(o.id === snap.activeId));
            const headLine = document.createElement('span');
            headLine.className = 'ae-orb-choice-head';
            const nm = document.createElement('strong');
            nm.textContent = o.name;
            headLine.append(makeOrbMiniIcon(o.variant), nm);
            const ds = document.createElement('span');
            ds.className = 'ae-orb-choice-desc';
            ds.textContent = o.subtitle || o.desc || '';
            c.append(headLine, ds);
            c.addEventListener('click', () => lib.setActive(o.id));
            cardsRow.append(c);
          }
          rightCol.append(gHead, cardsRow);
        }

        // Цвет сферы (для всех 12 сфер: в тон теме или выбранный материал)
        if (Array.isArray(lib.COLOR_MODES) && typeof lib.setColorMode === 'function') {
          const cmRow = document.createElement('div');
          cmRow.className = 'ae-preset-row ae-orb-color-row';
          const cmLbl = document.createElement('span');
          cmLbl.className = 'ae-group-label';
          cmLbl.textContent = 'Цвет сферы';
          const cmBtns = document.createElement('div');
          cmBtns.className = 'ae-chips-row';
          const curMode = snap.colorMode || 'theme';
          for (const cm of lib.COLOR_MODES) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = curMode === cm.id ? 'ae-subtab ae-orb-color-chip is-active' : 'ae-subtab ae-orb-color-chip';
            b.dataset.colorMode = cm.id;
            b.setAttribute('aria-pressed', String(curMode === cm.id));
            if (cm.swatch) {
              const dot = document.createElement('span');
              dot.className = 'ae-orb-color-dot';
              dot.style.backgroundColor = cm.swatch;
              dot.setAttribute('aria-hidden', 'true');
              b.append(dot);
            }
            b.append(cm.name);
            b.addEventListener('click', () => {
              lib.setColorMode(cm.id);
              for (const sibling of cmBtns.children) {
                const active = sibling.dataset.colorMode === cm.id;
                sibling.classList.toggle('is-active', active);
                sibling.setAttribute('aria-pressed', String(active));
              }
            });
            cmBtns.append(b);
          }
          cmRow.append(cmLbl, cmBtns);
          rightCol.append(cmRow);
        }

        // Пресеты активной сферы
        if (activeSpec.presets && Object.keys(activeSpec.presets).length) {
          const prRow = document.createElement('div');
          prRow.className = 'ae-preset-row';
          const prLbl = document.createElement('span');
          prLbl.className = 'ae-group-label';
          prLbl.textContent = 'Быстрые пресеты сферы:';
          const prBtns = document.createElement('div');
          prBtns.className = 'ae-chips-row';
          for (const [pk, pv] of Object.entries(activeSpec.presets)) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = activeCfg.presetId === pk ? 'ae-subtab is-active' : 'ae-subtab';
            b.textContent = pv.name || pv.label || pk;
            b.addEventListener('click', () => lib.applyPreset(snap.activeId, pk));
            prBtns.append(b);
          }
          const rstB = document.createElement('button');
          rstB.type = 'button';
          rstB.className = 'ae-btn ae-btn-ghost ae-btn-xs';
          rstB.textContent = 'Сбросить эту сферу';
          rstB.addEventListener('click', () => lib.resetOrb(snap.activeId));
          prBtns.append(rstB);
          prRow.append(prLbl, prBtns);
          rightCol.append(prRow);
        }

        // Параметры конкретной сферы
        const fieldsWrap = document.createElement('div');
        fieldsWrap.className = 'ae-orb-fields';
        for (const f of activeSpec.fields || []) {
          const kind = f.kind || f.type;
          if (kind === 'switch' || kind === 'toggle') {
            fieldsWrap.append(makeToggleRow(f.label, '', activeCfg[f.key] !== false, (val) => {
              lib.updateSettings(snap.activeId, { [f.key]: val });
            }));
          } else if (kind === 'range') {
            const row = document.createElement('div');
            row.className = 'ae-range-row';
            const hdr = document.createElement('div');
            hdr.className = 'ae-range-head';
            const lbl = document.createElement('span');
            lbl.textContent = f.label;
            const valEl = document.createElement('span');
            valEl.className = 'ae-range-val';
            valEl.textContent = Number(activeCfg[f.key] ?? f.min).toFixed(2);
            hdr.append(lbl, valEl);
            const rng = document.createElement('input');
            rng.type = 'range';
            rng.setAttribute('aria-label', f.label);
            rng.min = String(f.min);
            rng.max = String(f.max);
            rng.step = String(f.step || 0.05);
            rng.value = String(activeCfg[f.key] ?? f.min);
            rng.addEventListener('input', () => {
              valEl.textContent = Number(rng.value).toFixed(2);
              lib.updateSettings(snap.activeId, { [f.key]: Number(rng.value) });
            });
            row.append(hdr, rng);
            fieldsWrap.append(row);
          }
        }
        rightCol.append(fieldsWrap);

        split.append(previewCard, rightCol);
        panel.append(split);
        wrap.append(panel);
      }

      // ── 2. Подпись «The Nox», композиция и шрифт ────────────────
      if ((group === 'window' || searchQuery) && boot && matchesSearch('Окно чат The Nox подпись шрифт Times New Roman IBM Plex Serif композиция ширина сфера положение плотность свечение панель часы музыка')) {
        const curW = boot.readWorkshop();
        const panel = makePanel('Композиция и подпись «The Nox»', 'Подпись под сферой и распределение пространства чата.');

        const grid = document.createElement('div');
        grid.className = 'ae-workshop-grid';

        const mkSelect = (label, value, options, onChange) => {
          const box = document.createElement('label');
          box.className = 'ae-field';
          const sp = document.createElement('span');
          sp.textContent = label;
          const sel = document.createElement('select');
          sel.className = 'ae-select';
          for (const [k, t] of options) {
            const o = document.createElement('option');
            o.value = k;
            o.textContent = t;
            if (k === value) o.selected = true;
            sel.append(o);
          }
          sel.addEventListener('change', () => onChange(sel.value));
          box.append(sp, sel);
          return box;
        };

        grid.append(
          mkSelect('Шрифт подписи «The Nox»', curW.signatureFont, [
            ['plex', 'IBM Plex Serif (книжный)'],
            ['source', 'Source Serif 4 (редакционный)'],
            ['palatino', 'Palatino Linotype'],
            ['times', 'Классический (Times New Roman)'],
            ['georgia', 'Georgia'],
            ['sitka', 'Sitka'],
            ['manrope', 'Manrope (гротеск)'],
            ['jetbrains', 'JetBrains Mono (технический)'],
          ], (v) => updateWorkshop({ signatureFont: v })),

          mkSelect('Положение сферы в чате', curW.orbPosition, [
            ['right', 'Справа от диалога'],
            ['left', 'Слева от диалога'],
            ['top', 'Компактно сверху'],
            ['hidden', 'Скрыть сферу'],
          ], (v) => updateWorkshop({ orbPosition: v })),

          mkSelect('Панель «Часы и музыка»', curW.dayWidgets === false ? 'off' : 'on', [
            ['on', 'Показывать'],
            ['off', 'Скрыть'],
          ], (v) => updateWorkshop({ dayWidgets: v === 'on' })),

          mkSelect('Ширина колонки чата', curW.chatWidth, [
            ['narrow', 'Сдержанная (узкая)'],
            ['medium', 'Сбалансированная'],
            ['wide', 'Широкая'],
          ], (v) => updateWorkshop({ chatWidth: v })),

          mkSelect('Плотность интерфейса', curW.density, [
            ['calm', 'Спокойная'],
            ['compact', 'Компактная'],
          ], (v) => updateWorkshop({ density: v }))
        );

        const splitRow = document.createElement('div');
        splitRow.className = 'ae-range-row ae-mt-sm';
        const splitHdr = document.createElement('div');
        splitHdr.className = 'ae-range-head';
        const splitLbl = document.createElement('span');
        splitLbl.textContent = 'Ширина сцены сферы';
        const splitVal = document.createElement('span');
        splitVal.className = 'ae-range-val';
        const curSplit = Math.max(260, Math.min(540, Number(curW.orbSplitPx) || 400));
        splitVal.textContent = `${curSplit} px`;
        splitHdr.append(splitLbl, splitVal);
        const splitRng = document.createElement('input');
        splitRng.type = 'range';
        splitRng.min = '260';
        splitRng.max = '540';
        splitRng.step = '10';
        splitRng.value = String(curSplit);
        splitRng.addEventListener('input', () => {
          const px = Number(splitRng.value);
          splitVal.textContent = `${px} px`;
          updateWorkshop({ orbSplitPx: px });
        });
        splitRow.append(splitHdr, splitRng);

        panel.append(
          grid,
          splitRow,
          makeToggleRow(
            'Мягкое свечение вокруг сферы',
            'Лёгкий цветовой ореол сцены в цвет активной темы.',
            curW.accentGlow !== false,
            (v) => updateWorkshop({ accentGlow: v })
          )
        );
        wrap.append(panel);
      }

      // ── 3. Тема, готовые стили, акцент и фон окна ───────────────
      if ((group === 'appearance' || searchQuery) && T && matchesSearch('Оформление Тема палитра стиль пресет цвет акцент HEX фон эффект звёзды дождь снег своя картинка размытие панели прозрачность радиус',
        [...Object.values(THEME_LABELS), ...T.ACCENTS.map((a) => a.name), ...STYLE_PRESETS.map((p) => `${p.name} ${p.desc}`)].join(' '))) {
        // Готовые стили оформления в один клик
        const presetsPanel = makePanel('Готовые стили', 'Меняют тему, шрифты, поверхность и сферу сразу одним нажатием.');
        const presetsGrid = document.createElement('div');
        presetsGrid.className = 'ae-style-presets-grid';
        for (const preset of STYLE_PRESETS) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ae-style-preset-card';
          btn.dataset.stylePreset = preset.id;
          const sw = document.createElement('span');
          sw.className = 'ae-style-preset-swatches';
          sw.setAttribute('aria-hidden', 'true');
          for (const col of preset.swatch) {
            const dot = document.createElement('i');
            dot.style.background = col;
            sw.append(dot);
          }
          const meta = document.createElement('span');
          meta.className = 'ae-style-preset-meta';
          const nm = document.createElement('strong');
          nm.textContent = preset.name;
          const ds = document.createElement('span');
          ds.className = 'ae-style-preset-desc';
          ds.textContent = preset.desc;
          meta.append(nm, ds);
          btn.append(sw, meta);
          btn.addEventListener('click', () => {
            try {
              if (boot) localStorage.setItem(boot.THEME_CHOSEN_KEY, '1');
              localStorage.setItem('jarvis.theme', JSON.stringify(preset.theme));
            } catch { /* ignore */ }
            T.apply(preset.theme);
            T.setAccent(preset.accent);
            T.setLook(preset.look);
            if (lib) {
              if (preset.orbId) lib.setActive(preset.orbId);
              if (preset.orbColor && typeof lib.setColorMode === 'function') lib.setColorMode(preset.orbColor);
            }
            document.dispatchEvent(new Event('jarvis:themechange'));
            store.toast(`Применён стиль «${preset.name}»`, 'ok');
            renderBody();
          });
          presetsGrid.append(btn);
        }
        presetsPanel.append(presetsGrid);
        wrap.append(presetsPanel);

        const panel = makePanel('Темы');

        const themeGrid = document.createElement('label');
        themeGrid.className = 'ae-field';
        const themeSelect = document.createElement('select');
        themeSelect.className = 'ae-select';
        // jarvis.theme хранится как JSON-строка ('"ocean"'): без разбора в списке был бы мусор.
        let curTheme = document.documentElement.dataset.theme || 'dark';
        try {
          const savedTheme = JSON.parse(localStorage.getItem('jarvis.theme'));
          if (typeof savedTheme === 'string') curTheme = savedTheme;
        } catch { /* без хранилища или мусор */ }
        for (const id of T.ALL_IDS) {
          themeSelect.add(new Option(THEME_LABELS[id] || id, id));
        }
        themeSelect.value = T.ALL_IDS.includes(curTheme) ? curTheme : 'dark';
        themeSelect.addEventListener('change', () => applyTheme(themeSelect.value));
        function applyTheme(id) {
          themeSelect.value = id;
          try {
            if (boot) localStorage.setItem(boot.THEME_CHOSEN_KEY, '1');
            // theme-boot.js читает значение через JSON.parse и ждёт строку в кавычках.
            localStorage.setItem('jarvis.theme', JSON.stringify(themeSelect.value));
          } catch { /* без хранилища */ }
          T.apply(themeSelect.value);
          document.dispatchEvent(new Event('jarvis:themechange'));
          syncAppearance();
        }
        themeSelect.id = 'aeThemeSelect';
        themeGrid.append('Все темы', themeSelect);
        // Фильтр галереи тем: Все / Тёмные / Светлые
        const lightSet = new Set(Array.isArray(T.LIGHT_THEMES) ? T.LIGHT_THEMES : ['light', 'snow']);
        const realThemeIds = T.ALL_IDS.filter((id) => id !== 'system');
        const darkCount = realThemeIds.filter((id) => !lightSet.has(id)).length;
        const lightCount = realThemeIds.filter((id) => lightSet.has(id)).length;
        const filterRow = document.createElement('div');
        filterRow.className = 'ae-chips-row ae-theme-filter-row';
        filterRow.setAttribute('role', 'group');
        filterRow.setAttribute('aria-label', 'Фильтр тем');
        let themeFilter = 'all';
        const filterDefs = [
          ['all', `Все (${realThemeIds.length})`],
          ['dark', `Тёмные (${darkCount})`],
          ['light', `Светлые (${lightCount})`],
        ];
        // Сетка превью: каждая тема — мини-карточка с настоящими токенами темы
        // (фон, панель, строка текста и цветная точка акцента). Порядок — как в списке.
        const gallery = document.createElement('div');
        gallery.className = 'ae-theme-gallery';
        gallery.dataset.count = String(realThemeIds.length);
        function applyThemeFilter(next) {
          themeFilter = next;
          for (const chip of filterRow.children) {
            const active = chip.dataset.filter === themeFilter;
            chip.classList.toggle('is-active', active);
            chip.setAttribute('aria-pressed', String(active));
          }
          for (const card of gallery.children) {
            const isLight = lightSet.has(card.dataset.themeId);
            card.hidden = (themeFilter === 'dark' && isLight) || (themeFilter === 'light' && !isLight);
          }
        }
        for (const [fid, flabel] of filterDefs) {
          const fb = document.createElement('button');
          fb.type = 'button';
          fb.className = fid === 'all' ? 'ae-subtab is-active' : 'ae-subtab';
          fb.dataset.filter = fid;
          fb.setAttribute('aria-pressed', String(fid === 'all'));
          fb.textContent = flabel;
          fb.addEventListener('click', () => applyThemeFilter(fid));
          filterRow.append(fb);
        }
        for (const id of realThemeIds) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'ae-theme-card';
          button.dataset.themeId = id;
          button.dataset.scheme = lightSet.has(id) ? 'light' : 'dark';
          button.setAttribute('aria-pressed', 'false');
          button.title = `Тема «${THEME_LABELS[id] || id}» — ${THEME_MOODS[id] || ''}`;
          button.setAttribute('aria-label', `Тема ${THEME_LABELS[id] || id}`);

          // Понятное мини-окно реального интерфейса Nox в цветах этой темы:
          // верхняя строка, левая рейка, сообщение пользователя, ответ Nox и кнопка акцента.
          const sample = document.createElement('span');
          sample.className = 'ae-theme-sample';
          sample.dataset.theme = id;
          sample.setAttribute('aria-hidden', 'true');

          const topbarSample = document.createElement('i');
          topbarSample.className = 'ae-tm-topbar';
          const winDots = document.createElement('i');
          winDots.className = 'ae-tm-win-dots';
          const tabActive = document.createElement('i');
          tabActive.className = 'ae-tm-tab-pill';
          topbarSample.append(winDots, tabActive);

          const rail = document.createElement('i');
          rail.className = 'ae-tm-rail';
          const railDot1 = document.createElement('i');
          railDot1.className = 'ae-tm-rail-dot is-hi';
          const railDot2 = document.createElement('i');
          railDot2.className = 'ae-tm-rail-dot';
          rail.append(railDot1, railDot2);

          const panelSample = document.createElement('i');
          panelSample.className = 'ae-tm-panel';
          const userBubble = document.createElement('i');
          userBubble.className = 'ae-tm-user';
          const line = document.createElement('i');
          line.className = 'ae-tm-line';
          const shortLine = document.createElement('i');
          shortLine.className = 'ae-tm-line ae-tm-short';
          const miniInput = document.createElement('i');
          miniInput.className = 'ae-tm-input';
          panelSample.append(userBubble, line, shortLine, miniInput);

          const dot = document.createElement('i');
          dot.className = 'ae-tm-dot';

          sample.append(topbarSample, rail, panelSample, dot);

          const meta = document.createElement('span');
          meta.className = 'ae-theme-card-meta';
          const headRow = document.createElement('span');
          headRow.className = 'ae-theme-card-row';
          const title = document.createElement('span');
          title.className = 'ae-theme-card-name';
          title.textContent = THEME_LABELS[id] || id;

          const swatches = document.createElement('span');
          swatches.className = 'ae-theme-swatches';
          swatches.dataset.theme = id;
          swatches.setAttribute('aria-hidden', 'true');
          for (const cls of ['is-bg', 'is-surf', 'is-hue']) {
            const sw = document.createElement('i');
            sw.className = `ae-theme-sw ${cls}`;
            swatches.append(sw);
          }
          headRow.append(title, swatches);

          const mood = document.createElement('span');
          mood.className = 'ae-theme-card-mood';
          mood.textContent = THEME_MOODS[id] || (lightSet.has(id) ? 'Светлая палитра' : 'Тёмная палитра');
          meta.append(headRow, mood);

          button.append(sample, meta);
          button.addEventListener('click', () => applyTheme(id));
          gallery.append(button);
        }
        // «Сбросить оформление»: тема «Тёмная (Nox)», шрифты и акцент — как в теме, свой фон снят.
        const resetRow = document.createElement('div');
        resetRow.className = 'ae-head-actions ae-theme-reset-row';
        const resetAppearance = document.createElement('button');
        resetAppearance.type = 'button';
        resetAppearance.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        resetAppearance.textContent = 'Сбросить оформление';
        resetAppearance.title = 'Тема «Тёмная (Nox)», шрифты, эффекты и акцент — как в теме; своя картинка фона снимается';
        resetAppearance.addEventListener('click', async () => {
          if (window.NoxBackdrop?.has()) {
            try { await window.NoxBackdrop.clear(); } catch { /* картинка могла быть уже снята */ }
          }
          T.resetAppearance();
          try {
            if (boot) localStorage.setItem(boot.THEME_CHOSEN_KEY, '1');
          } catch { /* без хранилища */ }
          themeSelect.value = 'dark';
          store.toast('Оформление сброшено', 'ok');
          renderBody();
        });
        resetRow.append(resetAppearance);
        panel.append(filterRow, gallery, themeGrid, resetRow);
        wrap.append(panel);

        const colorPanel = makePanel('Акцент, эффекты и поверхность', '', () => {
          T.resetToTheme();
          document.dispatchEvent(new Event('jarvis:themechange'));
          store.toast('Вид сброшен к настройкам темы');
          renderBody();
        });

        // Акцент + кнопка 2D-пикера «Свой цвет»
        const accRow = document.createElement('div');
        accRow.className = 'ae-chips-row ae-accent-options';
        accRow.setAttribute('role', 'group');
        accRow.setAttribute('aria-label', 'Цвет акцента');
        for (const a of T.ACCENTS) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ae-accent-choice';
          b.title = a.name;
          b.setAttribute('aria-label', a.name);
          b.dataset.accentId = a.id;
          const dot = document.createElement('span');
          dot.className = 'ae-accent-dot';
          b.append(dot);
          b.addEventListener('click', () => applyAccent(a.id));
          accRow.append(b);
        }
        const openPickerBtn = document.createElement('button');
        openPickerBtn.type = 'button';
        openPickerBtn.id = 'aeCustomColorBtn';
        openPickerBtn.className = 'ae-subtab ae-custom-color-trigger';
        const pickerPreviewDot = document.createElement('span');
        pickerPreviewDot.className = 'ae-orb-color-dot';
        pickerPreviewDot.setAttribute('aria-hidden', 'true');
        openPickerBtn.append(pickerPreviewDot, 'Свой цвет…');
        openPickerBtn.addEventListener('click', () => {
          const info = T.getAccentInfo();
          const initial = info.applied
            || T.normHex(getComputedStyle(document.documentElement).getPropertyValue('--hue'))
            || '#7DB4FF';
          openCustomColorModal({
            initialHex: initial,
            themeApi: T,
            onApply: (picked) => applyAccent(picked),
          });
        });
        accRow.append(openPickerBtn);

        const accent = document.createElement('div');
        accent.className = 'ae-field';
        accent.append('Цвет акцента', accRow);
        const hexForm = document.createElement('form');
        hexForm.className = 'ae-hex-form';
        const hex = document.createElement('input');
        hex.id = 'aeAccentHex';
        hex.className = 'ae-input';
        hex.placeholder = '#89DAB1';
        hex.maxLength = 7;
        hex.spellcheck = false;
        hex.setAttribute('aria-label', 'Свой цвет HEX');
        const hexApply = document.createElement('button');
        hexApply.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        hexApply.textContent = 'Применить';
        const hexStatus = document.createElement('span');
        hexStatus.className = 'ae-hex-status';
        hexStatus.setAttribute('role', 'status');
        const hexLabel = document.createElement('label');
        hexLabel.className = 'ae-hex-label';
        hexLabel.htmlFor = hex.id;
        hexLabel.textContent = 'HEX';
        hexForm.append(hexLabel, hex, hexApply, hexStatus);
        hexForm.addEventListener('submit', (event) => {
          event.preventDefault();
          const color = T.normHex(hex.value);
          if (!color) {
            hex.setAttribute('aria-invalid', 'true');
            hexStatus.textContent = 'Введите HEX, например #89DAB1.';
            return;
          }
          applyAccent(color);
        });
        accent.append(hexForm);

        function applyAccent(value) {
          T.setAccent(value);
          document.dispatchEvent(new Event('jarvis:themechange'));
          syncAppearance();
        }
        function syncAppearance() {
          for (const button of gallery.children) button.setAttribute('aria-pressed', String(button.dataset.themeId === themeSelect.value));
          const current = T.getAccent();
          const light = getComputedStyle(document.documentElement).colorScheme === 'light';
          T.ACCENTS.forEach((a, i) => {
            const option = accRow.children[i];
            option.setAttribute('aria-pressed', String(current === a.id));
            option.firstElementChild.style.backgroundColor = (light ? a.light : a.dark) || '';
          });
          const info = T.getAccentInfo();
          const activeColor = info.applied || T.normHex(getComputedStyle(document.documentElement).getPropertyValue('--hue')) || '#808080';
          pickerPreviewDot.style.backgroundColor = activeColor;
          openPickerBtn.classList.toggle('is-active', Boolean(T.normHex(current)));
          hex.removeAttribute('aria-invalid');
          hex.value = T.normHex(current) || '';
          hexStatus.textContent = hex.value && info.adjusted ? `С учётом контраста применён ${info.applied}` : '';
        }
        syncAppearance();

        // Чипы эффектов фона (все 9 эффектов + «Как в теме» + «Без эффекта»)
        const look = typeof T.getLook === 'function' ? T.getLook() : {};
        const fxBlock = document.createElement('div');
        fxBlock.className = 'ae-field ae-mt-sm';
        const fxLbl = document.createElement('span');
        fxLbl.className = 'ae-group-label';
        fxLbl.textContent = 'Эффект фона';
        const fxChips = document.createElement('div');
        fxChips.className = 'ae-chips-row';
        fxChips.setAttribute('role', 'group');
        fxChips.setAttribute('aria-label', 'Эффект фона');
        for (const [k, [lbl]] of Object.entries(T.FXS || {})) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = k === look.fx ? 'ae-subtab is-active' : 'ae-subtab';
          b.dataset.fx = k;
          b.setAttribute('aria-pressed', String(k === look.fx));
          b.textContent = lbl;
          b.addEventListener('click', () => {
            T.setLook({ fx: k });
            for (const sib of fxChips.children) {
              const active = sib.dataset.fx === k;
              sib.classList.toggle('is-active', active);
              sib.setAttribute('aria-pressed', String(active));
            }
          });
          fxChips.append(b);
        }
        fxBlock.append(fxLbl, fxChips);

        // Живые арт-фоны (офлайн, на CSS)
        const artBlock = document.createElement('div');
        artBlock.className = 'ae-field ae-mt-sm';
        const artLbl = document.createElement('span');
        artLbl.className = 'ae-group-label';
        artLbl.textContent = 'Живые арт-фоны';
        const artGrid = document.createElement('div');
        artGrid.className = 'ae-art-gallery';
        artGrid.setAttribute('role', 'group');
        artGrid.setAttribute('aria-label', 'Живые арт-фоны');
        const curArt = look.artBg || 'none';
        for (const [ak, [albl]] of Object.entries(T.ART_BGS || {})) {
          const ab = document.createElement('button');
          ab.type = 'button';
          ab.className = ak === curArt ? 'ae-art-card is-active' : 'ae-art-card';
          ab.dataset.artChoice = ak;
          ab.setAttribute('aria-pressed', String(ak === curArt));
          const thumb = document.createElement('span');
          thumb.className = `ae-art-thumb ae-art-thumb-${ak}`;
          thumb.setAttribute('aria-hidden', 'true');
          const cap = document.createElement('span');
          cap.className = 'ae-art-name';
          cap.textContent = albl;
          ab.append(thumb, cap);
          ab.addEventListener('click', () => {
            T.setLook({ artBg: ak });
            for (const sib of artGrid.children) {
              const active = sib.dataset.artChoice === ak;
              sib.classList.toggle('is-active', active);
              sib.setAttribute('aria-pressed', String(active));
            }
          });
          artGrid.append(ab);
        }
        artBlock.append(artLbl, artGrid);

        // Вспомогательные сегментированные пилюли и ползунки в стиле Luxify
        function makeSegmentField(caption, key, options, currentVal, shortMap = null) {
          const box = document.createElement('div');
          box.className = 'ae-field';
          const lbl = document.createElement('span');
          lbl.textContent = caption;
          const seg = document.createElement('div');
          seg.className = 'ae-seg-group ae-seg-full';
          seg.setAttribute('role', 'group');
          seg.setAttribute('aria-label', caption);
          for (const [id, [text]] of Object.entries(options)) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = id === currentVal ? 'ae-seg-btn is-active' : 'ae-seg-btn';
            b.dataset.val = id;
            b.setAttribute('aria-pressed', String(id === currentVal));
            b.textContent = (shortMap && shortMap[id]) || text;
            b.addEventListener('click', () => {
              T.setLook({ [key]: id });
              for (const sib of seg.children) {
                const active = sib.dataset.val === id;
                sib.classList.toggle('is-active', active);
                sib.setAttribute('aria-pressed', String(active));
              }
            });
            seg.append(b);
          }
          box.append(lbl, seg);
          return box;
        }

        function makePercentSlider(caption, key, min, max, step, currentVal, unit = '%') {
          const row = document.createElement('div');
          row.className = 'ae-range-row';
          const hdr = document.createElement('div');
          hdr.className = 'ae-range-head';
          const lbl = document.createElement('span');
          lbl.textContent = caption;
          const valEl = document.createElement('span');
          valEl.className = 'ae-range-val';
          valEl.textContent = `${currentVal} ${unit}`;
          hdr.append(lbl, valEl);
          const rng = document.createElement('input');
          rng.type = 'range';
          rng.setAttribute('aria-label', caption);
          rng.min = String(min);
          rng.max = String(max);
          rng.step = String(step);
          rng.value = String(currentVal);
          rng.addEventListener('input', () => {
            const v = String(rng.value);
            valEl.textContent = `${v} ${unit}`;
            T.setLook({ [key]: v });
          });
          row.append(hdr, rng);
          return row;
        }

        const hasBackdrop = Boolean(window.NoxBackdrop?.has());
        const backgrounds = hasBackdrop ? T.BGS : { theme: T.BGS.theme, solid: T.BGS.solid };
        const lookGrid = document.createElement('div');
        lookGrid.className = 'ae-workshop-grid ae-mt-sm';
        lookGrid.append(
          makeSegmentField('Фон окна', 'bg', backgrounds, backgrounds[look.bg] ? look.bg : 'theme'),
          makeSegmentField('Размытие панелей', 'blur', T.BLURS, look.blur, { off: 'Нет', m: 'По теме', l: 'Стекло' }),
          makeSegmentField('Плотность панелей', 'panel', T.PANELS, look.panel, { s: 'Лёгкие', m: 'По теме', l: 'Плотные', xl: 'Матовые' }),
          makeSegmentField('Скругление углов', 'round', T.ROUNDS, look.round),
          makeSegmentField('Радиус окна', 'winRadius', T.WIN_RADII, look.winRadius, { 0: '0', 8: '8', 14: '14', 22: '22', 28: '28' }),
          makePercentSlider('Прозрачность окна', 'winAlpha', 0, 60, 5, look.winAlpha || '0', '%')
        );
        if (hasBackdrop) {
          lookGrid.append(
            makePercentSlider('Затемнение картинки', 'bgDim', 0, 90, 5, look.bgDim || '40', '%'),
            makeSegmentField('Размытие картинки', 'bgBlur', T.BG_BLURS, look.bgBlur)
          );
        }
        colorPanel.append(accent, artBlock, fxBlock, lookGrid);

        // Своя картинка через NoxBackdrop
        if (window.NoxBackdrop) {
          const bgRow = document.createElement('div');
          bgRow.className = 'ae-head-actions ae-mt-sm';
          const fileInp = document.createElement('input');
          fileInp.type = 'file';
          fileInp.accept = 'image/png,image/jpeg,image/webp,image/gif';
          fileInp.hidden = true;
          fileInp.addEventListener('change', async () => {
            const f = fileInp.files && fileInp.files[0];
            if (!f) return;
            try {
              await window.NoxBackdrop.set(f);
              T.setLook({ bg: 'image' });
              store.toast('Фоновая картинка применена', 'ok');
              renderBody();
            } catch (err) {
              store.toast(err.message || 'Не удалось применить картинку', 'error');
            }
          });
          const pickBgBtn = document.createElement('button');
          pickBgBtn.type = 'button';
          pickBgBtn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
          pickBgBtn.textContent = 'Выбрать свою картинку фона…';
          pickBgBtn.addEventListener('click', () => fileInp.click());

          const clrBgBtn = document.createElement('button');
          clrBgBtn.type = 'button';
          clrBgBtn.className = 'ae-btn ae-btn-ghost ae-btn-sm';
          clrBgBtn.textContent = 'Убрать картинку';
          clrBgBtn.disabled = !window.NoxBackdrop.has();
          clrBgBtn.addEventListener('click', async () => {
            await window.NoxBackdrop.clear();
            T.setLook({ bg: 'theme' });
            renderBody();
          });

          const rstAllBtn = document.createElement('button');
          rstAllBtn.type = 'button';
          rstAllBtn.className = 'ae-btn ae-btn-ghost ae-btn-sm';
          rstAllBtn.textContent = 'Сбросить вид к теме';
          rstAllBtn.addEventListener('click', () => {
            T.resetToTheme();
            document.dispatchEvent(new Event('jarvis:themechange'));
            renderBody();
          });

          bgRow.append(fileInp, pickBgBtn, clrBgBtn, rstAllBtn);
          colorPanel.append(bgRow);
        }

        wrap.append(colorPanel);

        // Мои сохранённые стили + экспорт и импорт в файл .json
        const customPanel = makePanel('Мои стили и обмен', 'Сохраните текущее оформление как свой пресет или перенесите его через файл.');
        const saveForm = document.createElement('form');
        saveForm.className = 'ae-custom-style-form';
        const nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.className = 'ae-input';
        nameInp.maxLength = 40;
        nameInp.placeholder = 'Название стиля, например «Ночной рабочий»';
        nameInp.setAttribute('aria-label', 'Название нового стиля');
        const saveStyleBtn = document.createElement('button');
        saveStyleBtn.type = 'submit';
        saveStyleBtn.className = 'ae-btn ae-btn-primary ae-btn-sm';
        saveStyleBtn.textContent = 'Сохранить текущий';
        const exportBtn = document.createElement('button');
        exportBtn.type = 'button';
        exportBtn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        exportBtn.textContent = 'Экспорт (.json)';
        const importInp = document.createElement('input');
        importInp.type = 'file';
        importInp.accept = '.json,application/json';
        importInp.hidden = true;
        const importBtn = document.createElement('button');
        importBtn.type = 'button';
        importBtn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        importBtn.textContent = 'Импорт (.json)';

        function captureCurrentStyle(styleName) {
          const snap = lib ? lib.getSnapshot() : null;
          let themeId = document.documentElement.dataset.theme || 'dark';
          try {
            const sv = JSON.parse(localStorage.getItem('jarvis.theme'));
            if (typeof sv === 'string' && T.ALL_IDS.includes(sv)) themeId = sv;
          } catch { /* ignore */ }
          const cs = getComputedStyle(document.documentElement);
          return {
            format: 'nox-style-v1',
            id: `cs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            name: String(styleName || '').trim().slice(0, 40) || `Стиль ${new Date().toLocaleDateString('ru-RU')}`,
            theme: themeId,
            accent: typeof T.getAccent === 'function' ? T.getAccent() : 'theme',
            look: typeof T.getLook === 'function' ? T.getLook() : {},
            orbId: snap?.activeId || null,
            orbColor: snap?.colorMode || 'theme',
            swatch: [
              cs.getPropertyValue('--bg').trim() || '#0B1429',
              cs.getPropertyValue('--surface').trim() || '#14203B',
              cs.getPropertyValue('--hue').trim() || '#6FD4FF',
            ],
          };
        }

        function applyStylePayload(payload, label) {
          const themeId = typeof payload.theme === 'string' && T.ALL_IDS.includes(payload.theme) ? payload.theme : 'dark';
          try {
            if (boot) localStorage.setItem(boot.THEME_CHOSEN_KEY, '1');
            localStorage.setItem('jarvis.theme', JSON.stringify(themeId));
          } catch { /* ignore */ }
          T.apply(themeId);
          T.setAccent(typeof payload.accent === 'string' ? payload.accent : 'theme');
          if (payload.look && typeof payload.look === 'object') T.setLook(T.sanitizeLook(payload.look));
          if (lib) {
            if (typeof payload.orbId === 'string') lib.setActive(payload.orbId);
            if (typeof payload.orbColor === 'string' && typeof lib.setColorMode === 'function') lib.setColorMode(payload.orbColor);
          }
          document.dispatchEvent(new Event('jarvis:themechange'));
          store.toast(label || 'Стиль применён', 'ok');
          renderBody();
        }

        saveForm.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const entry = captureCurrentStyle(nameInp.value);
          const list = loadCustomStyles();
          list.unshift(entry);
          saveCustomStyles(list);
          store.toast(`Стиль «${entry.name}» сохранён`, 'ok');
          renderBody();
        });

        exportBtn.addEventListener('click', () => {
          const payload = captureCurrentStyle(nameInp.value || THEME_LABELS[themeSelect.value] || 'Мой стиль Nox');
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `nox-style-${payload.theme}.json`;
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          store.toast('Файл стиля сохранён', 'ok');
        });

        importBtn.addEventListener('click', () => importInp.click());
        importInp.addEventListener('change', async () => {
          const f = importInp.files && importInp.files[0];
          importInp.value = '';
          if (!f) return;
          try {
            const text = await f.text();
            const parsed = JSON.parse(text);
            if (!parsed || typeof parsed !== 'object') throw new Error('Неверный формат файла стиля');
            const entry = {
              format: 'nox-style-v1',
              id: `cs_${Date.now().toString(36)}`,
              name: String(parsed.name || f.name.replace(/\.json$/i, '')).trim().slice(0, 40) || 'Импортированный стиль',
              theme: typeof parsed.theme === 'string' && T.ALL_IDS.includes(parsed.theme) ? parsed.theme : 'dark',
              accent: typeof parsed.accent === 'string' ? parsed.accent : 'theme',
              look: T.sanitizeLook(parsed.look || {}),
              orbId: typeof parsed.orbId === 'string' ? parsed.orbId : null,
              orbColor: typeof parsed.orbColor === 'string' ? parsed.orbColor : 'theme',
              swatch: Array.isArray(parsed.swatch) && parsed.swatch.length === 3 ? parsed.swatch.map((s) => T.normHex(s) || '#6FD4FF') : ['#111214', '#1E2330', '#6FD4FF'],
            };
            const list = loadCustomStyles();
            list.unshift(entry);
            saveCustomStyles(list);
            applyStylePayload(entry, `Импортирован стиль «${entry.name}»`);
          } catch (err) {
            store.toast(err.message || 'Не удалось прочитать файл стиля', 'error');
          }
        });

        saveForm.append(nameInp, saveStyleBtn, exportBtn, importBtn, importInp);
        customPanel.append(saveForm);

        const savedStyles = loadCustomStyles();
        if (savedStyles.length) {
          const listWrap = document.createElement('div');
          listWrap.className = 'ae-custom-styles-list';
          for (const stItem of savedStyles) {
            const card = document.createElement('div');
            card.className = 'ae-custom-style-row';
            const applyArea = document.createElement('button');
            applyArea.type = 'button';
            applyArea.className = 'ae-custom-style-apply';
            const sw = document.createElement('span');
            sw.className = 'ae-style-preset-swatches';
            sw.setAttribute('aria-hidden', 'true');
            for (const col of (Array.isArray(stItem.swatch) ? stItem.swatch : ['#111214', '#1A1C20', '#6FD4FF'])) {
              const dot = document.createElement('i');
              dot.style.background = col;
              sw.append(dot);
            }
            const info = document.createElement('span');
            info.className = 'ae-custom-style-info';
            const nm = document.createElement('strong');
            nm.textContent = stItem.name;
            const sub = document.createElement('span');
            sub.className = 'ae-item-meta';
            sub.textContent = THEME_LABELS[stItem.theme] || stItem.theme;
            info.append(nm, sub);
            applyArea.append(sw, info);
            applyArea.addEventListener('click', () => applyStylePayload(stItem, `Применён стиль «${stItem.name}»`));

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
            delBtn.textContent = 'Удалить';
            delBtn.addEventListener('click', () => {
              saveCustomStyles(loadCustomStyles().filter((x) => x.id !== stItem.id));
              renderBody();
            });
            card.append(applyArea, delBtn);
            listWrap.append(card);
          }
          customPanel.append(listWrap);
        }
        wrap.append(customPanel);
      }

      function makeLookSelect(key, options, value) {
        const select = document.createElement('select');
        select.className = 'ae-select';
        select.dataset.look = key;
        for (const [id, [label, stack]] of Object.entries(options)) {
          const option = new Option(label, id);
          if ((key === 'ui' || key === 'head' || key === 'mono') && stack && stack !== 'ui') option.style.fontFamily = stack;
          select.add(option);
        }
        select.value = value;
        select.addEventListener('change', () => T.setLook({ [key]: select.value }));
        return select;
      }

      if ((group === 'appearance' || searchQuery) && T && matchesSearch('Типографика шрифты пары размер текста интерфейс заголовки ответы Inter Manrope Rubik Unbounded Source Serif 4 JetBrains Mono IBM Plex Serif Palatino код моноширинный')) {
        const panel = makePanel('Шрифты', '', () => {
          T.setLook({ ui: 'theme', head: 'theme', reply: 'theme', mono: 'theme', size: 'm' });
          store.toast('Шрифты сброшены к теме');
          renderBody();
        });
        const look = T.getLook();
        const selectsByKey = {};
        const grid = document.createElement('div');
        grid.className = 'ae-workshop-grid ae-mt-sm';
        for (const [key, caption, options] of [
          ['ui', 'Интерфейс', T.FONTS.ui],
          ['head', 'Заголовки', T.FONTS.head],
          ['reply', 'Ответы в чате', { theme: ['Как в теме'], ui: ['Как интерфейс'], head: ['Как заголовки'] }],
          ['mono', 'Код и формулы', T.FONTS.mono],
        ]) {
          const label = document.createElement('label');
          label.className = 'ae-field';
          const sel = makeLookSelect(key, options, look[key]);
          selectsByKey[key] = sel;
          label.append(caption, sel);
          grid.append(label);
        }
        const sizeBox = document.createElement('div');
        sizeBox.className = 'ae-field ae-field-span-2';
        const sizeLbl = document.createElement('span');
        sizeLbl.textContent = 'Размер текста';
        const sizeSeg = document.createElement('div');
        sizeSeg.className = 'ae-seg-group ae-seg-full';
        sizeSeg.setAttribute('role', 'group');
        sizeSeg.setAttribute('aria-label', 'Размер текста');
        for (const [id, [labelText]] of Object.entries(T.SIZES)) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = id === look.size ? 'ae-seg-btn is-active' : 'ae-seg-btn';
          b.dataset.val = id;
          b.setAttribute('aria-pressed', String(id === look.size));
          b.textContent = labelText;
          b.addEventListener('click', () => {
            T.setLook({ size: id });
            for (const sib of sizeSeg.children) {
              const active = sib.dataset.val === id;
              sib.classList.toggle('is-active', active);
              sib.setAttribute('aria-pressed', String(active));
            }
          });
          sizeSeg.append(b);
        }
        sizeBox.append(sizeLbl, sizeSeg);
        grid.append(sizeBox);

        // Готовые шрифтовые пары в один клик
        const pairsWrap = document.createElement('div');
        pairsWrap.className = 'ae-font-pairs';
        const pairCards = [];
        const syncPairs = () => {
          const cur = T.getLook();
          for (const { btn, pair } of pairCards) {
            const match = Object.entries(pair.patch).every(([k, v]) => cur[k] === v);
            btn.classList.toggle('is-active', match);
            btn.setAttribute('aria-pressed', String(match));
          }
        };
        if (Array.isArray(T.FONT_PAIRS)) {
          const pairHead = document.createElement('div');
          pairHead.className = 'ae-group-label';
          pairHead.textContent = 'Готовые шрифтовые пары';
          const pairRow = document.createElement('div');
          pairRow.className = 'ae-font-pair-grid';
          for (const pair of T.FONT_PAIRS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ae-font-pair-card';
            btn.dataset.fontPair = pair.id;
            const titleEl = document.createElement('strong');
            titleEl.textContent = pair.name;
            const descEl = document.createElement('span');
            descEl.className = 'ae-font-pair-desc';
            descEl.textContent = pair.desc;
            btn.append(titleEl, descEl);
            btn.addEventListener('click', () => {
              T.setLook(pair.patch);
              for (const [k, v] of Object.entries(pair.patch)) {
                if (selectsByKey[k]) selectsByKey[k].value = v;
              }
              syncPairs();
            });
            pairRow.append(btn);
            pairCards.push({ btn, pair });
          }
          for (const sel of Object.values(selectsByKey)) {
            sel.addEventListener('change', syncPairs);
          }
          syncPairs();
          pairsWrap.append(pairHead, pairRow);
        }

        // Образец показывает все три роли сразу: заголовок, текст ответа и моноширинную строку.
        // Шрифты подставляются переменными, поэтому образец меняется без перерисовки панели.
        const sample = document.createElement('div');
        sample.className = 'ae-type-sample';
        const title = document.createElement('strong');
        title.textContent = 'План на сегодня';
        const prose = document.createElement('span');
        prose.textContent = 'Проверил расписание. Следующая встреча в 15:00.';
        const mono = document.createElement('code');
        mono.className = 'ae-type-mono';
        mono.textContent = 'const nox = "готов"; // 15:00';
        sample.append(title, prose, mono);
        panel.append(pairsWrap, sample, grid);
        wrap.append(panel);
      }

      // ── 4. Анимации ─────────────────────────────────────────────────
      if ((group === 'window' || searchQuery) && matchesSearch('Анимации движение плавность')) {
        const panel = makePanel('Движение');
        panel.append(makeToggleRow(
          'Плавные анимации интерфейса и сфер',
          'Выключите для экономии заряда. Настройка Windows «Уменьшение движения» действует всегда.',
          store.state.settings.motion !== false,
          (v) => store.setSetting('motion', v)
        ));

        wrap.append(panel);
      }

      return wrap;
    }

    function renderGeneral() {
      const wrap = document.createElement('div');
      const s = store.state.settings;
      wrap.className = 'ae-stack';

      if (matchesSearch('Подключённые папки доступ чтение запись рабочая папка')) {
        const p = makePanel('Подключённые папки', 'Папки, в которых Nox может искать и читать документы по вашему запросу.');
        const folders = Array.isArray(s.connectedFolders) ? s.connectedFolders : [];
        if (!folders.length) {
          const emp = document.createElement('p');
          emp.className = 'ae-muted';
          emp.textContent = 'Дополнительные папки не подключены.';
          p.append(emp);
        } else {
          for (const f of folders) {
            const row = document.createElement('div');
            row.className = 'ae-list-row';
            const txt = document.createElement('span');
            txt.className = 'ae-list-main';
            txt.textContent = f;
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'ae-btn ae-btn-ghost ae-btn-xs';
            rm.textContent = 'Убрать';
            rm.addEventListener('click', async () => {
              await bridge.call('removeFolder', f);
              await store.refreshSettings();
            });
            row.append(txt, rm);
            p.append(row);
          }
        }
        const btns = document.createElement('div');
        btns.className = 'ae-head-actions ae-mt-sm';
        const addF = document.createElement('button');
        addF.type = 'button';
        addF.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        addF.textContent = '+ Подключить папку';
        addF.addEventListener('click', async () => {
          await bridge.call('addFolder');
          await store.refreshSettings();
        });
        const openWs = document.createElement('button');
        openWs.type = 'button';
        openWs.className = 'ae-btn ae-btn-ghost ae-btn-sm';
        openWs.textContent = 'Открыть рабочую папку';
        openWs.addEventListener('click', () => bridge.call('openWorkspace').catch(() => {}));
        btns.append(addF, openWs);
        p.append(btns);
        wrap.append(p);
      }

      if (matchesSearch('Поведение автозапуск поверх окон экран память краткие ответы стиль оформление оверлей буфер иллюстрации wikimedia картинки приватность')) {
        const p = makePanel('Поведение и стиль ответов');
        const styleRow = document.createElement('label');
        styleRow.className = 'ae-field ae-mb-sm';
        const styleLbl = document.createElement('span');
        styleLbl.textContent = 'Оформление ответов в чате';
        const styleSel = document.createElement('select');
        styleSel.className = 'ae-select';
        for (const [k, t] of [
          ['rich', 'Выразительный (структура, формулы, акценты)'],
          ['notes', 'Конспект (пункты и итог)'],
          ['plain', 'Простой (короткий текст)'],
        ]) {
          const o = document.createElement('option');
          o.value = k;
          o.textContent = t;
          if ((s.replyStyle || 'rich') === k) o.selected = true;
          styleSel.append(o);
        }
        styleSel.addEventListener('change', async () => {
          await bridge.call('setReplyStyle', styleSel.value).catch(() => {});
          await store.refreshSettings();
        });
        styleRow.append(styleLbl, styleSel);
        p.append(styleRow);

        p.append(
          makeToggleRow('Автозапуск при входе в Windows', '', s.autoStart, (v) => store.setSetting('autoStart', v)),
          makeToggleRow('Окно поверх остальных окон', '', s.alwaysOnTop, (v) => store.setSetting('alwaysOnTop', v)),
          makeToggleRow('Мини-оверлей поверх других программ', '', s.desktopOverlay, (v) => store.setSetting('desktopOverlay', v)),
          makeToggleRow('Смотреть экран без отдельной просьбы', 'Только если вопрос связан с тем, что сейчас на экране.', s.screenAuto, (v) => store.setSetting('screenAuto', v)),
          makeToggleRow('Автоматически запоминать важное', '', s.memoryAuto !== false, (v) => store.setSetting('memoryAuto', v)),
          makeToggleRow('Подбирать иллюстрации из Wikimedia Commons', 'Отправляет краткую тему вопроса на commons.wikimedia.org. Встроенные иллюстрации работают локально.', s.chatIllustrations === true, (v) => store.setSetting('chatIllustrations', v)),
          makeToggleRow('Краткие ответы по умолчанию', '', s.terseReplies !== false, (v) => store.setSetting('terseReplies', v)),
          makeToggleRow('Вести историю буфера обмена', '', s.clipboardHistory, (v) => store.setSetting('clipboardHistory', v))
        );
        wrap.append(p);
      }

      if (matchesSearch('Обращение сэр мисс имя характер стиль общения дворецкий дружелюбный краткий личность персона')) {
        const p = makePanel('Обращение и характер Nox', 'Как помощник обращается к вам и в какой манере строит ответы.');
        const grid = document.createElement('div');
        grid.className = 'ae-workshop-grid';

        const addrLbl = document.createElement('label');
        addrLbl.className = 'ae-field';
        const addrSel = document.createElement('select');
        addrSel.className = 'ae-select';
        for (const [k, t] of [
          ['none', 'Не указывать'],
          ['sir', 'Сэр'],
          ['miss', 'Мисс'],
          ['custom', 'По имени…'],
        ]) {
          const o = new Option(t, k);
          if ((s.addressAs || 'none') === k) o.selected = true;
          addrSel.add(o);
        }
        addrSel.addEventListener('change', () => store.setSetting('addressAs', addrSel.value));
        addrLbl.append('Как к вам обращаться', addrSel);

        const persLbl = document.createElement('label');
        persLbl.className = 'ae-field';
        const persSel = document.createElement('select');
        persSel.className = 'ae-select';
        for (const [k, t] of [
          ['default', 'Спокойный (по умолчанию)'],
          ['butler', 'Собранный дворецкий'],
          ['friendly', 'Живой и дружелюбный'],
          ['concise', 'Максимально коротко'],
        ]) {
          const o = new Option(t, k);
          if ((s.assistantPersona || 'default') === k) o.selected = true;
          persSel.add(o);
        }
        persSel.addEventListener('change', () => store.setSetting('assistantPersona', persSel.value));
        persLbl.append('Характер ответов', persSel);
        grid.append(addrLbl, persLbl);
        p.append(grid);

        if ((s.addressAs || 'none') === 'custom') {
          const nmField = document.createElement('label');
          nmField.className = 'ae-field ae-mt-sm';
          const nmInp = document.createElement('input');
          nmInp.type = 'text';
          nmInp.className = 'ae-input';
          nmInp.maxLength = 40;
          nmInp.placeholder = 'Ваше имя';
          nmInp.value = s.addressName || '';
          nmInp.addEventListener('change', () => store.setSetting('addressName', nmInp.value.trim()));
          nmField.append('Имя для обращения', nmInp);
          p.append(nmField);
        }
        wrap.append(p);
      }

      if (matchesSearch('Город погода музыка сервис горячая клавиша быстрый чат не спать экран перерыв отдых')) {
        const p = makePanel('Город, музыка и удобство');
        const grid = document.createElement('div');
        grid.className = 'ae-workshop-grid';

        const cityLbl = document.createElement('label');
        cityLbl.className = 'ae-field';
        const cityRow = document.createElement('div');
        cityRow.className = 'ae-w-inline-row';
        const cityInp = document.createElement('input');
        cityInp.type = 'text';
        cityInp.className = 'ae-input';
        cityInp.maxLength = 60;
        cityInp.placeholder = 'Например, Москва';
        cityInp.value = s.city || '';
        const citySave = document.createElement('button');
        citySave.type = 'button';
        citySave.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        citySave.textContent = 'Сохранить';
        citySave.addEventListener('click', async () => {
          const v = cityInp.value.trim();
          if (bridge.has('widgetsSetCity')) await bridge.call('widgetsSetCity', v).catch(() => {});
          else await store.setSetting('city', v);
          await store.refreshSettings();
          store.toast(v ? `Город обновлён: ${v}` : 'Город очищен', 'ok');
        });
        cityRow.append(cityInp, citySave);
        cityLbl.append('Город для виджета погоды', cityRow);

        const musLbl = document.createElement('label');
        musLbl.className = 'ae-field';
        const musSel = document.createElement('select');
        musSel.className = 'ae-select';
        for (const [k, t] of [
          ['auto', 'Авто (последний использованный)'],
          ['yandex', 'Яндекс Музыка'],
          ['youtube', 'YouTube Music'],
          ['spotify', 'Spotify'],
          ['vk', 'VK Музыка'],
        ]) {
          const o = new Option(t, k);
          if ((s.musicService || 'auto') === k) o.selected = true;
          musSel.add(o);
        }
        musSel.addEventListener('change', async () => {
          if (bridge.has('setMusicService')) await bridge.call('setMusicService', musSel.value).catch(() => {});
          else await store.setSetting('musicService', musSel.value);
          await store.refreshSettings();
          store.toast('Музыкальный сервис обновлён', 'ok');
        });
        musLbl.append('Музыкальный сервис', musSel);

        const wakeLbl = document.createElement('label');
        wakeLbl.className = 'ae-field';
        const wakeSel = document.createElement('select');
        wakeSel.className = 'ae-select';
        for (const [k, t] of [
          ['off', 'Выключен'],
          ['while-working', 'Только во время задач Nox'],
          ['always', 'Всегда не давать засыпать'],
        ]) {
          const o = new Option(t, k);
          if ((s.keepAwake || 'off') === k) o.selected = true;
          wakeSel.add(o);
        }
        wakeSel.addEventListener('change', () => store.setSetting('keepAwake', wakeSel.value));
        wakeLbl.append('Режим «Не спать»', wakeSel);

        const restLbl = document.createElement('label');
        restLbl.className = 'ae-field';
        const restSel = document.createElement('select');
        restSel.className = 'ae-select';
        for (const [m, t] of [[20, '20 минут (20-20-20)'], [45, '45 минут'], [60, '60 минут'], [90, '90 минут']]) {
          const o = new Option(t, String(m));
          if ((Number(s.restInterval) || 60) === m) o.selected = true;
          restSel.add(o);
        }
        restSel.addEventListener('change', () => store.setSetting('restInterval', Number(restSel.value)));
        restLbl.append('Интервал перерывов', restSel);

        grid.append(cityLbl, musLbl, wakeLbl, restLbl);
        p.append(grid);
        p.append(makeToggleRow('Напоминать о перерывах', 'Спокойные напоминания для глаз и отдыха.', s.restEnabled === true, (v) => store.setSetting('restEnabled', v)));

        const hkBox = document.createElement('div');
        hkBox.className = 'ae-field ae-mt-sm';
        const hkTitle = document.createElement('label');
        hkTitle.className = 'ae-group-label';
        hkTitle.htmlFor = 'quickHotkeyInput';
        hkTitle.textContent = 'Горячая клавиша быстрого чата';
        const hkEditor = document.createElement('form');
        hkEditor.className = 'ae-w-inline-row';
        const hkInput = document.createElement('input');
        hkInput.type = 'text';
        hkInput.id = 'quickHotkeyInput';
        hkInput.className = 'ae-input';
        hkInput.maxLength = 60;
        hkInput.required = true;
        hkInput.placeholder = QUICK_HOTKEY_PRESETS[0];
        hkInput.setAttribute('aria-describedby', 'quickHotkeyStatus');
        const configuredHotkey = quickHotkeyState?.configured;
        hkInput.value = typeof configuredHotkey === 'string' ? configuredHotkey.replace(/^Control\+/, 'Ctrl+') : QUICK_HOTKEY_PRESETS[0];
        const hkSave = document.createElement('button');
        hkSave.type = 'submit';
        hkSave.id = 'quickHotkeySave';
        hkSave.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        hkSave.textContent = 'Сохранить';
        const hkStatus = document.createElement('span');
        hkStatus.id = 'quickHotkeyStatus';
        hkStatus.className = 'ae-muted';
        hkStatus.setAttribute('role', 'status');
        if (quickHotkeyState === undefined) hkStatus.textContent = 'Проверяю сочетание…';
        else if (!quickHotkeyState) hkStatus.textContent = 'Не удалось проверить сочетание.';
        else if (quickHotkeyState.registered) hkStatus.textContent = 'Сочетание работает.';
        else hkStatus.textContent = 'Сочетание занято или недоступно. Выберите другое.';
        hkSave.disabled = !bridge.has('setQuickHotkey');

        async function saveHotkey(value) {
          if (hkSave.disabled) return;
          hkSave.disabled = true;
          try {
            const result = await bridge.call('setQuickHotkey', value);
            if (result?.ok !== true || typeof result.key !== 'string') {
              hkStatus.textContent = result?.error || 'Не удалось сохранить сочетание.';
              return;
            }
            quickHotkeyState = { configured: result.key, registered: true };
            hkInput.value = result.key.replace(/^Control\+/, 'Ctrl+');
            hkStatus.textContent = 'Сочетание работает.';
          } catch (error) {
            hkStatus.textContent = bridge.errText(error);
          } finally {
            hkSave.disabled = false;
          }
        }
        hkEditor.addEventListener('submit', (event) => {
          event.preventDefault();
          return saveHotkey(hkInput.value);
        });
        hkEditor.append(hkInput, hkSave);
        const hkRow = document.createElement('div');
        hkRow.className = 'ae-chips-row';
        for (const combo of QUICK_HOTKEY_PRESETS) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ae-subtab';
          b.textContent = combo;
          b.disabled = hkSave.disabled;
          b.addEventListener('click', () => saveHotkey(combo));
          hkRow.append(b);
        }
        hkBox.append(hkTitle, hkEditor, hkStatus, hkRow);
        p.append(hkBox);
        wrap.append(p);
      }

      if (matchesSearch('Диагностика отчёт ошибка баг бета фидбек отзыв лог поддержка')) {
        const p = makePanel(
          'Диагностический отчёт',
          'Сохраняет локальный JSON-отчёт (версия, маршруты, длительность этапов, инструменты, категории ошибок и ресурсы) без API-ключей, переписки, содержимого файлов и скриншотов. Никуда ничего не отправляется автоматически.',
        );
        const row = document.createElement('div');
        row.className = 'ae-w-inline-row';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'aeExportDiagnosticsBtn';
        btn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        btn.textContent = 'Сохранить диагностический отчёт';
        const status = document.createElement('span');
        status.className = 'ae-item-meta';
        btn.addEventListener('click', async () => {
          if (!bridge.has('exportDiagnostics')) {
            status.textContent = 'Доступно в приложении Nox.';
            return;
          }
          btn.disabled = true;
          try {
            const res = await bridge.call('exportDiagnostics', { reveal: true });
            if (res && res.ok) {
              status.textContent = `Сохранено: ${res.filename}`;
              store.toast(`Отчёт сохранён: ${res.filename}`, 'ok');
            } else {
              status.textContent = res?.error || 'Не удалось сохранить отчёт.';
              store.toast('Не удалось сохранить диагностический отчёт', 'error');
            }
          } catch {
            status.textContent = 'Не удалось сохранить отчёт.';
          } finally {
            btn.disabled = false;
          }
        });
        row.append(btn, status);
        p.append(row);
        wrap.append(p);
      }

      return wrap;
    }

    let memItems = [];
    let remItems = [];
    let calInfo = null;
    let memFilter = '';
    let memClearArmed = false;

    async function loadMemoryData() {
      const ws = store.state.currentWorkspaceId || 'default';
      const [m, r, c] = await Promise.all([
        bridge.has('memoryList') ? bridge.call('memoryList', { workspaceId: ws }).catch(() => []) : [],
        bridge.has('remindersList') ? bridge.call('remindersList').catch(() => []) : [],
        bridge.has('calendarState') ? bridge.call('calendarState').catch(() => null) : null,
      ]);
      memItems = Array.isArray(m) ? m : (Array.isArray(m?.items) ? m.items : []);
      remItems = Array.isArray(r) ? r : (Array.isArray(r?.items) ? r.items : []);
      calInfo = c;
    }

    function renderMemoryAndPlans() {
      const wrap = document.createElement('div');
      wrap.className = 'ae-stack';

      if (matchesSearch('Память сводка записи факты напоминания расписание календарь ics')) {
        // 1. Память Nox — живая «Сводка памяти» (как у ChatGPT) + аккуратный список записей под капотом
        const memPanel = makePanel('Память Nox', 'Nox собирает живую персональную сводку из фактов, которые вы ему рассказали — без шаблонов.');

        const memHero = document.createElement('div');
        memHero.className = 'ae-mem-entry-card';
        const memHeroInfo = document.createElement('div');
        memHeroInfo.className = 'ae-mem-entry-info';
        const memHeroTitle = document.createElement('strong');
        memHeroTitle.textContent = memItems.length
          ? `В памяти сохранено записей: ${memItems.length}`
          : 'Память пока пуста';
        const memHeroSub = document.createElement('p');
        memHeroSub.className = 'ae-item-meta';
        memHeroSub.textContent = memItems.length
          ? memItems.slice(0, 2).map((x) => String(x.text || '').trim()).filter(Boolean).join(' · ').slice(0, 140)
          : 'Откройте «Сводку памяти» и расскажите Nox, как к вам обращаться и что важно помнить.';
        memHeroInfo.append(memHeroTitle, memHeroSub);

        const openSummaryBtn = document.createElement('button');
        openSummaryBtn.type = 'button';
        openSummaryBtn.id = 'aeOpenMemorySummaryBtn';
        openSummaryBtn.className = 'ae-btn ae-btn-primary ae-btn-sm';
        openSummaryBtn.append(icon('sparkles'), document.createTextNode('Сводка памяти'));
        openSummaryBtn.addEventListener('click', () => {
          if (window.NoxAetherMemorySummary) {
            window.NoxAetherMemorySummary.openMemorySummaryModal({
              store,
              bridge,
              onSendToChat: (promptText) => {
                if (typeof onSendPrompt === 'function') onSendPrompt(promptText);
                else { store.setRoute('chat'); store.sendChatMessage(promptText, []); }
              },
              onChanged: async () => {
                await loadMemoryData();
                renderBody();
              },
            });
          }
        });
        memHero.append(memHeroInfo, openSummaryBtn);

        // Сворачиваемое ручное управление сырыми записями (на полную ширину, ничего не обрезается)
        const rawDetails = document.createElement('details');
        rawDetails.className = 'ae-mem-raw-disclosure';
        const rawSum = document.createElement('summary');
        rawSum.className = 'ae-mem-raw-summary';
        rawSum.textContent = `Управлять отдельными записями (${memItems.length})`;

        const memTools = document.createElement('div');
        memTools.className = 'ae-ext-toolbar ae-mt-sm';
        const filterInp = document.createElement('input');
        filterInp.type = 'search';
        filterInp.className = 'ae-input';
        filterInp.placeholder = 'Поиск по памяти…';
        filterInp.value = memFilter;
        filterInp.addEventListener('input', () => {
          memFilter = filterInp.value;
          renderMemList();
        });
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = memClearArmed ? 'ae-btn ae-btn-danger ae-btn-sm' : 'ae-btn ae-btn-ghost ae-btn-sm';
        clearBtn.textContent = memClearArmed ? 'Точно очистить всё?' : 'Очистить память';
        clearBtn.disabled = !memItems.length;
        clearBtn.addEventListener('click', async () => {
          if (!memClearArmed) {
            memClearArmed = true;
            renderBody();
            return;
          }
          memClearArmed = false;
          if (bridge.has('memoryClear')) await bridge.call('memoryClear', true).catch(() => {});
          store.toast('Память очищена');
          await loadMemoryData();
          renderBody();
        });
        memTools.append(filterInp, clearBtn);

        const memListHost = document.createElement('div');
        memListHost.className = 'ae-ext-list ae-mem-full-list';
        function renderMemList() {
          memListHost.replaceChildren();
          const q = memFilter.trim().toLowerCase();
          const rows = q ? memItems.filter((it) => `${it.text || ''} ${it.kind || ''}`.toLowerCase().includes(q)) : memItems;
          if (!rows.length) {
            const p = document.createElement('p');
            p.className = 'ae-muted';
            p.textContent = q ? 'Ничего не найдено.' : 'Записей памяти пока нет.';
            memListHost.append(p);
            return;
          }
          for (const it of rows.slice(0, 40)) {
            const row = document.createElement('div');
            row.className = 'ae-mem-raw-item';
            const ta = document.createElement('textarea');
            ta.className = 'ae-mem-raw-textarea';
            ta.rows = Math.max(1, Math.min(4, Math.ceil((it.text || '').length / 64)));
            ta.value = it.text || '';
            ta.setAttribute('aria-label', 'Текст записи памяти');
            ta.addEventListener('change', async () => {
              if (!bridge.has('memoryUpdate')) return;
              const val = ta.value.trim();
              if (!val) return;
              await bridge.call('memoryUpdate', it.id, { text: val }).catch(() => {});
              it.text = val;
              store.toast('Запись обновлена', 'ok');
            });
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'ae-btn ae-btn-ghost ae-btn-xs';
            rm.setAttribute('aria-label', 'Удалить запись памяти');
            rm.append(icon('trash'));
            rm.addEventListener('click', async () => {
              if (bridge.has('memoryRemove')) await bridge.call('memoryRemove', it.id).catch(() => {});
              await loadMemoryData();
              renderBody();
            });
            row.append(ta, rm);
            memListHost.append(row);
          }
        }
        renderMemList();
        rawDetails.append(rawSum, memTools, memListHost);
        memPanel.append(memHero, rawDetails);
        wrap.append(memPanel);

        // 2. Напоминания
        const remPanel = makePanel('Напоминания', 'Активные напоминания, которые сработают в указанное время.');
        const activeRems = remItems.filter((r) => r && !r.done);
        if (!activeRems.length) {
          const p = document.createElement('p');
          p.className = 'ae-muted';
          p.textContent = 'Активных напоминаний нет. Создайте их голосом или в чате: «напомни через 20 минут…».';
          remPanel.append(p);
        } else {
          const rList = document.createElement('div');
          rList.className = 'ae-ext-list';
          for (const r of activeRems.slice(0, 25)) {
            const row = document.createElement('div');
            row.className = 'ae-ext-item';
            const main = document.createElement('div');
            main.className = 'ae-ext-item-text';
            const strong = document.createElement('strong');
            strong.textContent = r.text || '';
            const when = document.createElement('span');
            when.className = 'ae-item-meta';
            const dt = r.dueAt ? new Date(r.dueAt) : null;
            when.textContent = dt && !Number.isNaN(dt.getTime()) ? ` · ${dt.toLocaleString('ru-RU')}` : '';
            main.append(strong, when);
            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
            cancelBtn.textContent = 'Отменить';
            cancelBtn.addEventListener('click', async () => {
              if (bridge.has('remindersCancel')) await bridge.call('remindersCancel', r.id).catch(() => {});
              await loadMemoryData();
              renderBody();
            });
            row.append(main, cancelBtn);
            rList.append(row);
          }
          remPanel.append(rList);
        }
        wrap.append(remPanel);

        // 3. Календарь
        const calPanel = makePanel('Календарь (.ics)', 'Подключите локальный файл .ics или ссылку календаря — встречи появятся в виджетах «Главная» и в утренней сводке.');
        const calStatus = document.createElement('p');
        calStatus.className = 'ae-item-meta';
        calStatus.textContent = calInfo?.connected
          ? `Подключено: ${calInfo.sourceLabel || calInfo.source || 'календарь'}`
          : 'Календарь пока не подключён.';
        const urlRow = document.createElement('div');
        urlRow.className = 'ae-w-inline-row';
        const urlInp = document.createElement('input');
        urlInp.type = 'url';
        urlInp.className = 'ae-input';
        urlInp.placeholder = 'https://…/calendar.ics';
        urlInp.value = calInfo?.url || '';
        const urlSave = document.createElement('button');
        urlSave.type = 'button';
        urlSave.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        urlSave.textContent = 'Подключить URL';
        urlSave.addEventListener('click', async () => {
          const u = urlInp.value.trim();
          if (!u || !bridge.has('calendarSetSource')) return;
          const res = await bridge.call('calendarSetSource', { type: 'url', url: u }).catch(() => null);
          store.toast(res?.ok === false ? (res.error || 'Не удалось подключить') : 'Календарь подключён', res?.ok === false ? 'error' : 'ok');
          await loadMemoryData();
          renderBody();
        });
        urlRow.append(urlInp, urlSave);

        const calBtns = document.createElement('div');
        calBtns.className = 'ae-head-actions ae-mt-sm';
        const pickIcs = document.createElement('button');
        pickIcs.type = 'button';
        pickIcs.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        pickIcs.textContent = 'Выбрать файл .ics…';
        pickIcs.addEventListener('click', async () => {
          if (!bridge.has('calendarPickFile')) return;
          const res = await bridge.call('calendarPickFile').catch(() => null);
          if (res?.ok) {
            store.toast('Файл календаря подключён', 'ok');
            await loadMemoryData();
            renderBody();
          }
        });
        const discIcs = document.createElement('button');
        discIcs.type = 'button';
        discIcs.className = 'ae-btn ae-btn-ghost ae-btn-sm';
        discIcs.textContent = 'Отключить';
        discIcs.disabled = !calInfo?.connected;
        discIcs.addEventListener('click', async () => {
          if (!bridge.has('calendarSetSource')) return;
          await bridge.call('calendarSetSource', { type: 'none' }).catch(() => {});
          await loadMemoryData();
          renderBody();
        });
        calBtns.append(pickIcs, discIcs);
        calPanel.append(calStatus, urlRow, calBtns);
        wrap.append(calPanel);
      }
      return wrap;
    }

    function voiceField(label, control, hint) {
      const field = document.createElement('label');
      field.className = 'ae-field ae-mt-sm';
      const name = document.createElement('span');
      name.textContent = label;
      field.append(name, control);
      if (hint) {
        const detail = document.createElement('span');
        detail.className = 'ae-item-meta';
        detail.textContent = hint;
        field.append(detail);
      }
      return field;
    }

    function voiceSelect(label, key, choices, fallback, hint) {
      const select = document.createElement('select');
      select.className = 'ae-select';
      for (const [id, title] of choices) select.add(new Option(title, id));
      select.value = store.state.settings[key] ?? fallback;
      select.addEventListener('change', () => store.setSetting(key, select.value));
      return voiceField(label, select, hint);
    }

    function voiceText(label, key, value, hint) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'ae-input';
      input.value = Array.isArray(value) ? value.join(', ') : value;
      input.maxLength = 512;
      input.addEventListener('change', () => store.setSetting(key, input.value));
      if (key === 'wakeWords') input.id = 'lxWakeWordsInput';
      return voiceField(label, input, hint);
    }

    function speechButton(title, onClick) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ae-btn ae-btn-secondary ae-btn-sm';
      button.textContent = title;
      button.addEventListener('click', onClick);
      return button;
    }

    function voiceRange(label, key, fallback, min, max, format) {
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = min;
      slider.max = max;
      slider.step = 0.05;
      slider.value = store.state.settings[key] ?? fallback;
      const value = document.createElement('output');
      value.textContent = format(Number(slider.value));
      slider.addEventListener('input', () => { value.textContent = format(Number(slider.value)); });
      slider.addEventListener('change', () => store.setSetting(key, Number(slider.value)));
      const field = voiceField(label, slider);
      field.append(value);
      return field;
    }

    async function previewVoice(status) {
      status.textContent = 'Воспроизводится…';
      const result = await bridge.call('voiceTest').catch(() => null);
      status.textContent = result?.ok ? 'Прослушивание завершилось.' : result?.error || 'Не удалось воспроизвести голос.';
    }

    async function fetchMicrophones(select, current) {
      const devices = await bridge.call('voiceMicrophones').catch(() => []);
      select.replaceChildren(new Option('По умолчанию в Windows', ''));
      for (const device of devices || []) select.add(new Option(device.title, device.id));
      if (current && !Array.from(select.options).some((item) => item.value === current)) {
        select.add(new Option('Выбранный микрофон', current));
      }
      select.value = current;
    }

    function renderVoiceInput() {
      const wrap = document.createElement('div');
      wrap.className = 'ae-stack';
      if (!matchesSearch('Голосовой ввод распознавание микрофон диктовка язык обращение префикс джарвис подтверждение')) return wrap;
      const s = store.state.settings;
      const panel = makePanel('Голосовой ввод');
      const modelRow = document.createElement('div');
      modelRow.className = 'ae-set-row';
      const modelStatus = document.createElement('span');
      modelStatus.className = 'ae-item-meta';
      modelStatus.setAttribute('role', 'status');
      modelStatus.textContent = s.speechModelInstalled ? 'Локальный движок готов' : 'Локальный движок нужен для работы без интернета';
      const download = speechButton('Скачать · 214 МБ', async () => {
        if (modelBusy) return;
        modelBusy = true;
        download.disabled = true;
        modelStatus.textContent = 'Начинаю загрузку…';
        const result = await bridge.call('voiceModelDownload').catch(() => null);
        modelBusy = false;
        modelStatus.textContent = result?.ok ? 'Локальный движок готов' : result?.error || 'Загрузка не удалась.';
        download.disabled = false;
        if (result?.ok) await store.refreshSettings();
      });
      download.hidden = s.speechModelInstalled === true;
      download.disabled = modelBusy;
      const folder = speechButton('Папка модели', async () => {
        const result = await bridge.call('voiceModelFolder').catch(() => null);
        if (result?.ok) await store.refreshSettings();
        else if (result?.error) modelStatus.textContent = result.error;
      });
      folder.title = s.sttModelFolder || 'Папка данных Nox';
      modelMessage = modelStatus;
      modelRow.append(modelStatus, download, folder);

      const mic = document.createElement('select');
      mic.className = 'ae-select';
      mic.add(new Option('По умолчанию в Windows', ''));
      mic.addEventListener('change', () => store.setSetting('microphone', mic.value));
      fetchMicrophones(mic, s.microphone || '');
      const modes = document.createElement('div');
      modes.className = 'ae-head-actions ae-voice-modes';
      modes.setAttribute('role', 'group');
      modes.setAttribute('aria-label', 'Режим микрофона');
      for (const [id, title] of [['listening', 'Слушаю'], ['quiet', 'Только имя'], ['off', 'Микрофон выкл']]) {
        const button = speechButton(title, async () => {
          await bridge.call('dictationMode', id).catch(() => {});
          await store.refreshDictation();
        });
        button.disabled = s.dictation === false;
        button.setAttribute('aria-pressed', String((store.state.dictation.mode || 'off') === id));
        modes.append(button);
      }
      panel.append(
        voiceSelect('Распознавание речи', 'sttEngine', [['auto', 'Авто'], ['local', 'Локальное'], ['cloud', 'Облачное']], 'auto',
          'В облачном режиме аудио отправляется настроенному сервису. При потере связи используется локальный движок.'),
        ...(s.sttEngine === 'auto' || !s.sttEngine ? [
          makeToggleRow('Разрешить облако в режиме «Авто»', s.speechCloudAvailable ? '' : 'Облачное распознавание пока не настроено',
            s.sttCloudAllowed, (value) => store.setSetting('sttCloudAllowed', value)),
        ] : []),
        modelRow,
        voiceSelect('Язык распознавания', 'sttLanguage', [['ru', 'Русский'], ['auto', 'Авто'], ['en', 'English']], 'ru',
          'Локальный движок поддерживает русский язык.'),
        voiceField('Микрофон', mic),
        ...(s.dictation === false ? [makeToggleRow('Включить голосовой ввод', '', false, (value) => store.setSetting('dictation', value))] : []),
        modes,
        makeToggleRow('Автовключение микрофона', '', s.alwaysListen, (value) => store.setSetting('alwaysListen', value)),
        voiceText('Обращение (префикс)', 'wakeWords', s.wakeWords ?? 'джарвис, жарвис, сэр',
          'Несколько вариантов через запятую. Пустое поле отключает требование обращаться по имени.'),
        makeToggleRow('Режим префикса', 'Для голосовой команды нужно обращение.', s.prefixMode, (value) => store.setSetting('prefixMode', value)),
        makeToggleRow('Оверлей команды', 'Показывает распознанную команду поверх окон.', s.commandOverlay !== false, (value) => store.setSetting('commandOverlay', value)),
        makeToggleRow('Диктовка в любое поле (Ctrl+Alt+D)', '', s.fieldDictation, (value) => store.setSetting('fieldDictation', value)),
        voiceText('Слова «да»', 'voiceYes', s.voiceYes ?? 'да, правильно, подтверждаю'),
        voiceText('Слова «нет»', 'voiceNo', s.voiceNo ?? 'нет, отмена, отменить'),
        voiceText('Связки голосовых команд', 'voiceLinkWords', s.voiceLinkWords ?? 'и, затем, потом, после этого')
      );
      wrap.append(panel);
      return wrap;
    }

    function renderVoiceOutput() {
      const wrap = document.createElement('div');
      wrap.className = 'ae-stack';
      if (!matchesSearch('Озвучка облачная голос ответы громкость тихий режим')) return wrap;
      const s = store.state.settings;
      const panel = makePanel('Озвучка');
      const cloud = s.voiceOutput === 'cloud';
      panel.append(voiceSelect('Режим озвучки', 'voiceOutput', [
        ['off', 'Выключена (по умолчанию)'], ['cloud', 'Облачная'],
      ], 'off', cloud ? 'Текст для озвучки передаётся в облако. Ответы остаются в чате.' : 'Ответы всегда остаются в чате.'));
      if (cloud) {
        const status = document.createElement('p');
        status.className = 'ae-item-meta';
        status.setAttribute('role', 'status');
        if (!s.voiceCloudAvailable) status.textContent = 'Облачная озвучка не настроена.';
        const actions = document.createElement('div');
        actions.className = 'ae-head-actions ae-mt-sm';
        const preview = speechButton('Проверить озвучку', () => previewVoice(status));
        preview.disabled = !s.voiceCloudAvailable || s.quiet;
        actions.append(preview);
        panel.append(
          makeToggleRow('Тихий режим', '', s.quiet, (value) => store.setSetting('quiet', value)),
          voiceRange('Громкость речи', 'voiceVolume', 0.8, 0, 1, (value) => Math.round(value * 100) + '%'),
          actions,
          status,
        );
      }
      wrap.append(panel);
      return wrap;
    }

    function renderBody() {
      for (const [id, b] of tabBtns.entries()) {
        const active = !searchQuery && id === section;
        b.classList.toggle('is-active', active);
        if (active) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      }
      destroyPreview();
      body.replaceChildren();
      if (searchQuery) {
        const heading = document.createElement('h2');
        heading.className = 'ae-section-heading';
        heading.textContent = 'Результаты поиска';
        body.append(heading);
        const matches = [renderWorkshop(section), renderGeneral(), renderMemoryAndPlans(), renderVoiceInput(), renderVoiceOutput()].filter((group) => group.childElementCount > 0);
        if (matches.length) body.append(...matches);
        else {
          const empty = document.createElement('p');
          empty.className = 'ae-empty-pane';
          empty.textContent = 'Настройки не найдены. Попробуйте другой запрос.';
          empty.setAttribute('role', 'status');
          body.append(empty);
        }
      } else if (['workshop', 'window', 'appearance'].includes(section)) body.append(renderWorkshop(section));
      else if (section === 'general') body.append(renderGeneral());
      else if (section === 'memory') body.append(renderMemoryAndPlans());
      else if (section === 'voice') body.append(renderVoiceInput());
      else if (section === 'speech') body.append(renderVoiceOutput());
    }

    async function loadQuickHotkey() {
      try {
        quickHotkeyState = bridge.has('quickHotkey') ? (await bridge.call('quickHotkey')) || null : null;
      } catch {
        quickHotkeyState = null;
      }
    }

    function buildRenderSig(st) {
      const s = st.settings || {};
      const snap = lib ? lib.getSnapshot() : null;
      return [
        section,
        searchQuery,
        snap ? snap.activeId : '',
        document.documentElement.dataset.theme || '',
        typeof T?.getAccent === 'function' ? T.getAccent() : '',
        quickHotkeyState?.configured,
        quickHotkeyState?.registered,
        quickHotkeyState === null,
        s.sttEngine, s.sttLanguage, s.sttCloudAllowed, s.speechCloudAvailable, s.speechModelInstalled,
        s.sttModelFolder, s.microphone, s.commandOverlay, s.voiceYes, s.voiceNo, s.voiceLinkWords,
        s.voiceOutput, s.voiceCloudAvailable, s.quiet,
        (s.connectedFolders || []).join('|'),
        s.motion !== false ? '1' : '0',
        s.autoStart ? '1' : '0',
        s.alwaysOnTop ? '1' : '0',
        s.screenAuto ? '1' : '0',
        s.memoryAuto !== false ? '1' : '0',
        s.terseReplies !== false ? '1' : '0',
        s.clipboardHistory ? '1' : '0',
        s.dictation ? '1' : '0',
        s.alwaysListen ? '1' : '0',
        s.prefixMode ? '1' : '0',
        Array.isArray(s.wakeWords) ? s.wakeWords.join('|') : String(s.wakeWords || ''),
        s.fieldDictation ? '1' : '0',
        s.replyStyle || '',
        s.addressAs || '',
        s.addressName || '',
        s.assistantPersona || '',
        s.city || '',
        s.musicService || '',
        s.keepAwake || '',
        s.restEnabled ? '1' : '0',
        s.restInterval ?? '',
        s.voiceVolume ?? '',
        s.desktopOverlay ? '1' : '0',
        st.dictation ? st.dictation.mode : '',
      ].join('::');
    }

    function render(st) {
      const show = st.route === 'settings';
      const wasHidden = root.hidden;
      root.hidden = !show;
      if (!show) {
        lastSig = '';
        destroyPreview();
        return;
      }
      if (wasHidden) loadQuickHotkey().then(() => { if (!root.hidden) render(store.state); });
      if ((wasHidden || section === 'memory') && !memItems.length && !calInfo) {
        loadMemoryData().then(() => { if (!root.hidden && section === 'memory') renderBody(); });
      }
      const sig = buildRenderSig(st);
      if (wasHidden || sig !== lastSig) {
        lastSig = sig;
        if (section === 'memory') {
          loadMemoryData().then(() => { if (!root.hidden && section === 'memory') renderBody(); });
        }
        renderBody();
      }
    }

    return {
      el: root,
      openSection: (target) => {
        if (target && tabBtns.has(target)) section = target;
        clearSearch();
        root.scrollTop = 0;
        lastSig = '';
        store.setRoute('settings');
        render(store.state);
        const btn = tabBtns.get(section);
        if (btn) btn.focus();
      },
      openVoiceSettings: (target = 'voice') => {
        section = target === 'speech' ? 'speech' : 'voice';
        clearSearch();
        root.scrollTop = 0;
        lastSig = '';
        store.setRoute('settings');
        render(store.state);
        tabBtns.get(section).focus();
      },
      render,
      destroy: () => {
        unsubLib();
        unsubModelProgress?.();
        destroyPreview();
      },
    };
  }

  window.NoxAetherSettingsView = { createSettingsView };
})();
