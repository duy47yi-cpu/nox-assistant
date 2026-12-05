'use strict';

// Переезд ПК <-> ноутбук: общий .env.shared даёт ключи, но личный .env и
// переменные процесса важнее — локальные настройки не перебиваются.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeConfig, bundledServerUrl, resolveServerUrl } = require('../src/config/env');

test('ключи берутся из .env.shared, если нет .env и переменной', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-env-'));
  fs.writeFileSync(path.join(dir, '.env.shared'), 'NOX_BRAIN_KEY=shared-key\nNOX_BRAIN_MODEL=shared-model\n');
  const cfg = makeConfig(dir);
  assert.equal(cfg('NOX_BRAIN_KEY'), 'shared-key');
  assert.equal(cfg('NOX_BRAIN_MODEL'), 'shared-model');
});

test('личный .env важнее общего файла', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-env-'));
  fs.writeFileSync(path.join(dir, '.env.shared'), 'NOX_BRAIN_KEY=shared-key\n');
  fs.writeFileSync(path.join(dir, '.env'), 'NOX_BRAIN_KEY=local-key\n');
  assert.equal(makeConfig(dir)('NOX_BRAIN_KEY'), 'local-key');
});

test('переменная процесса важнее обоих файлов', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-env-'));
  fs.writeFileSync(path.join(dir, '.env.shared'), 'NOX_BRAIN_KEY=shared-key\n');
  fs.writeFileSync(path.join(dir, '.env'), 'NOX_BRAIN_KEY=local-key\n');
  process.env.NOX_BRAIN_KEY = 'process-key';
  try { assert.equal(makeConfig(dir)('NOX_BRAIN_KEY'), 'process-key'); }
  finally { delete process.env.NOX_BRAIN_KEY; }
});

test('сборка использует публичный адрес сервера, а локальная конфигурация имеет приоритет', () => {
  const endpoint = 'https://nox.example.test/api/';
  assert.equal(resolveServerUrl(() => '', endpoint), 'https://nox.example.test/api');
  assert.equal(resolveServerUrl((name) => name === 'NOX_SERVER_URL' ? 'http://127.0.0.1:8080/' : '', endpoint), 'http://127.0.0.1:8080');
  assert.equal(resolveServerUrl((name) => name === 'NOX_BRAIN_KEY' ? 'fixture-key' : '', endpoint), '');
  assert.equal(resolveServerUrl(() => ''), '');
});

test('адрес в метаданных сборки запрещает открытый HTTP, учётные данные и части запроса', () => {
  for (const endpoint of [false, 'nox.example.test', 'http://nox.example.test', 'https://test:test@nox.example.test',
    'https://nox.example.test/?x=1', 'https://nox.example.test/#doc', 'https://nox.example.test/?', 'https://nox.example.test/#']) {
    assert.throws(() => bundledServerUrl(endpoint), /HTTPS/);
  }
});
