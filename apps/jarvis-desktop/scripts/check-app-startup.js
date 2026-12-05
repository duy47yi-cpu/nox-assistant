'use strict';

// Отдельный процесс Electron с временными настройками и заглушкой модели.
// Пользовательские настройки, данные и подключённые аккаунты не используются.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { app, globalShortcut } = require('electron');

const METRICS_SAMPLE_MS = 1000;
const mainWindowUrl = pathToFileURL(path.join(__dirname, '..', 'renderer', 'aether', 'index.html')).href;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-startup-check-'));
fs.mkdirSync(path.join(root, 'profile'));
fs.mkdirSync(path.join(root, 'data'));
fs.writeFileSync(path.join(root, 'data', 'settings.json'), JSON.stringify({ voice: false, backgroundModelRuns: false }));
app.setPath('userData', path.join(root, 'profile'));
for (const key of Object.keys(process.env)) {
  if (/^(NOX_|JARVIS_|TELEGRAM_|FISH_|DEEPSEEK_)/i.test(key)) delete process.env[key];
}
require('../src/config/paths').projectRoot = () => root;
globalShortcut.register = () => true;
globalShortcut.unregister = () => {};
globalShortcut.unregisterAll = () => {};

let done = false;
const timeout = setTimeout(() => finish({ ok: false, error: 'startup timeout' }), 25000);
function finish(result) {
  if (done) return;
  done = true;
  clearTimeout(timeout);
  console.log(`NOX_STARTUP_RESULT ${JSON.stringify(result)}`);
  app.exit(result.ok ? 0 : 1);
}
process.on('exit', () => {
  try { fs.rmSync(root, { recursive: true, force: true }); }
  catch { console.error(`NOX_STARTUP_TEMP_REMAINS ${root}`); }
});

app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    // Быстрый чат тоже загружается при старте, но IPC основного окна ему недоступен.
    if (win.webContents.getURL() !== mainWindowUrl) return;
    try {
      const state = await win.webContents.executeJavaScript(`(async () => {
        if (!window.jarvis || typeof window.jarvis.getState !== 'function') return { bridge: false };
        const value = await window.jarvis.getState();
        return { bridge: true, state: !!value };
      })()`);
      if (!win.isVisible()) await once(win, 'show');
      const result = { ok: state.bridge === true && state.state === true, ...state, visible: win.isVisible() };
      if (result.ok && process.argv.includes('--metrics')) {
        const launchedAt = process.getCreationTime();
        const readyMs = launchedAt === null ? null : Date.now() - launchedAt;
        const sampleStartedAt = performance.now();
        app.getAppMetrics();
        await delay(METRICS_SAMPLE_MS);
        const processes = app.getAppMetrics();
        result.metrics = {
          readyMs,
          sampleMs: Math.round(performance.now() - sampleStartedAt),
          processes: processes.length,
          workingSetKiB: processes.reduce((sum, item) => sum + item.memory.workingSetSize, 0),
          cpuPercent: processes.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0),
        };
      }
      finish(result);
    } catch (err) { finish({ ok: false, error: err.message }); }
  });
});

require('../main');
