'use strict';

// Проверка связей приложения: require в main.js, имена экспортов, каналы IPC preload → main, пути к данным.
// Работает по тексту файлов, без запуска Electron.
const fs = require('fs');
const path = require('path');

function resolveRequire(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const candidate of [base, `${base}.js`, path.join(base, 'index.js')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

// Имена из module.exports = { a, b, c: value }. Если экспорт не объект, возвращает null.
function exportedNames(source) {
  const m = source.match(/module\.exports\s*=\s*\{([\s\S]*?)\};?/);
  if (!m) return null;
  const body = m[1].replace(/\/\/[^\n]*/g, '');
  return body.split(',').map((part) => part.split(':')[0].trim()).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
}

// Все локальные require и то, что из них деструктурируется.
function localRequires(source) {
  const out = [];
  const re = /const\s*\{([^}]*)\}\s*=\s*require\(\s*'(\.[^']*)'\s*\)/g;
  let m;
  while ((m = re.exec(source))) {
    const names = m[1].split(',').map((s) => s.split(':')[0].trim()).filter(Boolean);
    out.push({ spec: m[2], names });
  }
  // Bare require без деструктуризации: деструктурированные уже учтены, их убираем из текста.
  const rest = source.replace(/const\s*\{[^}]*\}\s*=\s*require\(\s*'\.[^']*'\s*\)/g, '');
  const bare = /require\(\s*'(\.[^']*)'\s*\)/g;
  while ((m = bare.exec(rest))) out.push({ spec: m[1], names: [] });
  return out;
}

function checkRequires(file) {
  const problems = [];
  const source = fs.readFileSync(file, 'utf8');
  const seen = new Set();
  for (const { spec, names } of localRequires(source)) {
    const target = resolveRequire(file, spec);
    if (!target) {
      problems.push(`${path.basename(file)}: require('${spec}') — файла нет`);
      continue;
    }
    if (!names.length) continue;
    const exported = exportedNames(fs.readFileSync(target, 'utf8'));
    if (!exported) {
      // Экспорт не объектом: имена не проверяем, но и не выдаём за проверенные.
      continue;
    }
    for (const name of names) {
      if (!exported.includes(name) && !seen.has(`${spec}:${name}`)) {
        seen.add(`${spec}:${name}`);
        problems.push(`${path.basename(file)}: из '${spec}' берётся «${name}», которого нет в module.exports`);
      }
    }
  }
  return problems;
}

function ipcChannels(source, pattern) {
  const out = new Set();
  let m;
  while ((m = pattern.exec(source))) out.add(m[1]);
  return out;
}

// Каналы, которые preload вызывает через invoke, должны иметь обработчик в main.js.
function checkIpc(appDir) {
  const preload = fs.readFileSync(path.join(appDir, 'preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(appDir, 'main.js'), 'utf8');
  const invoked = ipcChannels(preload, /ipcRenderer\.(?:invoke|send)\(\s*'([^']+)'/g);
  const handled = new Set([
    ...ipcChannels(main, /ipcMain\.handle\(\s*'([^']+)'/g),
    ...ipcChannels(main, /ipcMain\.on\(\s*'([^']+)'/g),
  ]);
  const problems = [];
  for (const ch of invoked) {
    if (!handled.has(ch)) problems.push(`preload.js: канал «${ch}» вызывается, но в main.js нет обработчика`);
  }
  return problems;
}

// Имена методов из объекта contextBridge.exposeInMainWorld('jarvis', { ... }).
// Вложенные объекты не считаются методами моста: проверяем только верхний уровень.
function exposedBridgeNames(source) {
  const call = source.match(/contextBridge\.exposeInMainWorld\(\s*(['"])jarvis\1\s*,\s*\{/);
  if (!call) return [];
  const start = call.index + call[0].length;
  let depth = 1;
  let quote = '';
  let lineComment = false;
  let blockComment = false;
  let escaped = false;
  let end = start;
  for (; end < source.length; end += 1) {
    const ch = source[end];
    const next = source[end + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') { blockComment = false; end += 1; }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; end += 1; continue; }
    if (ch === '/' && next === '*') { blockComment = true; end += 1; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) break;
  }
  if (depth !== 0) return [];
  const body = source.slice(start, end);
  const names = [];
  const re = /(?:^|[,\n])\s*([A-Za-z_$][\w$]*)\s*:/g;
  let match;
  while ((match = re.exec(body))) names.push(match[1]);
  return names;
}

// Статические id, которые компонент создаёт сам. Динамические id со сборкой строк
// (например, mcpAddonDetails- + service.id) здесь намеренно не учитываются.
function componentStaticIds(source) {
  const ids = new Set();
  for (const [, id] of source.matchAll(/\b[A-Za-z_$][\w$]*\.id\s*=\s*'([^']+)'/g)) ids.add(id);
  for (const [, id] of source.matchAll(/\b[A-Za-z_$][\w$]*\.id\s*=\s*"([^"]+)"/g)) ids.add(id);
  return ids;
}

// Aether создаёт экран «Дополнения» компонентом. Методы bridge.call/has должны быть
// в preload.js, статические id — в index.html или в разметке компонента, а сам файл
// компонента — подключён точкой входа Aether. Отсутствие файлов не скрываем.
function checkRendererBridge(appDir) {
  const problems = [];
  const rendererFile = path.join(appDir, 'renderer', 'aether', 'components', 'mcp-view.js');
  const preloadFile = path.join(appDir, 'preload.js');
  const htmlFile = path.join(appDir, 'renderer', 'aether', 'index.html');
  const required = [
    [rendererFile, 'renderer/aether/components/mcp-view.js'],
    [preloadFile, 'preload.js'],
    [htmlFile, 'renderer/aether/index.html'],
  ];
  const missing = required.filter(([file]) => !fs.existsSync(file));
  for (const [, label] of missing) problems.push(`${label}: файла нет`);
  if (missing.length) return problems;

  const source = fs.readFileSync(rendererFile, 'utf8');
  const preload = fs.readFileSync(preloadFile, 'utf8');
  const html = fs.readFileSync(htmlFile, 'utf8');
  const exposed = new Set(exposedBridgeNames(preload));
  const used = new Set([...source.matchAll(/\bbridge\.(?:call|has)\(\s*'([^']+)'/g)].map((match) => match[1]));
  for (const name of used) {
    if (!exposed.has(name)) problems.push(`renderer/aether/components/mcp-view.js: мост окна не даёт метод «${name}»`);
  }

  const root = source.match(/\broot\.id\s*=\s*(['"])([^'"]+)\1/);
  if (!root) problems.push('renderer/aether/components/mcp-view.js: не найден корневой id MCP-экрана');
  const ids = new Set([
    ...componentStaticIds(source),
    ...[...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]),
  ]);
  for (const [, id] of source.matchAll(/getElementById\('([^']+)'\)/g)) {
    if (!ids.has(id)) problems.push(`renderer/aether/components/mcp-view.js: элемента «${id}» нет в renderer/aether/index.html или разметке компонента`);
  }
  for (const [, id] of source.matchAll(/\bhtmlFor\s*=\s*'([^']+)'/g)) {
    if (!ids.has(id)) problems.push(`renderer/aether/components/mcp-view.js: элемента «${id}» нет в renderer/aether/index.html или разметке компонента`);
  }
  for (const [, id] of source.matchAll(/setAttribute\('aria-controls',\s*'([^']+)'\)/g)) {
    if (!ids.has(id)) problems.push(`renderer/aether/components/mcp-view.js: элемента «${id}» нет в renderer/aether/index.html или разметке компонента`);
  }
  if (!/<script\b[^>]*\bsrc=(['"])components\/mcp-view\.js\1[^>]*>/i.test(html)) {
    problems.push('renderer/aether/index.html: не подключён components/mcp-view.js');
  }
  return problems;
}

// Пути к данным, которые main.js строит, должны существовать. Библиотека лежит внутри приложения.
function checkDataPaths(appDir) {
  const main = fs.readFileSync(path.join(appDir, 'main.js'), 'utf8');
  const problems = [];
  if (/LIBRARY_DIR\s*=\s*path\.join\(__dirname,\s*'scripts',\s*'commands'\)/.test(main)) {
    const dir = path.join(appDir, 'scripts', 'commands');
    if (!fs.existsSync(dir)) problems.push(`main.js: LIBRARY_DIR указывает на несуществующую папку ${dir}`);
    else if (!fs.readdirSync(dir).some((f) => /^manifest-.*\.json$/.test(f))) {
      problems.push(`main.js: в ${dir} нет ни одного manifest-*.json`);
    }
  } else {
    problems.push('main.js: не найдено объявление LIBRARY_DIR в ожидаемом виде — проверка путей не выполнена');
  }
  return problems;
}

function checkConnections({ appDir }) {
  const problems = [];
  const present = new Set();
  for (const file of ['main.js', 'preload.js']) {
    const full = path.join(appDir, file);
    if (!fs.existsSync(full)) {
      problems.push(`${file}: файла нет`);
      continue;
    }
    present.add(file);
    problems.push(...checkRequires(full));
  }
  if (present.has('main.js') && present.has('preload.js')) problems.push(...checkIpc(appDir));
  problems.push(...checkRendererBridge(appDir));
  if (present.has('main.js')) problems.push(...checkDataPaths(appDir));
  return problems;
}

module.exports = { checkConnections, checkRendererBridge, exportedNames, localRequires };
