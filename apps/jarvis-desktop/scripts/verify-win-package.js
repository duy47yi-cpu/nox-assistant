'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { statSync } = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const { bundledServerUrl } = require('../src/config/env');

const RUNTIME_FILES = [
  'main.js',
  'preload.js',
  'icon.js',
  'package.json',
  'renderer/aether/index.html',
  'renderer/aether/aether.js',
  'src/browser-bridge/service.js',
  'src/workspaces/book.js',
  'node_modules/pdfjs-dist/legacy/build/pdf.mjs',
];
const UNPACKED_FILES = [
  'scripts/commands/manifest-system.json',
  'scripts/tts/gigaam-worker.py',
  'scripts/tts/silero_server.py',
];
const BRIDGE_FILES = [
  'bridge.js',
  'protocol.js',
  'node_modules/ws/package.json',
  'node_modules/ws/LICENSE',
  'node_modules/ws/index.js',
  'node_modules/ws/lib/websocket-server.js',
];
const TOP_LEVEL_ENTRIES = new Set([
  'main.js', 'preload.js', 'icon.js', 'package.json',
  'node_modules', 'renderer', 'scripts', 'skills', 'src',
]);
const FORBIDDEN_APP_ENTRY = /(?:^|\/)(?:\.env[^/]*|__pycache__)(?:\/|$)|\.test\.js$/i;

function verifyWinPackage(appOutDir) {
  const resources = path.join(appOutDir, 'resources');
  const archive = path.join(resources, 'app.asar');
  const entries = asar.listPackage(archive).map((entry) => entry.slice(1));
  const names = new Set(entries.map((entry) => entry.replaceAll('\\', '/')));

  for (const entry of names) {
    const [topLevel, ...childPath] = entry.split('/');
    assert(TOP_LEVEL_ENTRIES.has(topLevel), `Лишний файл в сборке: ${entry}`);
    if (topLevel !== 'node_modules') {
      assert(!FORBIDDEN_APP_ENTRY.test(entry), `Лишний файл в сборке: ${entry}`);
      assert(!childPath.includes('node_modules'), `Служебная зависимость в сборке: ${entry}`);
      assert(!entry.startsWith('scripts/') || /^scripts\/(?:commands|tts)(?:\/|$)/.test(entry),
        `Служебный скрипт в сборке: ${entry}`);
    }
  }
  for (const entry of RUNTIME_FILES) {
    assert(names.has(entry), `В сборке отсутствует ${entry}`);
  }
  for (const entry of UNPACKED_FILES) {
    assert(statSync(path.join(resources, 'app.asar.unpacked', entry)).isFile(), `Файл не распакован: ${entry}`);
  }
  for (const entry of BRIDGE_FILES) {
    const file = path.join(resources, 'nox-browser-bridge', entry);
    assert(statSync(file, { throwIfNoEntry: false })?.isFile(),
      `Отсутствует мост браузера: ${entry}. Проверьте зависимости apps/nox-browser-bridge.`);
  }

  let checkedFiles = 0;
  for (const entry of entries) {
    const info = asar.statFile(archive, entry, false);
    if (!info.integrity) continue;
    const hash = createHash('sha256').update(asar.extractFile(archive, entry)).digest('hex');
    assert.equal(hash, info.integrity.hash, `Данные в архиве повреждены: ${entry}`);
    checkedFiles++;
  }
  const metadata = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8'));
  bundledServerUrl(metadata.noxServerUrl);
  return checkedFiles;
}

module.exports = ({ appOutDir, electronPlatformName }) => {
  if (electronPlatformName === 'win32') {
    console.log(`Проверено файлов Windows-сборки: ${verifyWinPackage(appOutDir)}`);
  }
};

if (require.main === module) {
  const [appOutDir] = process.argv.slice(2);
  assert(appOutDir, 'Укажите путь к папке win-unpacked');
  console.log(`Проверено файлов Windows-сборки: ${verifyWinPackage(appOutDir)}`);
}
