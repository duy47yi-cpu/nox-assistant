'use strict';

// electron scripts/account-qa.js: реальный интерфейс и сервер на loopback, искусственные аккаунт и ответ модели.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { app, globalShortcut } = require('electron');
const { createServer } = require('../../nox-server/server');

const EMAIL = 'account-qa@nox.invalid';
const PASSWORD = 'nox-account-qa-fixture';
const REPLY_START = 'Первый фрагмент ответа.';
const REPLY_END = ' Второй фрагмент ответа.';
const PAGE_URL = pathToFileURL(path.resolve(__dirname, '../renderer/aether/index.html')).href;
const WAIT_MS = 18000;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-account-qa-'));
const data = path.join(root, 'data');
const profile = path.join(root, 'profile');
fs.mkdirSync(data);
fs.mkdirSync(profile);
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ dictation: false, backgroundModelRuns: false }));
app.setPath('userData', profile);
for (const key of Object.keys(process.env)) {
  if (/^(NOX_|JARVIS_|TELEGRAM_|FISH_|DEEPSEEK_)/i.test(key)) delete process.env[key];
}
process.env.NOX_DATA_DIR = data;
require('../src/config/paths').projectRoot = () => root;
globalShortcut.register = () => true;
globalShortcut.unregister = () => {};
globalShortcut.unregisterAll = () => {};

let finishStream;
const { server } = createServer({
  dbFile: path.join(root, 'fixture.sqlite'),
  models: { fast: { url: 'http://provider.invalid', model: 'fixture', price: { inputPerM: 1, outputPerM: 2 } } },
  fetchImpl: async (_url, { body }) => {
    if (!JSON.parse(body).stream) return Response.json({ choices: [{ message: { content: REPLY_START } }] });
    const encoder = new TextEncoder();
    const line = (payload) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(line({ choices: [{ delta: { content: REPLY_START } }] }));
      finishStream = () => {
        controller.enqueue(line({ choices: [{ delta: { content: REPLY_END }, finish_reason: 'stop' }] }));
        controller.enqueue(line({ choices: [], usage: { prompt_tokens: 2000, completion_tokens: 20 } }));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      };
    } });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  },
});

async function until(probe, label) {
  const deadline = Date.now() + WAIT_MS;
  do {
    const value = await probe();
    if (value) return value;
    await delay(75);
  } while (Date.now() < deadline);
  throw new Error(`Не дождались: ${label}`);
}

async function run(win) {
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const checks = {};
  await until(() => js('Boolean(window.__noxAether)'), 'интерфейс Aether');
  await js('document.querySelector("#aeAccountTrigger").click()');
  const form = '#aeAccountPanel .ae-account-form';
  await until(() => js(`Boolean(document.querySelector('${form}'))`), 'форма входа');
  const fill = (password, signup = false) => js(`(() => {
    const form = document.querySelector('${form}');
    form.querySelector('input[type=email]').value = ${JSON.stringify(EMAIL)};
    form.querySelector('input[type=password]').value = ${JSON.stringify(password)};
    if (${signup}) form.querySelector('button[type=button]').click();
    else form.requestSubmit();
  })()`);
  await fill(PASSWORD, true);
  const signedIn = () => js('window.jarvis.accountState().then((state) => state.signedIn && state.account)');
  const registered = await until(signedIn, 'регистрация и проверка аккаунта на сервере');
  assert.equal(registered.email, EMAIL);
  assert.equal(registered.plan, 'trial');
  await until(() => js(`document.querySelector('#aeAccountPanel .ae-account-identity')?.textContent.includes(${JSON.stringify(EMAIL)})`), 'аккаунт в интерфейсе');
  checks.registration = true;

  await js('document.querySelector("#aeLimitsTrigger").click()');
  await until(() => js("document.querySelector('#aeLimitsPanel').textContent.includes('Недельный лимит')"), 'тарифные лимиты');
  checks.planAndLimits = true;
  const startedAt = performance.now();
  await js(`(() => {
    window.__noxAether.setRoute('chat');
    document.querySelector('#aeLimitsTrigger').click();
    const input = document.querySelector('#chatInput');
    input.value = 'Как связаны алгебра и геометрия?';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  })()`);
  const seen = (text) => js(`document.querySelector('#feed').textContent.includes(${JSON.stringify(text)})`);
  await until(() => seen(REPLY_START), 'первый фрагмент в чате');
  checks.firstFragmentMs = Math.round(performance.now() - startedAt);
  assert.equal(await seen(REPLY_END.trim()), false);
  assert.equal(typeof finishStream, 'function');
  finishStream();
  await until(() => seen(REPLY_END.trim()), 'завершение потока');
  checks.streaming = true;

  await js('document.querySelector("#aeAccountTrigger").click()');
  await until(() => js(`(() => {
    const logout = [...document.querySelectorAll('#aeAccountPanel button')].find((button) => button.textContent === 'Выйти');
    if (logout) logout.click();
    return Boolean(logout);
  })()`), 'выход через интерфейс');
  await until(() => js(`Boolean(document.querySelector('${form}'))`), 'вход после выхода');
  checks.logout = !(await signedIn());
  await fill('wrong-password');
  await until(() => js(`Boolean(document.querySelector('${form} [role=alert]:not([hidden])')?.textContent)`), 'ошибка неверного пароля');
  assert.equal(await signedIn(), false);
  checks.invalidPassword = true;
  await fill(PASSWORD);
  await until(signedIn, 'вход через интерфейс');
  checks.login = true;

  await new Promise((resolve) => server.close(resolve));
  await js('document.querySelector("#aeAccountTrigger").click(); document.querySelector("#aeAccountTrigger").click()');
  await until(() => js("document.querySelector('#aeAccountPanel').textContent.includes('Сервер аккаунтов недоступен')"), 'состояние при потере связи');
  checks.offline = true;
  assert.equal(checks.logout, true);
  return checks;
}

const deadline = setTimeout(() => end(new Error('Общий таймаут стенда')), 65000);
let done = false;
async function end(error, checks) {
  if (done) return;
  done = true;
  clearTimeout(deadline);
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  console.log(`NOX_ACCOUNT_QA ${JSON.stringify(error ? { ok: false, error: error.message } : { ok: true, checks })}`);
  app.exit(error ? 1 : 0);
}

app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', () => {
    if (win.webContents.getURL() === PAGE_URL) run(win).then((checks) => end(null, checks), end);
  });
});
server.once('error', end);
server.listen(0, '127.0.0.1', () => {
  process.env.NOX_SERVER_URL = `http://127.0.0.1:${server.address().port}`;
  require('../main');
});
