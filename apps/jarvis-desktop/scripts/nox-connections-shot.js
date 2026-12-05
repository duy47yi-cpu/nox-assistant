'use strict';

// Настоящее окно Aether: подключения MCP, локальные сервисы и снимки.
// Запуск: electron scripts/nox-connections-shot.js --mode catalog|details|add|delete|drift|error|chat|commands|empty|qa
//         [--out <png>] [--width 1200] [--height 720] [--fixtures all|base|drift|error]
// Печатает NOX_CONN_SHOT_RESULT <json>. Настройки и данные владельца не читаются.

const fs = require('fs');
const os = require('os');
const path = require('path');

let electron = null;
try { electron = require('electron'); } catch { electron = null; }
if (!electron || typeof electron !== 'object' || !electron.app || typeof electron.app.whenReady !== 'function') {
  console.error('nox-connections-shot: нужен запуск через electron.exe, а не node: снимите ELECTRON_RUN_AS_NODE');
  process.exit(1);
}
const { app, globalShortcut, dialog } = electron;

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const SHOTS_DIR = path.join(REPO_ROOT, 'docs', 'reconstruction', 'phase3', 'connections');
let TIMEOUT_MS = 40000;

function arg(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1] : fallback;
}
function has(name) { return process.argv.includes(`--${name}`); }
function bad(message) {
  console.error(`nox-connections-shot: ${message}`);
  process.exit(2);
}

const width = Number.parseInt(arg('width', '1200'), 10) || 1200;
const height = Number.parseInt(arg('height', '720'), 10) || 720;
if (width < 420 || height < 480) bad('окно меньше минимального 420x480');
const MODES = ['catalog', 'details', 'add', 'delete', 'drift', 'error', 'chat', 'commands', 'empty', 'qa'];
const mode = String(arg('mode', 'catalog')).toLowerCase();
if (!MODES.includes(mode)) bad(`--mode: ${MODES.join('|')}, получено «${arg('mode')}»`);
if (mode === 'qa') TIMEOUT_MS = 150000;
const waitMs = Math.min(20000, Math.max(0, Number.parseInt(arg('wait', '2500'), 10) || 2500));
const outPath = path.resolve(arg('out', '') || path.join(SHOTS_DIR, `connections-${width}x${height}-${mode}.png`));
const dumpPath = arg('dump-geometry', '') ? path.resolve(arg('dump-geometry', '')) : '';
const keepTemp = has('keep-temp');
const keepBanner = has('keep-banner');
const keepFocus = has('keep-focus');
const seedSet = String(arg('fixtures', 'all')).toLowerCase();
if (!['all', 'base', 'drift', 'error'].includes(seedSet)) bad(`--fixtures: all|base|drift|error, получено «${seedSet}»`);

function sweepOldTemp() {
  let entries = [];
  try { entries = fs.readdirSync(os.tmpdir(), { withFileTypes: true }); } catch { return; }
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^nox-connections-shot-/i.test(entry.name)) continue;
    const full = path.join(os.tmpdir(), entry.name);
    try {
      if (now - fs.statSync(full).mtimeMs < 60000) continue;
      fs.rmSync(full, { recursive: true, force: true });
    } catch { /* занят другим запуском */ }
  }
}
sweepOldTemp();

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-connections-shot-'));
const profileDir = path.join(tempRoot, 'profile');
const dataDir = path.join(tempRoot, 'data');
const workspaceDir = path.join(tempRoot, 'workspace');
for (const dir of [profileDir, dataDir, workspaceDir]) fs.mkdirSync(dir, { recursive: true });

const NODE_CANDIDATES = [
  'C:\\Program Files\\nodejs\\node.exe',
  'C:\\Program Files (x86)\\nodejs\\node.exe',
];
let nodeCommand = 'node';
for (const candidate of NODE_CANDIDATES) {
  try { if (fs.existsSync(candidate)) { nodeCommand = candidate; break; } } catch { /* используем PATH */ }
}
const ECHO_SERVER = [
  "'use strict';",
  "const readline = require('readline');",
  "const TOOLS = [",
  "  { name: 'repeat', title: 'Повтор', description: 'Повторить текст', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },",
  "  { name: 'sum', title: 'Сложить', description: 'Сложить два числа', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } } } },",
  "];",
  "const rl = readline.createInterface({ input: process.stdin });",
  "function send(msg) { process.stdout.write(JSON.stringify(msg) + '\\n'); }",
  "rl.on('line', (line) => {",
  "  const text = String(line || '').trim();",
  "  if (!text) return;",
  "  let msg;",
  "  try { msg = JSON.parse(text); } catch { return; }",
  "  if (!msg || typeof msg !== 'object') return;",
  "  if (msg.method === 'initialize') {",
  "    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'echo-fixture', version: '1.0.0' } } });",
  "    return;",
  "  }",
  "  if (msg.method === 'notifications/initialized') return;",
  "  if (msg.method === 'tools/list') { send({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } }); return; }",
  "  if (msg.method === 'tools/call') {",
  "    const name = msg.params && msg.params.name;",
  "    const args = (msg.params && msg.params.arguments) || {};",
  "    const out = name === 'repeat' ? String(args.text || '') : String((Number(args.a) || 0) + (Number(args.b) || 0));",
  "    send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: out }] } });",
  "    return;",
  "  }",
  "  if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'метод не поддерживается' } });",
  "});",
  "process.stdin.on('end', () => process.exit(0));",
  '',
].join('\n');
const echoPath = path.join(tempRoot, 'echo-server.js');
fs.writeFileSync(echoPath, ECHO_SERVER, 'utf8');

const nowIso = new Date().toISOString();
const mcpServers = {};
if (seedSet === 'all' || seedSet === 'base') {
  mcpServers['echo-check'] = { command: nodeCommand, args: [echoPath] };
  mcpServers['bad-path'] = { command: 'nox-no-such-command' };
  mcpServers['off-service'] = { url: 'https://example.com/mcp', disabled: true };
}
if (seedSet === 'all' || seedSet === 'drift') {
  mcpServers['drift-check'] = { command: nodeCommand, args: [echoPath] };
}
if (seedSet === 'drift') {
  delete mcpServers['bad-path'];
  delete mcpServers['off-service'];
}
if (seedSet === 'error') {
  for (const key of Object.keys(mcpServers)) delete mcpServers[key];
  mcpServers['bad-path'] = { command: 'nox-no-such-command' };
}
const mcpToolSnapshots = seedSet === 'all' || seedSet === 'drift'
  ? { 'drift-check': { hash: '0'.repeat(64), at: nowIso, tools: [{ name: 'old_action', title: 'Старое действие', description: '' }] } }
  : {};
if (mode === 'empty') {
  for (const key of Object.keys(mcpServers)) delete mcpServers[key];
  for (const key of Object.keys(mcpToolSnapshots)) delete mcpToolSnapshots[key];
}

fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
  voice: false,
  backgroundModelRuns: false,
  alwaysListen: false,
  dictation: false,
  desktopOverlay: false,
  alwaysOnTop: false,
  motion: true,
  seededBrief: true,
  mcpServers,
  mcpToolSnapshots,
}), 'utf8');
app.setPath('userData', profileDir);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

for (const key of Object.keys(process.env)) {
  if (/^(NOX_|JARVIS_|TELEGRAM_|FISH_|DEEPSEEK_)/i.test(key)) delete process.env[key];
}
require('../src/config/paths').projectRoot = () => tempRoot;

try {
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  dialog.showSaveDialog = async () => ({ canceled: true, filePath: undefined });
  dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  dialog.showMessageBoxSync = () => 0;
  dialog.showErrorBox = () => {};
} catch { /* старые версии Electron */ }
globalShortcut.register = () => true;
globalShortcut.unregister = () => {};
globalShortcut.unregisterAll = () => {};

let finished = false;
let mainWin = null;
let mainShell = '';
let lastView = '';
const consoleErrors = [];
const startedAt = Date.now();

function finish(result) {
  if (finished) return;
  finished = true;
  clearTimeout(deadline);
  const payload = { ...result, shell: result.shell || mainShell, elapsedMs: Date.now() - startedAt };
  if (keepTemp) payload.tempRoot = tempRoot;
  const line = `NOX_CONN_SHOT_RESULT ${JSON.stringify(payload)}\n`;
  const exitCode = result && result.ok ? 0 : 1;
  let closed = false;
  const exit = () => { if (closed) return; closed = true; app.exit(exitCode); };
  try { process.stdout.write(line, () => setTimeout(exit, 30)); } catch { exit(); return; }
  setTimeout(exit, 2000).unref();
}

process.on('exit', () => {
  if (keepTemp) { console.error(`NOX_CONN_SHOT_TEMP ${tempRoot}`); return; }
  try { fs.rmSync(tempRoot, { recursive: true, force: true }); }
  catch { console.error(`NOX_CONN_SHOT_TEMP_REMAINS ${tempRoot}`); }
});
process.on('uncaughtException', (err) => {
  finish({ ok: false, error: `uncaught: ${err && err.message ? err.message : err}` });
});
const deadline = setTimeout(() => {
  finish({ ok: false, error: `timeout: за ${TIMEOUT_MS} мс (окно ${mainWin ? 'найдено' : 'не найдено'}, раздел ${lastView || 'неизвестен'})` });
}, TIMEOUT_MS);

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function js(win, code) { return win.webContents.executeJavaScript(code, true); }
async function waitFor(win, code, { timeout = 15000, interval = 150, label = 'условие' } = {}) {
  const until = Date.now() + timeout;
  let lastError = '';
  while (Date.now() < until) {
    let value;
    try { value = await js(win, code); } catch (err) { lastError = err && err.message ? err.message : String(err); value = null; }
    if (value) return value;
    await sleep(interval);
  }
  throw new Error(`не дождались за ${timeout} мс: ${label}${lastError ? ` (${lastError})` : ''}`);
}
async function settle(win) {
  const page = await js(win, `(async () => {
    if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) {} }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))));
    return { innerWidth, innerHeight, dpr: window.devicePixelRatio || 1, title: document.title };
  })()`).catch(() => ({}));
  const cleaned = await js(win, `(() => {
    const out = { banner: false, blurred: false };
    if (!${keepBanner}) {
      const wrap = document.getElementById('bannerWrap');
      if (wrap && !wrap.hidden) { wrap.hidden = true; out.banner = true; }
    }
    if (!${keepFocus} && document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
      out.blurred = true;
    }
    return out;
  })()`).catch(() => ({}));
  if (cleaned && (cleaned.banner || cleaned.blurred)) await sleep(300);
  return { page, cleaned };
}

const READY_MCP_JS = `(async () => {
  const view = document.querySelector('#aeMcpView');
  if (!view || view.hidden) return false;
  if (window.__noxAether.getRoute() !== 'mcp') return false;
  if (!document.querySelector('#lxAddonsTab_plugins') || !document.querySelector('#lxMcpReload')) return false;
  let state = null;
  try { state = await window.jarvis.mcpState(); } catch (e) { return false; }
  if (!state || !Array.isArray(state.servers)) return false;
  return { rows: document.querySelectorAll('#aeMcpView .lx-mcp-server-card').length, servers: state.servers.length };
})()`;

async function openConnections(win) {
  await waitFor(win, `Boolean(window.__noxAether && window.__noxAether.getRoute && document.querySelector('#aeMcpView'))`, {
    timeout: 20000, label: 'Aether и раздел подключений',
  });
  await js(win, `window.__noxAether.setRoute('mcp')`);
  const ready = await waitFor(win, READY_MCP_JS, { timeout: 25000, interval: 200, label: 'список MCP' });
  if (mode !== 'empty') {
    await waitFor(win, `Array.from(document.querySelectorAll('#aeMcpView .lx-mcp-server-card')).every((card) => card.dataset.status !== 'connecting')`, {
      timeout: 20000, label: 'завершение подключений',
    });
  }
  return ready;
}

function card(name) { return `#aeMcpView .lx-mcp-server-card[data-server-name="${name}"]`; }
function action(name, key) { return `${card(name)} [data-focus-key="${key}:${name}"]`; }
async function click(win, selector) {
  const result = await js(win, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return false;
    el.click();
    return true;
  })()`);
  if (!result) throw new Error(`нет доступного элемента ${selector}`);
}
async function input(win, selector, value) {
  const result = await js(win, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  if (!result) throw new Error(`нет поля ${selector}`);
}
async function status(win, name, expected) {
  await waitFor(win, `(() => { const el = document.querySelector(${JSON.stringify(card(name))}); return el && el.dataset.status === ${JSON.stringify(expected)}; })()`, {
    timeout: 20000, label: `${name}: ${expected}`,
  });
}

async function runQa(win, echoPathValue) {
  const checks = [];
  async function check(name, fn) {
    try {
      const detail = await fn();
      checks.push({ name, ok: true, detail: detail || '' });
    } catch (err) {
      checks.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    }
  }

  await check('1. Открывается только Aether, маршрут mcp', async () => {
    const data = await js(win, `({ route: window.__noxAether.getRoute(), url: location.pathname, visible: !document.querySelector('#aeMcpView').hidden })`);
    if (data.route !== 'mcp' || !data.visible || !/renderer[\\/]aether[\\/]index\.html/.test(data.url)) throw new Error(JSON.stringify(data));
    return data.url;
  });
  await check('2. Живые состояния connected, drift, error и disabled', async () => {
    for (const [name, expected] of [['echo-check', 'connected'], ['drift-check', 'drift'], ['bad-path', 'error'], ['off-service', 'disabled']]) await status(win, name, expected);
    return '4 состояния подтверждены ядром';
  });
  await check('3. Поиск и фильтр подключений', async () => {
    await input(win, '#lxMcpServerSearch', 'echo-check');
    await waitFor(win, `document.querySelectorAll('#aeMcpView .lx-mcp-server-card').length === 1`);
    await input(win, '#lxMcpServerSearch', '');
    await js(win, `(() => { const el = document.querySelector('#lxMcpStatusFilter'); el.value = 'error'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await waitFor(win, `document.querySelectorAll('#aeMcpView .lx-mcp-server-card').length === 1 && document.querySelector('#aeMcpView .lx-mcp-server-card').dataset.serverName === 'bad-path'`);
    await js(win, `(() => { const el = document.querySelector('#lxMcpStatusFilter'); el.value = 'all'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await waitFor(win, `document.querySelectorAll('#aeMcpView .lx-mcp-server-card').length === 4`);
    return 'поиск и фильтр сужают список';
  });
  await check('4. Детали показывают два действия сервиса', async () => {
    await click(win, action('echo-check', 'details'));
    await waitFor(win, `Boolean(document.querySelector('#lxMcpModal') && document.querySelectorAll('#lxMcpModalBody .lx-mcp-tool').length === 2)`);
    const text = await js(win, `document.querySelector('#lxMcpModalBody').textContent`);
    if (!text.includes('Повтор') || !text.includes('Сложить')) throw new Error('список действий неполон');
    await click(win, '#lxMcpModalClose');
  });
  await check('5. Выключение и включение сохраняют состояние', async () => {
    await click(win, action('echo-check', 'toggle'));
    await status(win, 'echo-check', 'disabled');
    await click(win, action('echo-check', 'toggle'));
    await status(win, 'echo-check', 'connected');
    return 'disabled → connected';
  });
  await check('6. Пустая форма показывает ошибку, локальный сервис добавляется', async () => {
    await click(win, '#lxMcpAddToggle');
    await waitFor(win, `Boolean(document.querySelector('#lxMcpAddSubmit'))`);
    await click(win, '#lxMcpAddSubmit');
    await waitFor(win, `Boolean(document.querySelector('#lxMcpAddError') && !document.querySelector('#lxMcpAddError').hidden)`);
    await input(win, '#lxMcpName', 'qa-service');
    await input(win, '#lxMcpTarget', nodeCommand);
    await input(win, '#lxMcpArgs', `"${echoPathValue}"`);
    await click(win, '#lxMcpAddSubmit');
    await status(win, 'qa-service', 'connected');
    return 'настоящий stdio MCP подключён';
  });
  await check('7. Удаление требует точное имя', async () => {
    await click(win, action('qa-service', 'remove'));
    await waitFor(win, `Boolean(document.querySelector('#lxMcpDeleteConfirm') && document.querySelector('#lxMcpDeleteConfirm').disabled)`);
    await input(win, '#lxMcpDeleteInput', 'qa');
    if (!await js(win, `document.querySelector('#lxMcpDeleteConfirm').disabled`)) throw new Error('неверное имя принято');
    await input(win, '#lxMcpDeleteInput', 'qa-service');
    await waitFor(win, `!document.querySelector('#lxMcpDeleteConfirm').disabled`);
    await click(win, '#lxMcpDeleteConfirm');
    await waitFor(win, `!document.querySelector(${JSON.stringify(card('qa-service'))}) && !document.querySelector('#lxMcpModal')`);
  });
  await check('8. Изменения набора действий подтверждаются', async () => {
    await click(win, action('drift-check', 'drift'));
    await waitFor(win, `Boolean(document.querySelector('#lxMcpDriftConfirm'))`);
    await click(win, '#lxMcpDriftConfirm');
    await status(win, 'drift-check', 'connected');
  });
  await check('9. Повтор ошибки остаётся честной ошибкой', async () => {
    await click(win, action('bad-path', 'retry'));
    await waitFor(win, `(() => document.querySelectorAll('.ae-toast.is-error').length > 0 && document.querySelector(${JSON.stringify(card('bad-path'))}).dataset.status === 'error')()`, {
      timeout: 15000, label: 'ошибка повторного подключения',
    });
    const text = await js(win, `Array.from(document.querySelectorAll('.ae-toast.is-error')).map((el) => el.textContent).join(' ')`);
    if (!text.trim()) throw new Error('причина ошибки не показана');
    return text;
  });
  await check('10. Команды и чат открываются без потери подключений', async () => {
    await js(win, `window.__noxAether.setRoute('commands')`);
    await waitFor(win, `window.__noxAether.getRoute() === 'commands' && !document.querySelector('#aeCommandsView').hidden`);
    await js(win, `window.__noxAether.setRoute('chat')`);
    await waitFor(win, `window.__noxAether.getRoute() === 'chat'`);
    await js(win, `window.__noxAether.setRoute('mcp')`);
    await status(win, 'echo-check', 'connected');
    return 'commands → chat → mcp';
  });
  await check('11. Узкое окно 864x520 без горизонтального переполнения', async () => {
    win.setContentSize(864, 520);
    await sleep(500);
    const size = await js(win, `({ width: innerWidth, height: innerHeight, scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, cards: document.querySelectorAll('#aeMcpView .lx-mcp-server-card').length })`);
    if (size.width !== 864 || size.height !== 520 || size.scroll > size.client + 1 || size.cards < 1) throw new Error(JSON.stringify(size));
    win.setContentSize(1200, 720);
    await sleep(400);
    return JSON.stringify(size);
  });
  await check('12. В консоли нет ошибок', async () => {
    if (consoleErrors.length) throw new Error(consoleErrors.join(' | '));
    return '0 ошибок';
  });

  return {
    passed: checks.filter((item) => item.ok).length,
    failed: checks.filter((item) => !item.ok).length,
    skipped: 0,
    checks,
  };
}

async function applyMode(win) {
  if (mode === 'chat' || mode === 'commands') {
    await js(win, `window.__noxAether.setRoute(${JSON.stringify(mode)})`);
    await waitFor(win, `window.__noxAether.getRoute() === ${JSON.stringify(mode)}`);
    return;
  }
  await openConnections(win);
  if (mode === 'details') await click(win, action('echo-check', 'details'));
  if (mode === 'add') await click(win, '#lxMcpAddToggle');
  if (mode === 'delete') await click(win, action('echo-check', 'remove'));
  if (mode === 'drift') await click(win, action('drift-check', 'drift'));
  if (mode === 'error') await click(win, action('bad-path', 'retry'));
}

function pngInfo(buffer) {
  if (buffer.length < 24 || buffer.toString('ascii', 0, 8) !== '\x89PNG\r\n\x1a\n') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), bytes: buffer.length };
}

async function capture(win) {
  const ready = await openConnections(win);
  if (mode === 'qa') {
    const qa = await runQa(win, echoPath);
    await js(win, `window.__noxAether.setRoute('mcp')`);
    await settle(win);
    finish({ ok: qa.failed === 0, mode, qa, ready, consoleErrors: consoleErrors.slice(), width, height });
    return;
  }

  await applyMode(win);
  await js(win, `(() => { const view = document.querySelector('#aeMcpView'); if (view) view.scrollTop = 0; window.scrollTo(0, 0); })()`);
  await sleep(waitMs);
  await waitFor(win, `document.querySelectorAll('.ae-toast').length === 0`, { timeout: 5000, interval: 150, label: 'подсказки ушли' }).catch(() => null);
  const { page, cleaned } = await settle(win);
  const geometry = await js(win, `(() => {
    const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
    return {
      route: window.__noxAether.getRoute(),
      url: location.pathname,
      viewport: { width: innerWidth, height: innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      elements: {
        '#aeMcpView': rect('#aeMcpView'),
        '#lxAddonsTab_plugins': rect('#lxAddonsTab_plugins'),
        '#lxMcpServerSearch': rect('#lxMcpServerSearch'),
        '#lxMcpStatusFilter': rect('#lxMcpStatusFilter'),
        '.lx-mcp-server-card': rect('.lx-mcp-server-card'),
        '#lxMcpModal': rect('#lxMcpModal'),
      },
      servers: Array.from(document.querySelectorAll('#aeMcpView .lx-mcp-server-card')).map((el) => ({ name: el.dataset.serverName, status: el.dataset.status })),
      modal: Boolean(document.querySelector('#lxMcpModal')),
      empty: document.querySelector('#aeMcpView').textContent.includes('Подключений пока нет'),
    };
  })()`);
  const image = await win.webContents.capturePage();
  if (!image || image.isEmpty()) throw new Error('capturePage вернул пустой кадр');
  const size = image.getSize();
  const png = image.toPNG();
  const info = pngInfo(png);
  if (!info) throw new Error('capturePage вернул не PNG');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, png);
  if (dumpPath) {
    fs.mkdirSync(path.dirname(dumpPath), { recursive: true });
    fs.writeFileSync(dumpPath, JSON.stringify(geometry, null, 2), 'utf8');
  }
  finish({
    ok: true,
    out: outPath,
    mode,
    width,
    height,
    contentSize: win.getContentSize(),
    imageWidth: size.width,
    imageHeight: size.height,
    png: info,
    ready,
    page,
    cleaned,
    geometry,
    consoleErrors: consoleErrors.slice(),
  });
}

app.on('browser-window-created', (_event, win) => {
  try {
    win.webContents.on('console-message', (_e, level, message) => {
      const noisy = typeof level === 'object' && level ? level : null;
      const severity = noisy ? noisy.level : level;
      const text = noisy ? noisy.message : message;
      if ((severity === 'error' || severity === 3) && consoleErrors.length < 20) consoleErrors.push(String(text || '').slice(0, 300));
    });
  } catch { /* старые версии Electron */ }
  win.webContents.once('did-finish-load', () => {
    if (mainWin) return;
    const url = win.webContents.getURL();
    if (!/renderer[\\/]aether[\\/]index\.html/i.test(url)) return;
    mainWin = win;
    mainShell = 'aether';
    win.show();
    capture(win).catch((err) => finish({ ok: false, error: err && err.message ? err.message : String(err), shell: mainShell }));
  });
});

setInterval(() => {
  if (!mainWin || finished) return;
  mainWin.webContents.executeJavaScript('window.__noxAether && window.__noxAether.getRoute ? window.__noxAether.getRoute() : ""', true)
    .then((value) => { if (value) lastView = value; })
    .catch(() => {});
}, 500).unref();

try { require('../main'); }
catch (err) { finish({ ok: false, error: `main.js не загрузился: ${err && err.message ? err.message : err}` }); }
