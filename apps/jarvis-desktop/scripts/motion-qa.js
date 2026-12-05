'use strict';

// Четыре живых сочетания «Анимации» × системное «Уменьшение движения» в Aether.
// Запуск из apps/jarvis-desktop:
//   electron scripts/motion-qa.js --motion on --system free
//   electron scripts/motion-qa.js --motion on --system reduce
//   electron scripts/motion-qa.js --motion off --system free
//   electron scripts/motion-qa.js --motion off --system reduce

const fs = require('fs');
const path = require('path');
const os = require('os');

let electron = null;
try { electron = require('electron'); } catch { electron = null; }
if (!electron || typeof electron !== 'object' || !electron.app || typeof electron.app.whenReady !== 'function') {
  console.error('motion-qa: нужен запуск через electron.exe, а не node (снимите ELECTRON_RUN_AS_NODE)');
  process.exit(1);
}
const { app, BrowserWindow, globalShortcut, dialog } = electron;

const TIMEOUT_MS = 180000;
const UI_SELECTORS = ['.ae-nav-btn', '.ae-icon-btn'];

function arg(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1] : fallback;
}
function has(name) { return process.argv.includes(`--${name}`); }

const motionArg = String(arg('motion', 'on')).toLowerCase();
const systemArg = String(arg('system', 'free')).toLowerCase();
if (motionArg !== 'on' && motionArg !== 'off') {
  console.error(`motion-qa: --motion on|off, получено «${arg('motion')}»`);
  process.exit(2);
}
if (systemArg !== 'free' && systemArg !== 'reduce') {
  console.error(`motion-qa: --system free|reduce, получено «${arg('system')}»`);
  process.exit(2);
}
const motion = motionArg === 'on';
const forceReduce = systemArg === 'reduce';
const keepTemp = has('keep-temp');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-motion-qa-'));
const profileDir = path.join(tempRoot, 'profile');
const dataDir = path.join(tempRoot, 'data');
const workspaceDir = path.join(tempRoot, 'workspace');
for (const dir of [profileDir, dataDir, workspaceDir]) fs.mkdirSync(dir, { recursive: true });

app.setPath('userData', profileDir);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
if (forceReduce) app.commandLine.appendSwitch('force-prefers-reduced-motion');

const settingsPath = path.join(dataDir, 'settings.json');
fs.writeFileSync(settingsPath, JSON.stringify({
  voice: false,
  backgroundModelRuns: false,
  alwaysListen: false,
  dictation: false,
  desktopOverlay: false,
  alwaysOnTop: false,
  motion,
  seededBrief: true,
  modelTier: 'fast',
  thinking: 'low',
}, null, 2), 'utf8');

for (const key of Object.keys(process.env)) {
  if (/^(NOX_|JARVIS_|TELEGRAM_|FISH_|DEEPSEEK_)/i.test(key)) delete process.env[key];
}
process.env.NOX_DATA_DIR = dataDir;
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
let currentStage = 'start';
let osReduce = null;
let systemReduce = forceReduce;
const consoleErrors = [];
const startedAt = Date.now();

function finish(result) {
  if (finished) return;
  finished = true;
  clearTimeout(deadline);
  const payload = {
    ...result,
    entry: 'aether',
    motion,
    forceReduce,
    windowsReduceMotion: osReduce,
    elapsedMs: Date.now() - startedAt,
    consoleErrors: consoleErrors.slice(),
  };
  if (keepTemp) payload.tempRoot = tempRoot;
  const code = result && result.ok ? 0 : 1;
  let closed = false;
  const exit = () => { if (closed) return; closed = true; app.exit(code); };
  try { process.stdout.write(`NOX_MOTION_QA_RESULT ${JSON.stringify(payload)}\n`, () => setTimeout(exit, 50)); } catch { exit(); return; }
  setTimeout(exit, 3000).unref();
}

process.on('exit', () => {
  if (keepTemp) { console.error(`NOX_MOTION_QA_TEMP ${tempRoot}`); return; }
  try { fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch { console.error(`NOX_MOTION_QA_TEMP_REMAINS ${tempRoot}`); }
});
process.on('uncaughtException', (err) => finish({ ok: false, error: `uncaught: ${err && err.message ? err.message : err}`, stage: currentStage }));
process.on('unhandledRejection', (err) => finish({ ok: false, error: `unhandledRejection: ${err && err.message ? err.message : err}`, stage: currentStage }));

const deadline = setTimeout(() => finish({ ok: false, error: `timeout ${TIMEOUT_MS} мс`, stage: currentStage }), TIMEOUT_MS);

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function js(win, code) { return win.webContents.executeJavaScript(code, true); }
async function waitFor(win, code, { timeout = 25000, interval = 100, label = 'условие' } = {}) {
  const until = Date.now() + timeout;
  let last = '';
  while (Date.now() < until) {
    let value;
    try { value = await js(win, code); } catch (err) { last = err && err.message ? err.message : String(err); value = null; }
    if (value) return value;
    await sleep(interval);
  }
  throw new Error(`не дождались ${timeout} мс: ${label}${last ? ` (${last})` : ''}`);
}
function readSettingsFile() {
  try { return JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch { return {}; }
}
async function waitSettingFile(value) {
  const until = Date.now() + 8000;
  while (Date.now() < until) {
    if (readSettingsFile().motion === value) return;
    await sleep(80);
  }
  throw new Error('настройка движения не сохранилась во временных данных');
}

async function measureWindowsReduce() {
  const probe = new BrowserWindow({ show: false, width: 320, height: 200, webPreferences: { sandbox: true } });
  try {
    await probe.loadURL('data:text/html,<html><body>probe</body></html>');
    return await probe.webContents.executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches", true);
  } catch { return null; } finally { try { probe.destroy(); } catch { /* уже закрыто */ } }
}

const PROBE = `(async () => {
  const root = document.documentElement;
  if (!root.hasAttribute('data-aether')) return { error: 'открыт не Aether' };
  const transitions = {};
  for (const sel of ${JSON.stringify(UI_SELECTORS)}) {
    const el = document.querySelector(sel);
    if (!el) return { error: 'нет элемента ' + sel };
    const st = getComputedStyle(el);
    const durs = String(st.transitionDuration || '0s').split(',').map((s) => parseFloat(s) || 0);
    transitions[sel] = {
      moving: st.transitionProperty !== 'none' && durs.some((d) => d > 0),
      duration: st.transitionDuration,
      prop: st.transitionProperty,
    };
  }
  const canvas = document.querySelector('#aeOrbCanvas');
  const stage = document.querySelector('#aeOrbStage');
  if (!canvas || !stage || stage.hidden) return { error: 'сфера не видна на Главной' };
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const before = canvas.toDataURL();
  await new Promise((resolve) => setTimeout(resolve, 240));
  const after = canvas.toDataURL();
  return {
    mode: 'aether',
    reduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
    noPreference: matchMedia('(prefers-reduced-motion: no-preference)').matches,
    animations: root.dataset.animations || '',
    transitions,
    sphere: { visible: !stage.hidden, changed: before !== after },
  };
})()`;

const checks = [];
function check(label, ok, detail) {
  checks.push({ label, ok: Boolean(ok), detail: detail === undefined ? '' : String(detail).slice(0, 500) });
}
function checkEffects(size, state, enabled, { allow = false } = {}) {
  const reduce = allow ? false : (!enabled || systemReduce);
  const shouldMove = !reduce && enabled;
  const prefix = size ? `${size}: ` : '';
  check(`${prefix}prefers-reduced-motion ${reduce ? 'reduce' : 'no-preference'}`, state.reduce === reduce,
    JSON.stringify({ reduce: state.reduce, noPreference: state.noPreference, expected: reduce }));
  for (const sel of UI_SELECTORS) {
    check(`${prefix}переход ${sel} — ${shouldMove ? 'движется' : 'стоит'}`,
      state.transitions[sel].moving === shouldMove, JSON.stringify(state.transitions[sel]));
  }
  check(`${prefix}сфера — ${shouldMove ? 'движется' : 'стоит'}`, state.sphere.changed === shouldMove,
    JSON.stringify(state.sphere));
  check(`${prefix}«Анимации» в окне: ${enabled ? 'включены' : 'выключены'}`,
    state.animations === (enabled ? 'on' : 'off'), state.animations);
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
});

async function emulateAllow(win) {
  if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await sleep(300);
}

async function showPersonal(win) {
  await js(win, "window.__noxAether.setRoute('personal')");
  await waitFor(win, "window.__noxAether.getRoute() === 'personal' && !document.querySelector('#aeOrbStage').hidden", { label: 'Главная со сферой' });
  await sleep(250);
}

async function flipSetting(win, next) {
  await js(win, "window.__noxAether.setRoute('settings')");
  await waitFor(win, "!document.querySelector('#aeSettingsView').hidden", { label: 'Настройки' });
  await js(win, "document.querySelector('#aeSettingsView [data-section=window]').click()");
  const clicked = await waitFor(win, `(() => {
    const row = [...document.querySelectorAll('#aeSettingsView .ae-set-row')].find((el) =>
      el.querySelector('strong')?.textContent === 'Плавные анимации интерфейса и сфер');
    const input = row?.querySelector('input[type=checkbox]');
    if (!input || input.checked === ${next}) return false;
    input.click();
    return true;
  })()`, { label: 'переключатель «Анимации»' });
  if (!clicked) throw new Error('переключатель «Анимации» не найден или уже имеет нужное значение');
  await waitFor(win, `document.documentElement.dataset.animations === '${next ? 'on' : 'off'}' && window.__noxAether.store.state.settings.motion === ${next}`, { label: 'переключатель сработал' });
  await waitSettingFile(next);
  await showPersonal(win);
  await sleep(450);
}

async function probeSize(win, w, h) {
  win.setContentSize(w, h);
  await showPersonal(win);
  await sleep(350);
  const state = await js(win, PROBE);
  if (state.error) throw new Error(state.error);
  return state;
}

async function main(win) {
  currentStage = 'windows';
  osReduce = await measureWindowsReduce();
  systemReduce = forceReduce || osReduce === true;
  check('ответ Windows прочитан', osReduce === true || osReduce === false, JSON.stringify({ windowsReduceMotion: osReduce, forceReduce }));
  currentStage = 'ready';
  await waitFor(win, 'Boolean(window.__noxAether && document.querySelector(\'#aeOrbCanvas\'))', { label: 'Aether загрузился' });

  currentStage = 'boot';
  check('ядро приняло «Анимации» как в настройке', readSettingsFile().motion === motion, JSON.stringify({ motion: readSettingsFile().motion }));
  checkEffects('1200x720', await probeSize(win, 1200, 720), motion);
  checkEffects('864x520', await probeSize(win, 864, 520), motion);

  currentStage = 'allow';
  await probeSize(win, 1200, 720);
  await emulateAllow(win);
  const allow = await js(win, PROBE);
  if (allow.error) throw new Error(allow.error);
  check('подмена «движение разрешено» подействовала', allow.noPreference === true && allow.reduce === false,
    JSON.stringify({ reduce: allow.reduce, noPreference: allow.noPreference }));
  checkEffects('1200x720 (движение разрешено)', allow, motion, { allow: true });

  currentStage = 'toggle';
  const next = !motion;
  await flipSetting(win, next);
  const after = await js(win, PROBE);
  if (after.error) throw new Error(after.error);
  check('переключатель поменял значение в ядре', readSettingsFile().motion === next, JSON.stringify({ motion: readSettingsFile().motion }));
  checkEffects('после переключения', after, next);

  currentStage = 'toggle-back';
  await flipSetting(win, motion);
  const restored = await js(win, PROBE);
  if (restored.error) throw new Error(restored.error);
  check('обратное переключение вернуло исходное значение', readSettingsFile().motion === motion, JSON.stringify({ motion: readSettingsFile().motion }));
  checkEffects('после обратного переключения', restored, motion);

  currentStage = 'final';
  const meaningfulErrors = consoleErrors.filter((text) => !/Refused to apply inline style[\s\S]*style-src/.test(text));
  check('окно не упало и ошибок страницы нет', !win.webContents.isCrashed() && meaningfulErrors.length === 0,
    JSON.stringify(meaningfulErrors.slice(0, 5)));
  const passed = checks.filter((c) => c.ok).length;
  return { ok: passed === checks.length, passed, failed: checks.length - passed, checks };
}

let mainWin = null;
app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', () => {
    if (mainWin) return;
    if (!/renderer[\\/]aether[\\/]index\.html/i.test(win.webContents.getURL())) return;
    mainWin = win;
    main(win)
      .then((result) => finish({ ...result, profile: tempRoot }))
      .catch((err) => finish({ ok: false, stage: currentStage, error: err && err.message ? err.message : String(err) }));
  });
});

try {
  require('../main');
} catch (err) {
  finish({ ok: false, error: `main.js не загрузился: ${err && err.message ? err.message : err}` });
}
