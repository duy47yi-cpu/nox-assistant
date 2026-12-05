'use strict';

const fs = require('fs');
const path = require('path');

// Читает простой файл KEY=VALUE. Значения нигде не выводятся.
function loadEnvFile(file) {
  const env = {};
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return env;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[line.slice(0, eq).trim()] = value;
  }
  return env;
}

// Значение из переменной окружения важнее значения из файла.
function makeConfig(rootDir) {
  const fileEnv = loadEnvFile(path.join(rootDir, '.env'));
  // Общий файл для переезда ПК <-> ноутбук (решение владельца 19.11.2026).
  // Личный .env и переменные процесса важнее: локальные настройки не перебиваются.
  const sharedEnv = loadEnvFile(path.join(rootDir, '.env.shared'));
  return (key) => process.env[key] || fileEnv[key] || sharedEnv[key] || '';
}

// В поставку можно записать только публичный адрес сервера. Ключей и учётных данных там нет.
function bundledServerUrl(value) {
  if (value == null || value === '') return '';
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || /[?#]/.test(url.href)) {
    throw new Error('Адрес сервера в сборке должен быть HTTPS-адресом без логина, пароля, параметров и фрагмента');
  }
  return url.href.replace(/\/+$/, '');
}

function resolveServerUrl(config, endpoint) {
  const configured = config('NOX_SERVER_URL');
  if (configured) return configured.replace(/\/+$/, '');
  if (config('NOX_BRAIN_KEY')) return '';
  return bundledServerUrl(endpoint);
}

module.exports = { loadEnvFile, makeConfig, bundledServerUrl, resolveServerUrl };
