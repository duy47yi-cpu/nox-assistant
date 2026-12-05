'use strict';

// Проверка связей Aether-раздела «Дополнения»: методы моста и статические id компонента.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkConnections, checkRendererBridge } = require('../src/validate/connections');

const APP = path.join(__dirname, '..');
const VIEW = 'renderer/aether/components/mcp-view.js';
const INDEX = 'renderer/aether/index.html';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-validate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, relative, text) {
  const file = path.join(dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function aetherFixture(dir, { preload = '', html = '', view = '' } = {}) {
  write(dir, 'preload.js', preload);
  write(dir, INDEX, html);
  write(dir, VIEW, view);
}

test('настоящее приложение: Aether MCP-компонент, мост и точка входа согласованы', () => {
  assert.deepEqual(checkRendererBridge(APP), []);
  assert.deepEqual(checkConnections({ appDir: APP }), []);
});

test('Aether: отсутствующий метод моста и статический id — две проблемы', (t) => {
  const dir = tmpDir(t);
  aetherFixture(dir, {
    preload: [
      'const decoy = { mcpGhost: true };',
      'contextBridge.exposeInMainWorld(\'jarvis\', {',
      '  mcpState: () => ipcRenderer.invoke(\'mcp:state\'),',
      '});',
    ].join('\n'),
    html: '<div id="aeAppRoot"></div><script defer src="components/mcp-view.js"></script>',
    view: [
      "const root = document.createElement('section');",
      "root.id = 'aeMcpView';",
      "const cards = document.createElement('div');",
      "cards.id = 'mcpAddonCards';",
      "root.setAttribute('aria-controls', 'mcpAddonCards');",
      "const details = document.createElement('div');",
      "details.id = 'mcpAddonDetails-' + service.id;",
      "const tab = document.createElement('button');",
      "tab.id = 'lxAddonsTab_' + id;",
      "bridge.has('mcpState');",
      "bridge.call('mcpState');",
      "bridge.has('mcpGhost');",
      "bridge.call('mcpGhost');",
      "document.getElementById('mcpGhost');",
    ].join('\n'),
  });
  const problems = checkRendererBridge(dir);
  assert.ok(problems.some((p) => p.includes('не даёт метод «mcpGhost»')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes('элемента «mcpGhost»')), problems.join('\n'));
  assert.equal(problems.some((p) => p.includes('mcpAddonDetails-')), false, problems.join('\n'));
  assert.equal(problems.some((p) => p.includes('lxAddonsTab_')), false, problems.join('\n'));
});

test('Aether: корневой id и подключение компонента в index.html обязательны', (t) => {
  const dir = tmpDir(t);
  aetherFixture(dir, {
    preload: 'contextBridge.exposeInMainWorld(\'jarvis\', {});',
    html: '<div id="aeAppRoot"></div>',
    view: "const root = document.createElement('section');\nbridge.call('mcpState');",
  });
  const problems = checkRendererBridge(dir);
  assert.ok(problems.some((p) => p.includes('корневой id')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes('components/mcp-view.js')), problems.join('\n'));
});

test('Aether: статические id принимаются из разметки компонента, динамические не требуются в index.html', (t) => {
  const dir = tmpDir(t);
  aetherFixture(dir, {
    preload: [
      'contextBridge.exposeInMainWorld(\'jarvis\', {',
      '  mcpState: () => ipcRenderer.invoke(\'mcp:state\'),',
      '  mcpAdd: () => ipcRenderer.invoke(\'mcp:add\'),',
      '});',
    ].join('\n'),
    html: '<div id="aeAppRoot"></div><script defer src="components/mcp-view.js"></script>',
    view: [
      "const root = document.createElement('section');",
      "root.id = 'aeMcpView';",
      "const label = document.createElement('label');",
      "label.htmlFor = 'lxOnlyInstalledChk';",
      "const checkbox = document.createElement('input');",
      "checkbox.id = 'lxOnlyInstalledChk';",
      "const cards = document.createElement('div');",
      "cards.id = 'mcpAddonCards';",
      "root.setAttribute('aria-controls', 'mcpAddonCards');",
      "const details = document.createElement('div');",
      "details.id = 'mcpAddonDetails-' + service.id;",
      "bridge.has('mcpState');",
      "bridge.call('mcpState');",
      "bridge.call('mcpAdd', name, target, args);",
    ].join('\n'),
  });
  assert.deepEqual(checkRendererBridge(dir), []);
});

test('Aether: отсутствие любого обязательного файла — проблема, а не тихий пропуск', (t) => {
  const dir = tmpDir(t);
  const problems = checkRendererBridge(dir);
  assert.ok(problems.some((p) => p.includes('preload.js') && p.includes('файла нет')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes(VIEW) && p.includes('файла нет')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes(INDEX) && p.includes('файла нет')), problems.join('\n'));
});

test('checkConnections: отсутствующие main/preload и Aether-файлы дают проблемы без падения', (t) => {
  const dir = tmpDir(t);
  const problems = checkConnections({ appDir: dir });
  assert.ok(problems.some((p) => p.includes('main.js') && p.includes('файла нет')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes('preload.js') && p.includes('файла нет')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes(VIEW) && p.includes('файла нет')), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes(INDEX) && p.includes('файла нет')), problems.join('\n'));
});
