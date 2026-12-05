'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');

test('окно загружает только Aether', () => {
  assert.match(main, /const APP_WINDOW_PAGES = \{\s*main: path\.join\(__dirname, 'renderer', 'aether', 'index\.html'\),/);
  assert.match(main, /win\.loadFile\(APP_WINDOW_PAGES\.main\)/);
  assert.doesNotMatch(main, /NOX_UI|chooseShell|shellMode/);
});

test('классический экран удалён из приложения', () => {
  assert.equal(fs.existsSync(path.join(APP, 'renderer', 'index.html')), false);
  assert.equal(fs.existsSync(path.join(APP, 'renderer', 'connections.js')), false);
  assert.equal(fs.existsSync(path.join(APP, 'renderer', 'nox-connections.css')), false);
});
