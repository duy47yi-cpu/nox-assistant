'use strict';

// Карточка каталога в «Дополнениях» и снимок значков: поведение, которое легко сломать.
// Стиль как у aether-ui: статические проверки исходника + вызов чистых функций,
// которые компонент экспортирует через window.NoxAetherMcpView. Пакеты не нужны.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..');
const AETHER = path.join(APP, 'renderer', 'aether');
const VIEW_FILE = path.join(AETHER, 'components', 'mcp-view.js');
const LOGOS_FILE = path.join(AETHER, 'mcp-logos.js');
const VIEW = fs.readFileSync(VIEW_FILE, 'utf8');
const LOGOS = fs.readFileSync(LOGOS_FILE, 'utf8');

function loadView() {
  const sandbox = { window: {}, console, URL };
  vm.runInNewContext(VIEW, sandbox, { filename: 'mcp-view.js', timeout: 5000 });
  assert.ok(sandbox.window.NoxAetherMcpView, 'mcp-view.js должен экспортировать window.NoxAetherMcpView');
  return sandbox.window.NoxAetherMcpView;
}

function loadLogos() {
  const sandbox = { window: {} };
  vm.runInNewContext(LOGOS, sandbox, { filename: 'mcp-logos.js', timeout: 5000 });
  assert.ok(sandbox.window.NoxMcpLogos, 'mcp-logos.js должен экспортировать window.NoxMcpLogos');
  return sandbox.window.NoxMcpLogos;
}

// Кусок исходника между двумя якорями: так тест не читает чужие части компонента.
function sliceBetween(source, startNeedle, endNeedle, from) {
  const start = source.indexOf(startNeedle, from || 0);
  assert.ok(start >= 0, 'нет якоря: ' + startNeedle);
  const end = source.indexOf(endNeedle, start + startNeedle.length);
  assert.ok(end > start, 'нет второго якоря: ' + endNeedle);
  return source.slice(start, end);
}

test('карточка каталога раскрывается по клику и закрывается повторно', () => {
  assert.match(VIEW, /card\.tabIndex = 0/, 'карточка должна быть доступна с клавиатуры');
  assert.match(VIEW, /card\.setAttribute\('role', 'button'\)/);
  assert.match(VIEW, /card\.setAttribute\('aria-expanded', 'false'\)/, 'у карточки есть честное состояние раскрытия');
  assert.match(VIEW, /details\.hidden = true/, 'детали сначала скрыты');
  assert.match(VIEW, /details\.style\.display = 'none'/);
  assert.match(VIEW, /card\.addEventListener\('click'/, 'клик по карточке раскрывает её');
  assert.match(VIEW, /if \(event\.target\.closest\('button'\)\) return;/, 'кнопка внутри карточки не должна сворачивать её');
  assert.match(VIEW, /if \(details\.contains\(event\.target\)\) return;/, 'клик по тексту деталей не должен закрывать их');
  assert.match(VIEW, /const open = details\.hidden;/, 'переключение идёт по текущему состоянию');
  assert.match(VIEW, /details\.hidden = !open;/);
  assert.match(VIEW, /details\.style\.display = open \? 'flex' : 'none';/);
  assert.match(VIEW, /card\.setAttribute\('aria-expanded', String\(open\)\);/);
  assert.match(VIEW, /event\.key === 'Enter' \|\| event\.key === ' '/, 'Enter/Space тоже раскрывают карточку');
  // Детали добавляются именно в карточку, а не в отдельное окно.
  assert.match(VIEW, /card\.append\(details\);/);
});

test('в раскрытой карточке видны только ИМЕНА envKeys, без значений', () => {
  const view = loadView();
  assert.equal(view.envKeyNames(['GITLAB_PERSONAL_ACCESS_TOKEN']), 'GITLAB_PERSONAL_ACCESS_TOKEN');
  assert.equal(view.envKeyNames(['A_B', 'C_D']), 'A_B, C_D');
  assert.equal(view.envKeyNames([]), '');
  assert.equal(view.envKeyNames(undefined), '');
  assert.equal(view.envKeyNames(['OK', 5, '', null]), 'OK', 'в строку попадают только имена-строки');

  // Детали строятся из envKeys; значений env в компоненте нет вообще.
  assert.match(VIEW, /'Нужны ключи \(только имена\): ' \+ envKeyNames\(service\.envKeys\)/);
  assert.match(VIEW, /Значения в каталоге не хранятся/, 'должно быть сказано, что значений нет');
  assert.doesNotMatch(VIEW, /service\.env\b/, 'значения env не должны попадать в карточку');
  assert.doesNotMatch(VIEW, /entry\.env\b/, 'значения env не должны попадать в карточку');
  assert.doesNotMatch(VIEW, /Object\.values\([^)]*env/, 'значения env не должны перебираться для показа');
});

test('envKeys не пуст — «Добавить» нет, есть «Инструкция»; пуст — «Добавить» есть', () => {
  const view = loadView();
  assert.equal(view.needsKey({ envKeys: ['TOKEN'] }), true);
  assert.equal(view.needsKey({ envKeys: [] }), false);
  assert.equal(view.needsKey({}), false);
  assert.equal(view.needsKey(null), false);

  const footer = sliceBetween(VIEW, 'const footer = document.createElement', 'card.append(footer);');
  const keyBranchStart = footer.indexOf('else if (needsKey(service))');
  assert.ok(keyBranchStart >= 0, 'ветка сервиса с ключами должна проверять needsKey');
  const elseStart = footer.indexOf('} else {', keyBranchStart);
  assert.ok(elseStart > keyBranchStart, 'должна быть ветка для сервиса без ключей');
  const keyBranch = footer.slice(keyBranchStart, elseStart);
  const addBranch = footer.slice(elseStart);
  assert.match(keyBranch, /'нужен ключ'/, 'у сервиса с ключами должна быть честная пометка');
  assert.match(keyBranch, /'Инструкция ↗'/, 'у сервиса с ключами есть инструкция');
  assert.doesNotMatch(keyBranch, /if \(service\.docs\) \{/, 'инструкция должна быть и без ссылки (честный отказ)');
  assert.match(keyBranch, /Инструкция для этого сервиса недоступна/, 'без ссылки честно сказано, что инструкции нет');
  assert.doesNotMatch(keyBranch, /'Добавить'|'Подключить'|addBtn/, 'без ключа кнопки добавления быть не должно');
  assert.match(addBranch, /addBtn\.textContent = service\.transport === 'http' \? 'Подключить' : 'Добавить'/);
  assert.match(addBranch, /'Инструкция ↗'/, 'для сервиса без ключей инструкция тоже доступна');
  // Имена ключей в ветке с ключами — только через envKeyNames, не через значения.
  assert.match(keyBranch, /envKeyNames\(service\.envKeys\)/);
});

test('отметка «не проверено» показывается только для verified:false', () => {
  const view = loadView();
  assert.equal(view.verificationMark(false), 'не проверено');
  assert.equal(view.verificationMark(true), '');
  assert.equal(view.verificationMark(undefined), 'не проверено');

  assert.match(VIEW, /const verifiedMark = verificationMark\(service\.verified\);/);
  assert.match(VIEW, /if \(verifiedMark\) head\.append\(badge\(verifiedMark, 'warn'\)\);/, 'отметка добавляется условно');
  assert.doesNotMatch(VIEW, /if \(!service\.verified\)/, 'не должно быть старой безусловной ветки');
  // Единственная прямая пометка — строка «Мои подключения», и она тоже условная.
  assert.equal((VIEW.match(/badge\('не проверено'/g) || []).length, 1);
  assert.match(VIEW, /if \(catalogEntry && catalogEntry\.verified === false\) titleRow\.append\(badge\('не проверено', 'warn'\)\);/);
  assert.equal((VIEW.match(/verificationMark\(/g) || []).length >= 2, true);
});

test('mcp-logos.js: в снимке нет внешних URL и сетевых вызовов', () => {
  assert.doesNotMatch(LOGOS, /https?:\/\//i, 'в снимке не должно быть внешних URL');
  assert.doesNotMatch(LOGOS, /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b/, 'никаких сетевых API');
  assert.doesNotMatch(LOGOS, /\brequire\s*\(|\bimport\s*\(/, 'файл не должен ничего подгружать');
  assert.doesNotMatch(LOGOS, /<script|<img|src\s*=/i, 'никаких тегов, загружающих данные');
  assert.match(LOGOS, /CC0 1\.0/, 'должна быть лицензионная пометка');
  assert.match(LOGOS, /товарные знаки их владельцев/, 'должна быть пометка про товарные знаки');
  assert.match(LOGOS, /вручную не править/, 'файл сгенерированный');

  const logos = loadLogos();
  assert.ok(logos.services.length >= 70, 'список сервисов не пустой и не обеднён');
  assert.equal(logos.categories.length, 13);
  for (const service of logos.services) {
    // Адреса в снимке — без схемы: https:// добавляет окно только при явном действии.
    if (service.url) assert.doesNotMatch(service.url, /^https?:\/\//i, service.id + ': url без схемы');
    if (service.docs) assert.doesNotMatch(service.docs, /^https?:\/\//i, service.id + ': docs без схемы');
    assert.equal(service.env, undefined, service.id + ': значений env в снимке нет');
    for (const key of service.envKeys) assert.match(key, /^[A-Za-z_][A-Za-z0-9_]*$/, service.id + ': только имя ');
  }
  assert.ok(Object.keys(logos.brands).length >= 40, 'большинство значков настоящие');
  assert.ok(Object.keys(logos.monograms).length > 0, 'для редких сервисов есть наши монограммы');
});

test('окно добавляет схему только в момент действия и не ходит в сеть само', () => {
  const view = loadView();
  assert.equal(view.withHttps('github.com/modelcontextprotocol/servers'), 'https://github.com/modelcontextprotocol/servers');
  assert.equal(view.withHttps('https://example.com/a'), 'https://example.com/a');
  assert.equal(view.withHttps(''), '');
  assert.match(VIEW, /withHttps\(entry\.docs\)/, 'инструкция открывается через явное действие');
  assert.match(VIEW, /withHttps\(service\.url\)/, 'облачный адрес восстанавливается перед добавлением');
  assert.doesNotMatch(VIEW, /\bfetch\s*\(|\bXMLHttpRequest\b|\bhttps?\.get\s*\(/, 'компонент не ходит в сеть');
});

// ── Минимальный DOM для поведенческих проверок ──────────────────────────────
// Без пакетов: проверяются настоящие обработчики компонента, а не текст исходника.
class FakeNode {
  constructor(tag = 'div', ownerDocument = null) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this.dataset = Object.create(null);
    this.listeners = Object.create(null);
    this.style = Object.create(null);
    this.value = '';
    this.disabled = false;
    this.hidden = false;
    this._text = '';
    this.tabIndex = -1;
    this.className = '';
    this._classList = null;
    this.classList = this._makeClassList();
  }

  _makeClassList() {
    const node = this;
    const values = () => String(node.className || node.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    const write = (next) => { node.className = next.join(' '); node.setAttribute('class', next.join(' ')); };
    return {
      add(...names) { write([...new Set([...values(), ...names])]); },
      remove(...names) { write(values().filter((name) => !names.includes(name))); },
      contains(name) { return values().includes(name); },
      toggle(name, force) {
        const has = this.contains(name);
        const next = force === undefined ? !has : Boolean(force);
        if (next) this.add(name); else this.remove(name);
        return next;
      },
    };
  }

  append(...nodes) {
    for (let node of nodes) {
      if (node == null || node === false) continue;
      if (typeof node === 'string') {
        this.children.push(node);
        continue;
      }
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const node of this.children) if (node && typeof node !== 'string') node.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }

  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
  }

  remove() { if (this.parentNode) this.parentNode.removeChild(this); }

  setAttribute(name, value) { this.attributes[String(name)] = String(value); }

  getAttribute(name) {
    if (name === 'class') return this.className;
    if (name === 'id') return this.id || null;
    if (Object.prototype.hasOwnProperty.call(this.attributes, name)) return this.attributes[name];
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
      if (Object.prototype.hasOwnProperty.call(this.dataset, key)) return String(this.dataset[key]);
    }
    return null;
  }

  removeAttribute(name) { delete this.attributes[name]; }

  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return Boolean(node._isDocumentRoot);
  }

  get childElementCount() {
    return this.children.filter((node) => node && typeof node !== 'string').length;
  }

  contains(node) {
    for (let cursor = node; cursor; cursor = cursor.parentNode) if (cursor === this) return true;
    return false;
  }

  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (matches(node, selector)) return node;
    return null;
  }

  matches(selector) { return matches(this, selector); }

  querySelector(selector) { return findAll(this, selector)[0] || null; }

  querySelectorAll(selector) { return findAll(this, selector); }

  addEventListener(type, handler, capture = false) {
    (this.listeners[type] ||= []).push({ handler, capture: Boolean(capture) });
  }

  dispatch(type, init = {}) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      key: '',
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...init,
    };
    for (const item of [...(this.listeners[type] || [])]) {
      item.handler.call(this, event);
      if (event.propagationStopped) break;
    }
    return event;
  }

  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  click() { if (!this.disabled) this.dispatch('click'); }
  scrollIntoView() {}

  get textContent() {
    return this._text + this.children.map((node) => typeof node === 'string' ? node : node.textContent).join('');
  }

  set textContent(value) {
    this._text = String(value);
    for (const node of this.children) if (node && typeof node !== 'string') node.parentNode = null;
    this.children = [];
  }
}

function selectorParts(selector) {
  return String(selector).split(',').map((part) => part.trim()).filter(Boolean);
}

function matches(node, selector) {
  if (!node || typeof node === 'string') return false;
  return selectorParts(selector).some((part) => {
    let source = part;
    source = source.replace(/:not\(\[tabindex=["']-1["']\]\)/g, '');
    const tagAttribute = source.match(/^([A-Za-z][\w-]*)\[([\w-]+)(?:=["']([^"']*)["'])?\]$/);
    if (tagAttribute) {
      if (node.tagName !== tagAttribute[1].toUpperCase()) return false;
      const actual = node.getAttribute(tagAttribute[2]);
      return actual !== null && (tagAttribute[3] === undefined || actual === tagAttribute[3]);
    }
    const attribute = source.match(/^\[([\w-]+)(?:=["']([^"']*)["'])?\]$/);
    if (attribute) {
      const actual = node.getAttribute(attribute[1]);
      return actual !== null && (attribute[2] === undefined || actual === attribute[2]);
    }
    if (source.startsWith('#')) return (node.id || null) === source.slice(1);
    if (source.startsWith('.')) return node.classList.contains(source.slice(1));
    return node.tagName === source.toUpperCase();
  });
}

function findAll(root, selector) {
  const result = [];
  const visit = (node) => {
    for (const child of node.children) {
      if (typeof child === 'string') continue;
      if (matches(child, selector)) result.push(child);
      visit(child);
    }
  };
  visit(root);
  return result;
}

function makeDocument() {
  const document = new FakeNode('document');
  document._isDocumentRoot = true;
  document.activeElement = null;
  document.createElement = (tag) => new FakeNode(tag, document);
  document.createElementNS = (_namespace, tag) => new FakeNode(tag, document);
  document.createTextNode = (text) => {
    const node = new FakeNode('#text', document);
    node._text = String(text);
    return node;
  };
  document.head = document.createElement('head');
  document.body = document.createElement('body');
  document.append(document.head);
  document.append(document.body);
  document.querySelector = (selector) => findAll(document, selector)[0] || null;
  document.querySelectorAll = (selector) => findAll(document, selector);
  document.getElementById = (id) => findAll(document, `#${id}`)[0] || null;
  return document;
}

function textOf(node) { return node ? node.textContent.replace(/\s+/g, ' ').trim() : ''; }
function byText(root, text) { return findAll(root, 'button, a').find((node) => textOf(node) === text) || null; }
function byAttribute(root, name, value) { return findAll(root, `[${name}]`).find((node) => node.getAttribute(name) === value) || null; }
function setInput(node, value) { node.value = value; node.dispatch('input'); }
function click(node) { assert.ok(node, 'ожидалась кнопка'); node.dispatch('click'); }
async function settle() { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)); }

function makeView({ bridge = {}, state = {}, settings = {}, logos = null } = {}) {
  const document = makeDocument();
  const calls = [];
  const toasts = [];
  const intervals = [];
  const clearedIntervals = [];
  const api = {
    has: (name) => typeof bridge[name] === 'function',
    call: async (name, ...args) => {
      calls.push([name, ...args]);
      return bridge[name](...args);
    },
    errText: (error) => typeof error === 'string' ? error : String(error?.message || error || 'Ошибка'),
  };
  const store = {
    state: { settings },
    toast: (text, kind = '') => toasts.push({ text: String(text), kind }),
  };
  const sandbox = {
    window: {
      NoxMcpLogos: logos || { service: () => null, brand: () => null, monogram: (name) => name.slice(0, 1) },
      NoxAetherIcons: { icon: (name) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('data-icon', name);
        return svg;
      } },
      requestAnimationFrame: (fn) => fn(),
      setTimeout,
      clearTimeout,
      setInterval: (fn, ms) => { const id = intervals.length + 1; intervals.push({ id, fn, ms }); return id; },
      clearInterval: (id) => clearedIntervals.push(id),
    },
    document,
    URL,
    console,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(VIEW, sandbox, { filename: 'mcp-view.js', timeout: 5000 });
  const exported = sandbox.window.NoxAetherMcpView;
  const view = exported.createMcpView({ store, bridge: api, onSendPrompt() {}, onOpenDraftCommand() {} });
  document.body.append(view.el);
  return {
    document, view, exported, api, calls, toasts, intervals, clearedIntervals, state,
    show: async () => { view.render({ ...state, route: 'mcp', tab: 'mcp' }); await settle(); },
    hide: () => view.render({ ...state, route: 'chat', tab: 'chat' }),
  };
}

function installedServers() {
  return [
    {
      name: 'work', target: 'https://work.example/mcp', transport: 'http', status: 'connected',
      protocolVersion: '2025-06-18', serverInfo: { name: 'Work MCP', version: '1.4.0' },
      capabilities: { tools: { listChanged: true }, resources: { subscribe: true } },
      tools: [{ name: 'search', title: 'Поиск документов', description: 'Находит заметки', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }],
      toolCount: 1,
    },
    {
      name: 'broken', target: 'node broken.js', transport: 'stdio', status: 'error',
      error: 'Не запускается', capabilities: {}, tools: [], toolCount: 0,
    },
    {
      name: 'paused', target: 'node paused.js', transport: 'stdio', disabled: true,
      capabilities: {}, tools: [], toolCount: 0,
    },
  ];
}

test('состояние и фильтры подключений: status важнее старых полей, ошибка видна отдельно', () => {
  const exported = loadView();
  assert.equal(exported.serverStatus({ disabled: true, status: 'connected' }), 'connected');
  assert.equal(exported.serverStatus({ connected: true, status: 'error', error: 'сбой' }), 'error');
  assert.equal(exported.serverStatus({ disabled: true }), 'disabled');
  assert.equal(exported.serverStatus({ status: 'неизвестно', connected: true }), 'legacy');
  assert.equal(exported.serverGroup('drift'), 'connected');
  assert.equal(exported.serverGroup('disabled'), 'configured');
  assert.equal(exported.serverGroup('error'), 'error');
});

test('установленные подключения: поиск, фильтр, обновление и видимая ошибка загрузки', async () => {
  let servers = installedServers();
  let stateResult = { servers };
  const runtime = makeView({
    bridge: {
      mcpState: () => stateResult,
      mailState: () => ({ credentials: true, connected: false }),
    },
  });
  await settle();
  await runtime.show();
  assert.equal(runtime.calls.filter(([name]) => name === 'mcpState').length, 2);

  let cards = findAll(runtime.view.el, '[data-server-name]');
  assert.deepEqual(cards.map((card) => card.dataset.serverName), ['work', 'broken', 'paused']);
  assert.match(textOf(byAttribute(runtime.view.el, 'data-server-name', 'work')), /2025-06-18/);

  const search = runtime.document.getElementById('lxMcpServerSearch');
  setInput(search, 'не запускается');
  cards = findAll(runtime.view.el, '[data-server-name]');
  assert.deepEqual(cards.map((card) => card.dataset.serverName), ['broken']);
  setInput(search, '');
  const filter = runtime.document.getElementById('lxMcpStatusFilter');
  filter.value = 'error';
  filter.dispatch('change');
  assert.deepEqual(findAll(runtime.view.el, '[data-server-name]').map((card) => card.dataset.serverName), ['broken']);
  filter.value = 'configured';
  filter.dispatch('change');
  assert.deepEqual(findAll(runtime.view.el, '[data-server-name]').map((card) => card.dataset.serverName), ['paused']);
  filter.value = 'all';
  filter.dispatch('change');

  servers = [servers[0], { name: 'new', target: 'node new.js', status: 'idle' }];
  stateResult = { servers };
  click(runtime.document.getElementById('lxMcpReload'));
  await settle();
  assert.deepEqual(findAll(runtime.view.el, '[data-server-name]').map((card) => card.dataset.serverName), ['work', 'new']);
  assert.equal(runtime.document.getElementById('lxMcpLoadError'), null);

  stateResult = { ok: false, error: 'Мост не ответил' };
  click(runtime.document.getElementById('lxMcpReload'));
  await settle();
  const error = runtime.document.getElementById('lxMcpLoadError');
  assert.ok(error, 'ошибка загрузки должна быть видимой');
  assert.match(textOf(error), /Мост не ответил/);
  assert.deepEqual(findAll(runtime.view.el, '[data-server-name]').map((card) => card.dataset.serverName), ['work', 'new'], 'прежний список остаётся как последнее известное состояние');
  stateResult = { servers: installedServers() };
  click(runtime.document.getElementById('lxMcpRetryLoad'));
  await settle();
  assert.equal(runtime.document.getElementById('lxMcpLoadError'), null);
  assert.deepEqual(findAll(runtime.view.el, '[data-server-name]').map((card) => card.dataset.serverName), ['work', 'broken', 'paused']);
});

test('опрос идёт только пока раздел видим, с интервалом 3000 мс', async () => {
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers: installedServers() }),
    mailState: () => ({ credentials: false, connected: false }),
  } });
  await settle();
  assert.equal(runtime.intervals.length, 0);
  await runtime.show();
  assert.equal(runtime.intervals.length, 1);
  assert.equal(runtime.intervals[0].ms, 3000);
  const before = runtime.calls.filter(([name]) => name === 'mcpState').length;
  runtime.hide();
  assert.equal(runtime.clearedIntervals.includes(runtime.intervals[0].id), true);
  runtime.intervals[0].fn();
  await settle();
  assert.equal(runtime.calls.filter(([name]) => name === 'mcpState').length, before, 'скрытый экран не опрашивает мост');
});

test('опрос подключений сохраняет фокус на обновлённом элементе', async () => {
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers: installedServers() }),
    mcpRemove() {},
    mailState: () => ({ credentials: false, connected: false }),
  } });
  await settle();
  await runtime.show();

  const before = findAll(runtime.view.el, '[data-server-name]');
  assert.equal(before.length, 3);
  const target = byAttribute(before[2], 'data-focus-key', 'remove:paused');
  assert.ok(target, 'кнопка удаления имеет стабильный ключ фокуса');
  target.focus();
  assert.equal(runtime.document.activeElement, target);

  runtime.intervals[0].fn();
  await settle();
  await settle();

  const after = findAll(runtime.view.el, '[data-server-name]');
  assert.equal(after.length, 3);
  const restored = byAttribute(after[2], 'data-focus-key', 'remove:paused');
  assert.ok(restored);
  assert.notEqual(restored, target, 'карточки действительно пересозданы опросом');
  assert.equal(runtime.document.activeElement, restored, 'фокус не уходит к body при опросе');
});

for (const [label, focusKey, focusedId] of [
  ['карточку каталога', 'addon:qa-service', ''],
  ['кнопку добавления', 'addon-add:qa-service', ''],
  ['поле поиска', '', 'lxMcpServerSearch'],
]) {
  test('опрос сохраняет фокус на ' + label, async () => {
    const runtime = makeView({
      logos: {
        service: () => null,
        brand: () => null,
        monogram: (name) => name.slice(0, 1),
        categories: [{ id: 'dev', title: 'Разработка' }],
        services: [{ id: 'qa-service', title: 'QA Service', category: 'dev', transport: 'stdio', command: 'node', args: ['qa.js'], description: 'Проверка', envKeys: [], verified: true }],
      },
      bridge: {
        mcpState: () => ({ servers: installedServers() }),
        mailState: () => ({ credentials: false, connected: false }),
      },
    });
    await settle();
    await runtime.show();
    const target = focusedId
      ? runtime.document.getElementById(focusedId)
      : byAttribute(runtime.view.el, 'data-focus-key', focusKey);
    assert.ok(target, 'элемент раздела имеет стабильный ключ фокуса');
    target.focus();

    runtime.intervals[0].fn();
    await settle();
    await settle();

    const restored = focusedId
      ? runtime.document.getElementById(focusedId)
      : byAttribute(runtime.view.el, 'data-focus-key', focusKey);
    assert.ok(restored, 'элемент остался после перерисовки');
    assert.notEqual(restored, target, 'каталог действительно пересоздан опросом');
    assert.equal(runtime.document.activeElement, restored, 'опрос не уводит фокус каталога');
  });
}

test('инспектор показывает протокол, сервер, возможности и схему инструмента; Escape возвращает фокус', async () => {
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers: installedServers() }),
    mailState: () => ({ credentials: false, connected: false }),
  } });
  await settle();
  await runtime.show();
  const card = byAttribute(runtime.view.el, 'data-server-name', 'work');
  const details = findAll(card, 'button').find((button) => textOf(button) === 'Детали');
  details.focus();
  click(details);
  await settle();
  const dialog = runtime.document.getElementById('lxMcpModal');
  assert.ok(dialog);
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  const body = textOf(runtime.document.getElementById('lxMcpModalBody'));
  assert.match(body, /2025-06-18/);
  assert.match(body, /Work MCP/);
  assert.match(body, /1\.4\.0/);
  assert.match(body, /Инструменты/);
  assert.match(body, /resources/);
  assert.match(body, /Поиск документов/);
  assert.match(body, /Находит заметки/);
  assert.match(body, /query/);
  assert.equal(runtime.document.activeElement, runtime.document.getElementById('lxMcpModalClose'));
  runtime.document.dispatch('keydown', { key: 'Tab', target: runtime.document.activeElement });
  runtime.document.dispatch('keydown', { key: 'Escape', target: runtime.document.activeElement });
  await settle();
  assert.equal(runtime.document.getElementById('lxMcpModal'), null);
  const restored = findAll(runtime.view.el, 'button').find((button) => textOf(button) === 'Детали');
  assert.equal(runtime.document.activeElement, restored, 'фокус возвращён кнопке подключения');
});

test('удаление требует точное имя и не объявляет успех при {ok:false,error}', async () => {
  let removeResult = { ok: false, error: 'Нет прав' };
  let servers = installedServers();
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers }),
    mcpRemove: () => removeResult,
    mailState: () => ({ credentials: false, connected: false }),
  } });
  await settle();
  await runtime.show();
  const card = byAttribute(runtime.view.el, 'data-server-name', 'work');
  click(findAll(card, 'button').find((button) => textOf(button) === 'Удалить'));
  const input = runtime.document.getElementById('lxMcpDeleteInput');
  const confirm = runtime.document.getElementById('lxMcpDeleteConfirm');
  assert.equal(confirm.disabled, true);
  setInput(input, 'WORK');
  assert.equal(confirm.disabled, true, 'регистр важен');
  assert.equal(runtime.calls.some(([name]) => name === 'mcpRemove'), false);
  setInput(input, 'work');
  assert.equal(confirm.disabled, false);
  click(confirm);
  await settle();
  assert.equal(runtime.calls.filter(([name]) => name === 'mcpRemove').length, 1);
  assert.match(textOf(runtime.document.getElementById('lxMcpDeleteError')), /Нет прав/);
  assert.ok(runtime.document.getElementById('lxMcpModal'), 'диалог остаётся открытым после отказа');
  assert.equal(runtime.toasts.some((toast) => /удал/i.test(toast.text)), false);

  removeResult = { ok: true, servers: servers.filter((server) => server.name !== 'work') };
  click(confirm);
  await settle();
  assert.equal(runtime.document.getElementById('lxMcpModal'), null);
  assert.equal(byAttribute(runtime.view.el, 'data-server-name', 'work'), null);
  assert.equal(runtime.toasts.some((toast) => /удал/i.test(toast.text)), true);
});

test('drift показывает diff до подтверждения и учитывает возвращённое состояние', async () => {
  let approveResult = { ok: false, error: 'Подтверждение отклонено' };
  let server = {
    name: 'work', target: 'node work.js', status: 'drift',
    drift: { added: ['calendar'], removed: ['mail'], changed: [{ name: 'search', fields: ['description', 'inputSchema'] }] },
    capabilities: { tools: {} }, tools: [], toolCount: 0,
  };
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers: [server] }),
    mcpApprove: () => approveResult,
    mailState: () => ({ credentials: false, connected: false }),
  } });
  await settle();
  await runtime.show();
  const card = byAttribute(runtime.view.el, 'data-server-name', 'work');
  click(findAll(card, 'button').find((button) => textOf(button) === 'Проверить изменения'));
  assert.equal(runtime.calls.some(([name]) => name === 'mcpApprove'), false);
  const diff = textOf(runtime.document.getElementById('lxMcpModalBody'));
  assert.match(diff, /calendar/);
  assert.match(diff, /mail/);
  assert.match(diff, /search/);
  assert.match(diff, /description/);
  assert.match(diff, /inputSchema/);
  click(runtime.document.getElementById('lxMcpDriftConfirm'));
  await settle();
  assert.match(textOf(runtime.document.getElementById('lxMcpDriftError')), /Подтверждение отклонено/);
  assert.equal(runtime.toasts.some((toast) => /подтвержд/i.test(toast.text)), false);

  approveResult = { ok: true, servers: [{ ...server, status: 'connected', drift: undefined }] };
  click(runtime.document.getElementById('lxMcpDriftConfirm'));
  await settle();
  assert.equal(runtime.document.getElementById('lxMcpModal'), null);
  const updated = byAttribute(runtime.view.el, 'data-server-name', 'work');
  assert.equal(updated.dataset.status, 'connected');
  assert.equal(runtime.toasts.some((toast) => /подтвержд/i.test(toast.text)), true);
});

test('повтор ошибочного подключения вызывает mcpToggle(name,false) и не врёт при свежем error', async () => {
  let toggleResult = { ok: false, error: 'Сбой запуска' };
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers: installedServers() }),
    mcpToggle: () => toggleResult,
    mailState: () => ({ credentials: false, connected: false }),
  } });
  await settle();
  await runtime.show();
  const retry = () => {
    const card = byAttribute(runtime.view.el, 'data-server-name', 'broken');
    return findAll(card, 'button').find((button) => textOf(button) === 'Повторить');
  };
  click(retry());
  await settle();
  assert.deepEqual(runtime.calls.find(([name]) => name === 'mcpToggle').slice(1), ['broken', false]);
  assert.equal(runtime.toasts.some((toast) => /подключ/i.test(toast.text) && toast.kind === 'ok'), false);

  toggleResult = { ok: true, servers: [installedServers()[1]] };
  click(retry());
  await settle();
  assert.equal(runtime.toasts.some((toast) => /подключ/i.test(toast.text) && toast.kind === 'ok'), false);
  assert.match(textOf(byAttribute(runtime.view.el, 'data-server-name', 'broken')), /Не запускается/);

  toggleResult = { ok: true, servers: [{ ...installedServers()[1], status: 'connected', error: '' }] };
  click(retry());
  await settle();
  assert.equal(byAttribute(runtime.view.el, 'data-server-name', 'broken').dataset.status, 'connected');
  assert.equal(runtime.toasts.some((toast) => /подключ/i.test(toast.text) && toast.kind === 'ok'), true);
});

test('валидация добавления повторяет границы ядра и ошибка остаётся в форме', async () => {
  const exported = loadView();
  for (const [name, target, args] of [
    ['bad name', 'node', ''],
    ['a'.repeat(41), 'node', ''],
    ['ok', 'https://example.com/mcp', '--flag'],
    ['ok', 'https://user:pass@example.com/mcp', ''],
    ['ok', 'file:///tmp/mcp', ''],
    ['ok', 'node && calc', ''],
    ['ok', 'node', '"не закрыто'],
    ['ok', 'node', '""'],
    ['ok', 'node', 'x'.repeat(1001)],
    ['ok', 'x'.repeat(401), ''],
    ['ok', 'node', Array.from({ length: 41 }, (_, index) => `v${index}`).join(' ')],
  ]) {
    assert.equal(typeof exported.validateAdd(name, target, args), 'string', `${name} / ${target.slice(0, 40)} должен получить ошибку`);
  }
  assert.equal(exported.validateAdd('good_name-1', 'node', ''), '');
  assert.equal(exported.validateAdd('good', 'node', 'server.js --label "рабочая папка"'), '');
  assert.equal(exported.validateAdd('good', 'https://example.com/mcp', ''), '');
  assert.equal(exported.validateAdd('good', 'C:\\Program Files\\nodejs\\node.exe', 'server.js'), '');

  let addResult = { ok: false, error: 'Имя занято' };
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers: installedServers() }),
    mcpAdd: () => addResult,
    mailState: () => ({ credentials: false, connected: false }),
  } });
  await settle();
  await runtime.show();
  click(runtime.document.getElementById('lxMcpAddToggle'));
  runtime.document.getElementById('lxMcpName').value = 'bad name';
  runtime.document.getElementById('lxMcpTarget').value = 'node';
  runtime.document.getElementById('lxMcpAddSubmit').closest('form').dispatch('submit');
  await settle();
  assert.equal(runtime.calls.some(([name]) => name === 'mcpAdd'), false);
  assert.match(textOf(runtime.document.getElementById('lxMcpAddError')), /имя/i);
  assert.equal(runtime.document.getElementById('lxMcpName').getAttribute('aria-invalid'), 'true');

  runtime.document.getElementById('lxMcpName').value = 'fresh';
  setInput(runtime.document.getElementById('lxMcpName'), 'fresh');
  runtime.document.getElementById('lxMcpAddSubmit').closest('form').dispatch('submit');
  await settle();
  assert.match(textOf(runtime.document.getElementById('lxMcpAddError')), /Имя занято/);
  assert.equal(runtime.toasts.some((toast) => /добавлен|подключ/i.test(toast.text) && toast.kind === 'ok'), false);

  addResult = { ok: true, servers: [{ name: 'fresh', target: 'node', status: 'error', error: 'Процесс упал' }] };
  setInput(runtime.document.getElementById('lxMcpName'), 'fresh');
  runtime.document.getElementById('lxMcpAddSubmit').closest('form').dispatch('submit');
  await settle();
  assert.equal(byAttribute(runtime.view.el, 'data-server-name', 'fresh').dataset.status, 'error');
  assert.equal(runtime.toasts.some((toast) => /добавлен.*подключ/i.test(toast.text) && toast.kind === 'ok'), false);
  assert.equal(runtime.toasts.some((toast) => /Процесс упал/.test(toast.text) && toast.kind === 'error'), true);
});

test('Gmail: без credentials вызов заблокирован, с credentials передаётся read=true', async () => {
  let credentials = false;
  let connected = false;
  let connectResult = { ok: false, error: 'Вход отменён' };
  const runtime = makeView({ bridge: {
    mcpState: () => ({ servers: [], catalog: [{ id: 'gmail', name: 'Gmail', description: 'Почта', docs: 'support.google.com', envKeys: [], transport: 'http', target: 'gmail.example/mcp', verified: true }] }),
    mailState: () => ({ credentials, connected }),
    mailConnect: async (read) => {
      if (connectResult.ok && read === true) connected = true;
      return connectResult;
    },
  } });
  await settle();
  await runtime.show();
  let chip = byAttribute(runtime.view.el, 'data-service', 'gmail');
  assert.equal(chip.disabled, true);
  chip.dispatch('click');
  await settle();
  assert.equal(runtime.calls.some(([name]) => name === 'mailConnect'), false);

  credentials = true;
  click(runtime.document.getElementById('lxMcpReload'));
  await settle();
  chip = byAttribute(runtime.view.el, 'data-service', 'gmail');
  assert.equal(chip.disabled, false);
  click(chip);
  await settle();
  assert.deepEqual(runtime.calls.find(([name]) => name === 'mailConnect').slice(1), [true]);
  assert.equal(runtime.toasts.some((toast) => /Вход отменён/.test(toast.text) && toast.kind === 'error'), true);

  connectResult = { ok: true };
  click(byAttribute(runtime.view.el, 'data-service', 'gmail'));
  await settle();
  assert.equal(runtime.toasts.some((toast) => /Gmail.*подключ/i.test(toast.text) && toast.kind === 'ok'), true);
});
