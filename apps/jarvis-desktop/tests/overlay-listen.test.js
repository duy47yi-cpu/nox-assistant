'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { clockSnapshot } = require('../src/widgets/day');
const { clockView } = require('../renderer/aether/widgets-model');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('«Джарвис на рабочем столе»: мини-окно открывается и закрывается из настроек и при старте', () => {
  const main = read('main.js');
  assert.match(main, /function openMini\(\)/);
  assert.match(main, /function closeMini\(\)/);
  assert.match(main, /renderer', 'mini\.html'/);
  assert.match(main, /key === 'desktopOverlay'\) \{ if \(value\) openMini\(\); else closeMini\(\); \}/);
  assert.match(main, /readSettings\(\)\.desktopOverlay === true\) openMini\(\)/);
  assert.match(main, /ipcMain\.handle\('mini:close'/);
  assert.match(main, /ipcMain\.handle\('window:showMain'/);
  // Мини-окно не должно получать чужие каналы: только своё отправляющее окно.
  assert.match(main, /function fromMini\(event\)/);
  assert.match(read('preload.js'), /showMain: \(\) => ipcRenderer\.invoke\('window:showMain'\)/);
  assert.match(read('preload.js'), /closeMini: \(\) => ipcRenderer\.invoke\('mini:close'\)/);
  assert.match(read('renderer', 'mini.html'), /id="miniHide"/);
  assert.match(read('renderer', 'mini.js'), /miniHide.*closeMini/);
  const settings = read('renderer', 'aether', 'components', 'settings-view.js');
  assert.match(settings, /makeToggleRow\('Мини-оверлей поверх других программ', '', s\.desktopOverlay, \(v\) => store\.setSetting\('desktopOverlay', v\)\)/);
});

test('Автовключение микрофона запускает захват только после готовности окна', () => {
  const main = read('main.js');
  assert.match(main, /function startDictation\(\{ uiRequested \}\)/);
  assert.match(main, /function stopDictation\(\)/);
  assert.match(main, /let dictationMode = 'off'/);
  assert.match(main, /win\.webContents\.once\('did-finish-load', \(\) => \{\s*if \(readSettings\(\)\.alwaysListen === true && readSettings\(\)\.dictation !== false\)/);
  assert.match(main, /setDictationMode\(saved === 'quiet' \? 'quiet' : 'listening', \{ persist: false \}\)/);
  const settings = read('renderer', 'aether', 'components', 'settings-view.js');
  assert.match(settings, /makeToggleRow\('Автовключение микрофона', '', s\.alwaysListen, \(value\) => store\.setSetting\('alwaysListen', value\)\)/);
});

test('шар реагирует на голос: без настоящего уровня — оценка по времени, пока отвечает или слушает', () => {
  const orb = read('renderer', 'orb.js');
  assert.match(orb, /this\.state === 'speaking' \|\| this\.state === 'listening'\)\) this\.voiceTarget = /);
});

test('панель дня показывает сегодняшнее напоминание, включая просроченное', () => {
  const now = new Date('2026-11-27T12:00:00Z');
  const reminders = [
    { text: 'Отложенное на завтра', dueAt: '2026-11-28T09:00:00Z' },
    { text: 'Сегодня после обеда', dueAt: '2026-11-27T15:00:00Z' },
    { text: 'Вчерашний звонок', dueAt: '2026-11-26T18:00:00Z' },
  ];
  const clock = clockSnapshot(() => reminders, now, 'UTC');
  assert.equal(clock.next.text, 'Сегодня после обеда');
  assert.equal(clock.next.overdue, false);

  const later = clockSnapshot(() => reminders, new Date('2026-11-27T16:00:00Z'), 'UTC');
  assert.equal(later.next.text, 'Сегодня после обеда');
  assert.equal(later.next.overdue, true);

  const overdue = clockSnapshot(() => [reminders[2]], new Date('2026-11-27T16:00:00Z'), 'UTC');
  assert.equal(overdue.next.text, 'Вчерашний звонок');
  assert.equal(overdue.next.overdue, true);

  const view = clockView(clock, now);
  assert.match(view.reminder.text, /Далее · 15:00 · Сегодня после обеда · через 180 мин/);
  const widgets = read('renderer', 'aether', 'components', 'day-widgets.js');
  assert.match(widgets, /bridge\.call\('widgetsData', \{ view: 'day' \}\)/);
  assert.match(widgets, /write\(reminder, view\.reminder\.text\)/);
});
