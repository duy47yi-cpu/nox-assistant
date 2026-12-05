'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normalizeQuickHotkey } = require('../src/control/quick-hotkey');

const APP = path.join(__dirname, '..');
const SETTINGS_SOURCE = fs.readFileSync(path.join(APP, 'renderer/aether/components/settings-view.js'), 'utf8');
const AI_MODAL_SOURCE = fs.readFileSync(path.join(APP, 'renderer/aether/components/ai-modal.js'), 'utf8');

function descendants(root) {
  return (root.children || []).filter((child) => child instanceof FakeNode).flatMap((child) => [child, ...descendants(child)]);
}

function matches(node, selector) {
  const parts = selector.trim().split(/\s+/);
  const simple = (el, part) => {
    if (!(el instanceof FakeNode)) return false;
    if (part.startsWith('.')) return el.classList.contains(part.slice(1));
    if (part.startsWith('#')) return el.id === part.slice(1);
    return el.tagName.toLowerCase() === part.toLowerCase();
  };
  if (!simple(node, parts.at(-1))) return false;
  let current = node.parent;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    while (current && !simple(current, parts[i])) current = current.parent;
    if (!current) return false;
    current = current.parent;
  }
  return true;
}

class FakeClassList {
  constructor(node) { this.node = node; }
  values() { return String(this.node.attributes.class || '').split(/\s+/).filter(Boolean); }
  add(...names) { this.node.attributes.class = [...new Set([...this.values(), ...names])].join(' '); }
  remove(...names) { this.node.attributes.class = this.values().filter((name) => !names.includes(name)).join(' '); }
  contains(name) { return this.values().includes(name); }
  toggle(name, force) {
    const next = force === undefined ? !this.contains(name) : Boolean(force);
    if (next) this.add(name);
    else this.remove(name);
    return next;
  }
}

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parent = null;
    this.attributes = {};
    this.listeners = new Map();
    this.classList = new FakeClassList(this);
    this.dataset = new Proxy({}, {
      get: (_target, key) => this.getAttribute(`data-${String(key).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`) ?? undefined,
      set: (_target, key, value) => { this.setAttribute(`data-${String(key).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, value); return true; },
    });
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.selected = false;
    this.value = '';
    this.type = '';
    this.title = '';
    this.placeholder = '';
    this.scrollTop = 0;
    this.options = [];
    this._text = '';
    this.isConnected = false;
  }
  get value() { return this._value ?? ''; }
  set value(value) { this._value = String(value ?? ''); }
  get id() { return this.attributes.id || ''; }
  set id(value) { this.attributes.id = String(value); }
  get className() { return this.attributes.class || ''; }
  set className(value) { this.attributes.class = String(value); }
  get childElementCount() { return this.children.filter((child) => child instanceof FakeNode).length; }
  get firstElementChild() { return this.children.find((child) => child instanceof FakeNode) || null; }
  get textContent() { return this._text + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.children = []; this._text = String(value ?? ''); }
  append(...nodes) {
    for (const node of nodes) {
      if (node == null) continue;
      if (typeof node === 'string') this._text += node;
      else {
        node.remove();
        node.parent = this;
        this.children.push(node);
      }
    }
  }
  add(node) {
    this.options.push(node);
    this.append(node);
    if (node.selected) this._value = node.value;
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.options = [];
    this._text = '';
    this.append(...nodes);
  }
  remove() {
    if (!this.parent) return;
    this.parent.removeChild(this);
    this.parent = null;
  }
  removeChild(node) {
    this.children = this.children.filter((child) => child !== node);
    this.options = this.options.filter((item) => item !== node);
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  fire(type, event = {}) {
    return [...(this.listeners.get(type) || [])].map((fn) => fn({ target: this, preventDefault() {}, stopPropagation() {}, ...event }));
  }
  click() { if (!this.disabled) this.fire('click'); }
  focus() { this.focused = true; }
  querySelectorAll(selector) { return descendants(this).filter((node) => matches(node, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  contains(node) {
    for (let current = node; current; current = current.parent) if (current === this) return true;
    return false;
  }
  getBoundingClientRect() { return { width: 800, height: 600, left: 0, top: 0 }; }
}

function makeDocument() {
  const doc = {
    documentElement: new FakeNode('html'),
    body: new FakeNode('body'),
    activeElement: null,
    listeners: new Map(),
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (_ns, tag) => new FakeNode(tag),
    createTextNode: (text) => { const node = new FakeNode('#text'); node.textContent = text; return node; },
    getElementById(id) { return [doc.documentElement, ...descendants(doc.documentElement)].find((node) => node.id === id) || null; },
    querySelector(selector) { return matches(doc.documentElement, selector) ? doc.documentElement : descendants(doc.documentElement).find((node) => matches(node, selector)) || null; },
    querySelectorAll(selector) { return descendants(doc.documentElement).filter((node) => matches(node, selector)); },
    addEventListener(type, fn) {
      if (!doc.listeners.has(type)) doc.listeners.set(type, []);
      doc.listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) { doc.listeners.set(type, (doc.listeners.get(type) || []).filter((item) => item !== fn)); },
    dispatchEvent(event) { for (const fn of doc.listeners.get(event.type) || []) fn(event); },
  };
  doc.documentElement.dataset.theme = 'dark';
  doc.documentElement.dataset.animations = 'on';
  doc.body.parent = doc.documentElement;
  doc.documentElement.children.push(doc.body);
  return doc;
}

function setup({ settings = {}, tier = 'fast', tierResult = true, tierError = '' } = {}) {
  const document = makeDocument();
  const calls = [];
  const toasts = [];
  const saved = new Map();
  const look = {};
  const orbConfigs = new Map([
    ['nox:wire', { speed: 0.5 }],
    ['nox:nox', { speed: 0.3 }],
    ['aether:astrolabe', { speed: 0.5 }],
    ['aether:horizon', { speed: 0.5 }],
    ['aether:aperture', { speed: 0.5 }],
    ['aether:mercury', { speed: 0.5 }],
  ]);
  const snapshot = {
    activeId: 'nox:wire',
    colorMode: 'theme',
    activeSpec: { name: 'Проволока', systemLabel: 'Nox', fields: [{ key: 'speed', label: 'Скорость', kind: 'range', min: 0, max: 1, step: 0.05 }], presets: {} },
    activeSettings: orbConfigs.get('nox:wire'),
    orbs: [
      { id: 'nox:wire', name: 'Проволока', systemLabel: 'Nox', variant: 'wire', subtitle: 'Тонкая сетка' },
      { id: 'nox:nox', name: 'Точки', systemLabel: 'Nox', variant: 'nox', subtitle: 'Точечная сфера' },
    ],
  };
  class Option {
    constructor(text, value) { this.text = String(text); this.value = String(value); this.selected = false; this.parent = null; }
    remove() { if (this.parent) this.parent.options = this.parent.options.filter((item) => item !== this); this.parent = null; }
    get textContent() { return this.text; }
  }
  class Event {
    constructor(type) { this.type = type; }
  }
  const theme = {
    ALL_IDS: ['dark', 'light', 'paper'],
    LIGHT_THEMES: ['light', 'paper'],
    ACCENTS: [{ id: 'theme', name: 'По теме', light: '#14203B', dark: '#14203B' }],
    FXS: { stars: ['Звёзды'] },
    ART_BGS: {},
    BGS: { theme: ['По теме'], solid: ['Плотный'] },
    BLURS: {}, PANELS: {}, ROUNDS: {}, WIN_RADII: {}, BG_BLURS: {},
    FONTS: { ui: {}, head: {}, reply: {}, mono: {} },
    SIZES: { m: ['Средний'] },
    FONT_PAIRS: [],
    getAccent: () => 'theme',
    getAccentInfo: () => ({ applied: '', adjusted: false }),
    getLook: () => ({ ...look }),
    setLook: (patch) => Object.assign(look, patch),
    apply: (id) => { document.documentElement.dataset.theme = id; saved.set('theme', id); },
    setAccent: (id) => saved.set('accent', id),
    normHex: (value) => value,
    sanitizeLook: (value) => value,
    resetAppearance() {}, resetToTheme() {},
  };
  const library = {
    COLOR_MODES: [],
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    setActive(id) {
      if (!orbConfigs.has(id)) return false;
      snapshot.activeId = id;
      snapshot.activeSpec = { ...snapshot.activeSpec, name: id === 'nox:nox' ? 'Точки' : 'Проволока' };
      snapshot.activeSettings = orbConfigs.get(id);
      saved.set('orb', id);
      return true;
    },
    setColorMode(id) { snapshot.colorMode = id; saved.set('orbColor', id); },
    applyPreset() {}, resetOrb() {},
    updateSettings(id, patch) { Object.assign(orbConfigs.get(id), patch); saved.set(`${id}:settings`, { ...orbConfigs.get(id) }); },
    mount: () => ({ destroy() {}, applySettings() {}, setState() {}, setVoice() {}, pulse() {} }),
  };
  const store = {
    state: {
      route: 'chat', tier, thinking: 'medium', dictation: { mode: 'off' },
      settings: { voiceOutput: 'off', terseReplies: true, memoryAuto: true, motion: true, keepAwake: 'off', ...settings },
    },
    notify() {},
    setRoute(route) { this.state.route = route; },
    setSetting: async (key, value) => { calls.push(['setSetting', key, value]); store.state.settings[key] = value; return true; },
    refreshSettings: async () => true,
    refreshDictation: async () => true,
    setTier: async (next) => {
      calls.push(['setModelTier', next]);
      if (tierError) throw new Error(tierError);
      if (!tierResult) return false;
      store.state.tier = next;
      store.state.settings.modelTier = next;
      return true;
    },
    toast: (text, tone = '') => toasts.push([text, tone]),
  };
  const bridge = {
    has: (name) => !['installPack'].includes(name),
    call: async (name, ...args) => {
      calls.push([name, ...args]);
      if (name === 'quickHotkey') return { key: 'Control+Alt+Space', configured: 'Control+Alt+Space', registered: true };
      if (name === 'voiceMicrophones') return [];
      if (name === 'memoryList' || name === 'remindersList') return [];
      if (name === 'calendarState') return null;
      if (name === 'setModelTier') return { ok: true, tier: args[0] };
      return { ok: true };
    },
    errText: (err) => err?.message || String(err || 'Ошибка'),
  };
  const ctx = vm.createContext({
    document, window: null, console, Option, Event, Map, Set, Array, Object, String, Number, Boolean, Date, Math, JSON, Promise, Error, RegExp,
    localStorage: { getItem: (key) => saved.has(key) ? saved.get(key) : null, setItem: (key, value) => saved.set(key, String(value)) },
    getComputedStyle: () => ({ getPropertyValue: () => '#14203B' }),
    requestAnimationFrame: (fn) => fn(), clearTimeout() {}, setTimeout: () => 0,
    HTMLElement: FakeNode,
  });
  ctx.window = ctx;
  ctx.NoxAetherIcons = { icon: () => { const svg = document.createElementNS('', 'svg'); return svg; } };
  ctx.NoxOrbLibrary = library;
  ctx.JarvisTheme = theme;
  vm.runInContext(SETTINGS_SOURCE, ctx, { filename: 'settings-view.js' });
  vm.runInContext(AI_MODAL_SOURCE, ctx, { filename: 'ai-modal.js' });
  const view = ctx.NoxAetherSettingsView.createSettingsView({ store, bridge });
  document.body.append(view.el);
  return { ctx, document, view, store, bridge, calls, toasts, saved, snapshot, orbConfigs, library, theme };
}

function sectionButton(env, id) {
  return env.view.el.querySelectorAll('.ae-settings-nav-btn').find((node) => node.dataset.section === id);
}

function search(env, value) {
  const input = env.view.el.querySelector('.ae-search-wide');
  input.value = value;
  input.fire('input');
}

function toggleByTitle(env, title) {
  const label = descendants(env.view.el).find((node) => node.tagName === 'LABEL' && node.querySelector('strong')?.textContent === title);
  assert.ok(label, `Есть переключатель «${title}»`);
  return label.querySelector('input');
}

function selectByLabel(env, label) {
  const field = descendants(env.view.el).find((node) => node.tagName === 'LABEL' && node.textContent.startsWith(label) && node.querySelector('select'));
  assert.ok(field, `Есть список «${label}»`);
  return field.querySelector('select');
}

test('Aether: семь разделов настроек и открытие нужного раздела', () => {
  const env = setup();
  const labels = env.view.el.querySelectorAll('.ae-settings-nav-btn').map((node) => node.textContent);
  assert.deepEqual(labels, ['Сфера', 'Окно и чат', 'Оформление', 'Основные и доступ', 'Память и планы', 'Голосовой ввод', 'Озвучка']);
  env.view.openSection('general');
  assert.equal(env.store.state.route, 'settings');
  assert.equal(env.view.el.hidden, false);
  assert.equal(sectionButton(env, 'general').getAttribute('aria-current'), 'page');
  assert.match(env.view.el.textContent, /Поведение и стиль ответов/);
});

test('Aether: поиск проходит через разделы, нормализует ё и очищается выбором раздела', () => {
  const env = setup();
  env.view.openSection('general');
  search(env, 'краткие ответы');
  assert.match(env.view.el.textContent, /Краткие ответы по умолчанию/);
  assert.equal(env.view.el.querySelectorAll('.ae-settings-nav-btn.is-active').length, 0);
  search(env, 'теплый');
  assert.match(env.view.el.textContent, /Тёплый кабинет/);
  search(env, 'совершенно отсутствующая настройка');
  assert.match(env.view.el.textContent, /Настройки не найдены/);
  sectionButton(env, 'voice').click();
  assert.equal(env.view.el.querySelector('.ae-search-wide').value, '');
  assert.match(env.view.el.textContent, /Голосовой ввод/);
});

test('Aether: настройки поведения, микрофона и озвучки сохраняют прежние ключи', async () => {
  const env = setup({ settings: { desktopOverlay: false, memoryAuto: false, alwaysListen: false } });
  env.view.openSection('general');
  const overlay = toggleByTitle(env, 'Мини-оверлей поверх других программ');
  assert.equal(overlay.checked, false);
  overlay.checked = true;
  await Promise.all(overlay.fire('change'));
  const memory = toggleByTitle(env, 'Автоматически запоминать важное');
  assert.equal(memory.checked, false);
  memory.checked = true;
  await Promise.all(memory.fire('change'));
  env.view.openSection('voice');
  const mic = toggleByTitle(env, 'Автовключение микрофона');
  mic.checked = true;
  await Promise.all(mic.fire('change'));
  env.view.openSection('speech');
  const voice = selectByLabel(env, 'Режим озвучки');
  assert.equal(voice.value, 'off');
  voice.value = 'cloud';
  await Promise.all(voice.fire('change'));
  assert.deepEqual(env.calls.filter(([name]) => name === 'setSetting'), [
    ['setSetting', 'desktopOverlay', true],
    ['setSetting', 'memoryAuto', true],
    ['setSetting', 'alwaysListen', true],
    ['setSetting', 'voiceOutput', 'cloud'],
  ]);
});

test('Aether: режим «Не спать» сохраняет все три значения', async () => {
  const env = setup({ settings: { keepAwake: 'while-working' } });
  env.view.openSection('general');
  const select = selectByLabel(env, 'Режим «Не спать»');
  assert.equal(select.value, 'while-working');
  assert.deepEqual(select.options.map((option) => option.value), ['off', 'while-working', 'always']);
  select.value = 'always';
  await Promise.all(select.fire('change'));
  assert.deepEqual(env.calls.at(-1), ['setSetting', 'keepAwake', 'always']);
});

test('Aether: занятое сочетание быстрого чата можно заменить пресетом или своим сочетанием', async () => {
  const env = setup();
  const call = env.bridge.call;
  let key = null;
  env.bridge.call = async (name, ...args) => {
    if (name === 'quickHotkey') return { key, configured: key || 'Control+Alt+Space', registered: key !== null };
    if (name === 'setQuickHotkey') {
      const next = normalizeQuickHotkey(args[0]);
      if (next === 'Control+Alt+X') return { ok: false, key, error: 'Сочетание недоступно' };
      key = next;
      return { ok: true, key };
    }
    return call(name, ...args);
  };
  env.view.openSection('general');
  await new Promise(setImmediate);
  const input = env.view.el.querySelector('#quickHotkeyInput');
  const status = env.view.el.querySelector('#quickHotkeyStatus');
  assert.equal(input.value, 'Ctrl+Alt+Space');
  assert.match(status.textContent, /занято/);

  const preset = env.view.el.querySelectorAll('.ae-subtab').find((button) => button.textContent === 'Ctrl+Shift+Space');
  await Promise.all(preset.fire('click'));
  assert.equal(input.value, 'Ctrl+Shift+Space');
  assert.match(status.textContent, /работает/);

  input.value = 'Ctrl+Alt+X';
  await Promise.all(input.parent.fire('submit'));
  assert.equal(key, 'Control+Shift+Space');
  assert.match(status.textContent, /недоступно/);
  input.value = 'Ctrl+Alt+F8';
  await Promise.all(input.parent.fire('submit'));
  assert.equal(key, 'Control+Alt+F8');
  assert.match(status.textContent, /работает/);
});

test('Aether: библиотека сфер переключает вид и сохраняет настройки каждой сферы отдельно', async () => {
  const env = setup();
  env.view.openSection('workshop');
  const points = env.view.el.querySelector('#aeOrbCard_nox_nox');
  assert.ok(points);
  points.click();
  assert.equal(env.snapshot.activeId, 'nox:nox');
  const slider = descendants(env.view.el).find((node) => node.type === 'range');
  slider.value = '0.75';
  await Promise.all(slider.fire('input'));
  assert.equal(env.orbConfigs.get('nox:nox').speed, 0.75);
  assert.equal(env.orbConfigs.get('nox:wire').speed, 0.5);
});

test('Aether: готовые стили переключают зарегистрированные сферы', () => {
  const env = setup();
  env.view.openSection('appearance');
  const expected = {
    studio: 'aether:astrolabe',
    cabinet: 'aether:horizon',
    'classic-nox': 'nox:wire',
    'day-paper': 'aether:aperture',
    scandi: 'aether:mercury',
    'lavender-day': 'aether:mercury',
    'liquid-glass': 'aether:horizon',
    'frost-day': 'aether:aperture',
    'night-oled': 'nox:wire',
  };
  for (const [presetId, orbId] of Object.entries(expected)) {
    const button = env.view.el.querySelectorAll('.ae-style-preset-card').find((card) => card.dataset.stylePreset === presetId);
    assert.ok(button, `Есть готовый стиль «${presetId}»`);
    button.click();
    assert.equal(env.snapshot.activeId, orbId, `Стиль «${presetId}» включает свою сферу`);
    assert.equal(env.saved.get('orb'), orbId);
  }
});

test('Aether: выбор темы сохраняется в формате theme-boot и не теряет применённый вид', async () => {
  const env = setup();
  env.view.openSection('appearance');
  const select = env.view.el.querySelector('#aeThemeSelect');
  select.value = 'light';
  await Promise.all(select.fire('change'));
  assert.equal(env.saved.get('theme'), 'light');
  assert.equal(env.document.documentElement.dataset.theme, 'light');
});

test('Aether: переключатель движения объясняет настройку Windows и сохраняется', async () => {
  const env = setup();
  env.view.openSection('window');
  const motion = toggleByTitle(env, 'Плавные анимации интерфейса и сфер');
  assert.match(motion.parent.textContent, /Настройка Windows «Уменьшение движения» действует всегда/);
  motion.checked = false;
  await Promise.all(motion.fire('change'));
  assert.deepEqual(env.calls.at(-1), ['setSetting', 'motion', false]);
});

test('Nox AI: в модалке только «Быстрая» и «Умная», сохранение идёт одним вызовом', async () => {
  const env = setup();
  const modal = env.ctx.NoxAetherAiModal.createAiModal({ store: env.store, bridge: env.bridge });
  env.document.body.append(modal.el);
  modal.open();
  const cards = modal.el.querySelectorAll('.lx-tier-card');
  assert.deepEqual(cards.map((card) => card.querySelector('.lx-tier-card-title').textContent), ['Быстрая', 'Умная']);
  cards.find((card) => card.dataset.tier === 'smart').click();
  assert.equal(cards.find((card) => card.dataset.tier === 'smart').getAttribute('aria-checked'), 'true');
  await Promise.all(modal.el.querySelector('#lxAiSaveBtn').fire('click'));
  assert.deepEqual(env.calls.filter(([name]) => name === 'setModelTier'), [['setModelTier', 'smart']]);
  assert.equal(env.calls.some(([name, key]) => name === 'setSetting' && key === 'tier'), false);
  assert.equal(env.store.state.tier, 'smart');
  assert.equal(modal.isOpen(), false);
  assert.deepEqual(env.toasts.at(-1), ['Настройки Nox AI сохранены', 'ok']);
});

test('Nox AI: отказ сохранения не показывает успех и оставляет окно открытым', async () => {
  const env = setup({ tierResult: false });
  const modal = env.ctx.NoxAetherAiModal.createAiModal({ store: env.store, bridge: env.bridge });
  env.document.body.append(modal.el);
  modal.open();
  descendants(modal.el).find((node) => node.dataset.tier === 'smart').click();
  const save = modal.el.querySelector('#lxAiSaveBtn');
  const firstClick = save.fire('click')[0];
  save.click();
  await firstClick;
  assert.equal(modal.isOpen(), true);
  assert.equal(env.store.state.tier, 'fast');
  assert.deepEqual(env.calls.filter(([name]) => name === 'setModelTier'), [['setModelTier', 'smart']]);
  assert.equal(env.toasts.some(([, tone]) => tone === 'ok'), false);
  assert.equal(env.toasts.at(-1)[1], 'error');
});

test('Nox AI: сбой связи не закрывает окно с сообщением об успехе', async () => {
  const env = setup({ tierError: 'Связь потеряна' });
  const modal = env.ctx.NoxAetherAiModal.createAiModal({ store: env.store, bridge: env.bridge });
  env.document.body.append(modal.el);
  modal.open();
  descendants(modal.el).find((node) => node.dataset.tier === 'smart').click();
  await Promise.all(modal.el.querySelector('#lxAiSaveBtn').fire('click'));
  assert.equal(modal.isOpen(), true);
  assert.equal(env.toasts.some(([, tone]) => tone === 'ok'), false);
  assert.equal(env.toasts.at(-1)[1], 'error');
});

test('Aether: внешний подбор иллюстраций Wikimedia выключен по умолчанию и раскрывает отправку темы', async () => {
  const env = setup();
  env.view.openSection('general');
  const toggle = toggleByTitle(env, 'Подбирать иллюстрации из Wikimedia Commons');
  assert.equal(toggle.checked, false);
  assert.match(toggle.parent.textContent, /commons\.wikimedia\.org/);
  toggle.checked = true;
  await Promise.all(toggle.fire('change'));
  assert.deepEqual(env.calls.at(-1), ['setSetting', 'chatIllustrations', true]);
});
