'use strict';

// Запуск: node scripts/check-packaged-startup.cjs <win-unpacked> <новая папка проверки>.
// Запускает неизменённый архив из сборки в отдельном профиле без установки приложения.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const asar = require('@electron/asar');

const [appOutDir, smokeDir] = process.argv.slice(2).map((entry) => path.resolve(entry));
assert(appOutDir && smokeDir, 'Укажите папку win-unpacked и новую папку проверки');
const sourceResources = path.join(appOutDir, 'resources');
const metadata = JSON.parse(asar.extractFile(path.join(sourceResources, 'app.asar'), 'package.json'));
assert(!metadata.noxServerUrl, 'Для проверки запуска нужна внутренняя сборка без адреса сервера');
const shell = path.join(smokeDir, 'shell');
const shellResources = path.join(shell, 'resources');
const shellApp = path.join(shellResources, 'app');
const payload = path.join(shellResources, 'payload');
const profile = path.join(smokeDir, 'profile');
const data = path.join(profile, 'data');
const resultFile = path.join(smokeDir, 'result.json');
const imageFile = path.join(smokeDir, 'window.png');
fs.mkdirSync(smokeDir);
fs.mkdirSync(shellApp, { recursive: true });
fs.mkdirSync(payload, { recursive: true });
fs.mkdirSync(data, { recursive: true });

for (const entry of fs.readdirSync(appOutDir, { withFileTypes: true })) {
  const source = path.join(appOutDir, entry.name);
  const target = path.join(shell, entry.name);
  if (entry.isFile()) fs.linkSync(source, target);
}
fs.symlinkSync(path.join(appOutDir, 'locales'), path.join(shell, 'locales'), 'junction');
fs.linkSync(path.join(sourceResources, 'app.asar'), path.join(payload, 'app.asar'));
for (const directory of ['app.asar.unpacked', 'nox-browser-bridge']) {
  fs.symlinkSync(path.join(sourceResources, directory), path.join(payload, directory), 'junction');
}
fs.symlinkSync(path.join(sourceResources, 'app.asar.unpacked'), path.join(shellResources, 'app.asar.unpacked'), 'junction');
fs.writeFileSync(path.join(shellApp, 'package.json'), JSON.stringify({
  name: 'nox-packaged-smoke',
  version: '0.0.0',
  main: 'probe.cjs',
}));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
  autoStartApplied: true,
  backgroundModelRuns: false,
  voice: false,
  browserBridgeEnabled: true,
  browserBridgeExtensionOrigin: 'chrome-extension://' + 'a'.repeat(32),
}));

fs.writeFileSync(path.join(shellApp, 'probe.cjs'), `
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const { pathToFileURL } = require('node:url');
  const { app } = require('electron');
  const profile = ${JSON.stringify(profile)};
  const archive = ${JSON.stringify(path.join(payload, 'app.asar'))};
  const output = ${JSON.stringify(resultFile)};
  const image = ${JSON.stringify(imageFile)};
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  const origin = pathToFileURL(path.join(archive, 'renderer/aether/index.html')).href;
  const now = () => Number(process.hrtime.bigint() / 1000000n);
  const started = now();
  let finished = false;
  const timer = setTimeout(() => finish(false, { error: 'timeout waiting for app renderer' }), 25000);
  function finish(ok, details) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    fs.writeFileSync(output, JSON.stringify({ ok, ...details }, null, 2));
    if (ok) app.quit();
    else app.exit(1);
  }
  process.on('uncaughtException', (error) => finish(false, { error: error.message }));
  app.on('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      if (win.webContents.getURL().toLowerCase() !== origin.toLowerCase()) return;
      try {
        assert(app.isPackaged);
        const startupMs = now() - started;
        const ipc = await win.webContents.executeJavaScript(\`(async () => {
          const [state, bridge] = await Promise.all([window.jarvis.getState(), window.jarvis.browserBridgeState()]);
          return {
            state: typeof state?.mode === 'string' && state.hasKey === false,
            bridgeEnabled: bridge.enabled === true,
            bridgeRunning: bridge.running === true,
          };
        })()\`);
        assert(ipc.state && ipc.bridgeEnabled && ipc.bridgeRunning, JSON.stringify(ipc));
        const capture = await win.capturePage();
        assert(!capture.isEmpty());
        fs.writeFileSync(image, capture.toPNG());
        finish(true, { startupMs, ipc, imageSize: capture.getSize(), processes: app.getAppMetrics().map(({ type, cpu, memory }) => ({ type, cpu, memory })) });
      } catch (error) {
        finish(false, { error: error.message });
      }
    });
  });
  try { require(path.join(archive, 'main.js')); }
  catch (error) { finish(false, { error: error.message }); }
`);

const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(NOX_|JARVIS_|TELEGRAM_|FISH_|DEEPSEEK_|ELECTRON_|NODE_OPTIONS$)/i.test(key)) delete env[key];
}
env.NOX_DATA_DIR = data;
env.NOX_DOWNLOADS_DIR = path.join(profile, 'downloads');
env.TEMP = smokeDir;
env.TMP = smokeDir;
const proc = spawn(path.join(shell, 'Nox Assistant.exe'), [], { env, cwd: smokeDir, stdio: 'inherit' });
const timer = setTimeout(() => proc.kill(), 30000);
proc.once('error', (error) => {
  clearTimeout(timer);
  console.error(error.message);
  process.exitCode = 1;
});
proc.once('exit', (code) => {
  clearTimeout(timer);
  if (fs.existsSync(resultFile)) console.log(fs.readFileSync(resultFile, 'utf8'));
  process.exitCode = code ?? 1;
});
