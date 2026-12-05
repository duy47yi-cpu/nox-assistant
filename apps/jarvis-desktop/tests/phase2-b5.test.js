'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EventEmitter = require('node:events');

const { createTrayLifecycle } = require('../src/control/tray-lifecycle');
const { createPsHost } = require('../src/tools/ps-host');

test('B5: TrayLifecycle unloads after idle delay, cancels on re-show, and defers while busy/voice active', async () => {
  let busy = false;
  let hiddenCalls = 0;
  let unloadCalls = 0;
  let showCalls = 0;

  const lc = createTrayLifecycle({
    unloadDelayMs: 60,
    retryDelayMs: 40,
    canUnload: () => !busy,
    onHide: () => { hiddenCalls += 1; },
    onUnload: () => { unloadCalls += 1; },
    onShow: () => { showCalls += 1; },
  });

  // 1. Свернули и вернулись до таймаута — выгрузки не должно быть
  lc.notifyHidden();
  assert.equal(hiddenCalls, 1);
  assert.equal(lc.state().timerPending, true);
  await new Promise((r) => setTimeout(r, 25));
  lc.notifyShown();
  assert.equal(showCalls, 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(unloadCalls, 0);
  assert.equal(lc.state().unloaded, false);

  // 2. Свернули во время занятости (голос/подтверждение/активный ход) — ждёт освобождения
  busy = true;
  lc.notifyHidden();
  await new Promise((r) => setTimeout(r, 85));
  assert.equal(unloadCalls, 0, 'must not unload while busy/voice/approval active');
  assert.equal(lc.state().unloaded, false);

  // 3. Освободилось — повторная проверка выгружает UI
  busy = false;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(unloadCalls, 1);
  assert.equal(lc.state().unloaded, true);

  // 4. Повторное открытие сбрасывает флаг unloaded
  lc.markReopened();
  assert.equal(lc.state().unloaded, false);
  assert.equal(lc.state().hidden, false);

  lc.dispose();
});

test('B5: psHost supports closeIfIdle, isRunning, and setIdleMs shrink for tray sleep', async () => {
  let killed = 0;
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.stderr = { resume() {} };
    child.stdin = {
      on() {},
      write(line) {
        const req = JSON.parse(line);
        setImmediate(() => child.stdout.emit('data', `ok\n<<${req.id}:1>>\n`));
      },
    };
    child.kill = () => { killed += 1; child.emit('close'); };
    return child;
  };

  const host = createPsHost({ spawnFn: fakeSpawn, idleMs: 600000 });
  assert.equal(host.isRunning(), false);

  const res = await host.run('Write-Output 1');
  assert.equal(res.ok, true);
  assert.equal(host.isRunning(), true);

  // Сжимаем TTL простоя — процесс сам освобождается
  host.setIdleMs(40);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(host.isRunning(), false);
  assert.equal(killed, 1);

  // Повторный запуск после выгрузки проходит прозрачно и closeIfIdle сразу закрывает
  const res2 = await host.run('Write-Output 2');
  assert.equal(res2.ok, true);
  assert.equal(host.isRunning(), true);
  assert.equal(host.closeIfIdle(), true);
  assert.equal(host.isRunning(), false);
  assert.equal(killed, 2);
});

test('B5: Canvas animations pause on blur and main.js enforces lazy miniWin + tray unload guards', () => {
  const root = path.join(__dirname, '..');
  const fxSrc = fs.readFileSync(path.join(root, 'renderer', 'fx-canvas.js'), 'utf8');
  const orbSrc = fs.readFileSync(path.join(root, 'renderer', 'orb-nox.js'), 'utf8');
  const extraSrc = fs.readFileSync(path.join(root, 'renderer', 'aether', 'orbs-extra.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

  assert.match(fxSrc, /window\.addEventListener\('blur'/);
  assert.match(orbSrc, /window\.addEventListener\('blur'/);
  assert.match(extraSrc, /win\.addEventListener\('blur'/);
  assert.doesNotMatch(mainSrc, /else\s+openMini\(null\)/, 'miniWin must not be eagerly created hidden on startup');
  assert.match(mainSrc, /createTrayLifecycle\(/);
  assert.match(mainSrc, /psHost\.closeIfIdle\(\)/);
  assert.match(mainSrc, /Полностью выйти/);
});
