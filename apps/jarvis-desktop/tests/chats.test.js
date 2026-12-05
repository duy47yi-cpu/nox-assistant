'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ChatBook, NEW_TITLE } = require('../src/chats/book');

const said = (text) => ({ role: 'user', content: text });

test('старый файл с одним разговором становится первой вкладкой, история не теряется', () => {
  const book = new ChatBook({ history: [said('привет')] });
  assert.equal(book.chats.length, 1);
  assert.equal(book.active().history[0].content, 'привет');
  assert.equal(book.list().chats[0].title, 'привет');
});

test('нет файла или он повреждён — один пустой чат', () => {
  for (const data of [null, {}, { chats: 'x' }, { chats: [{ id: 1 }] }]) {
    const book = new ChatBook(data);
    assert.equal(book.chats.length, 1);
    assert.equal(book.list().chats[0].title, NEW_TITLE);
  }
});

test('новый чат отдельный; пустых вкладок не копится', () => {
  const book = new ChatBook({ history: [said('первый')] });
  const first = book.activeId;
  const chat = book.create();
  assert.notEqual(book.activeId, first);
  assert.equal(chat.history.length, 0);
  assert.equal(book.create(), chat);
  assert.equal(book.chats.length, 2);
});

test('переключение: у чатов разные истории, чужой id отклоняется', () => {
  const book = new ChatBook({ history: [said('первый')] });
  const first = book.activeId;
  book.create().history.push(said('второй'));
  assert.equal(book.select(first), true);
  assert.equal(book.active().history[0].content, 'первый');
  assert.equal(book.select('нет такого'), false);
  assert.equal(book.activeId, first);
});

test('закрытие: активным становится сосед, последний заменяется пустым', () => {
  const book = new ChatBook({ history: [said('а')] });
  const a = book.activeId;
  book.create().history.push(said('б'));
  const b = book.activeId;
  assert.equal(book.close(b), true);
  assert.equal(book.activeId, a);
  assert.equal(book.close('нет такого'), false);
  book.close(a);
  assert.equal(book.chats.length, 1);
  assert.equal(book.active().history.length, 0);
});

test('время последней работы с чатом сохраняется и отдаётся экрану Nox', () => {
  const book = new ChatBook({ history: [said('а')] });
  assert.equal(book.list().chats[0].updatedAt, 0);
  book.touch();
  const stamp = book.list().chats[0].updatedAt;
  assert.ok(stamp > 0);
  const again = new ChatBook(JSON.parse(JSON.stringify(book.toJSON())));
  assert.equal(again.list().chats[0].updatedAt, stamp);
});

test('сохранение и загрузка возвращают чаты и активную вкладку', () => {
  const book = new ChatBook({ history: [said('а')] });
  book.create().history.push(said('длинное сообщение, которое не помещается на вкладке целиком\nвторая строка'));
  const again = new ChatBook(JSON.parse(JSON.stringify(book.toJSON())));
  assert.equal(again.activeId, book.activeId);
  assert.equal(again.chats.length, 2);
  const title = again.list().chats[1].title;
  assert.equal(title.length, 32);
  assert.ok(title.endsWith('…'));
});

test('планировщик задач: stop() остаётся методом и при переданном аварийном стопе', () => {
  const { MissionScheduler } = require('../src/missions/scheduler');
  const s = new MissionScheduler({ store: { due: () => [] }, run: async () => ({}), stop: { isStopped: () => false } });
  assert.doesNotThrow(() => s.stop());
});

test('прерванный ход: реплика без ответа получает пометку, законченная история не меняется', () => {
  const { markCutTurn, INTERRUPTED_TEXT } = require('../src/chats/book');
  const cut = markCutTurn([{ role: 'user', content: 'запиши файл' }]);
  assert.deepEqual(cut.at(-1), { role: 'assistant', content: INTERRUPTED_TEXT });
  const tool = markCutTurn([{ role: 'user', content: 'x' }, { role: 'assistant', content: '', tool_calls: [{ id: 'a' }] }, { role: 'tool', tool_call_id: 'a', content: '{}' }]);
  assert.equal(tool.at(-1).content, INTERRUPTED_TEXT);
  const done = [{ role: 'user', content: 'привет' }, { role: 'assistant', content: 'здравствуйте' }];
  assert.equal(markCutTurn(done).length, 2);
  assert.equal(markCutTurn([]).length, 0);
});

test('select() не переписывает updatedAt старого чата', () => {
  const olderAt = Date.UTC(2026, 10, 14, 12, 0);
  const newerAt = Date.UTC(2026, 10, 18, 9, 0);
  const book = new ChatBook({
    activeId: 'c2',
    chats: [
      { id: 'c1', title: 'Старый чат', history: [said('давно')], updatedAt: olderAt },
      { id: 'c2', title: 'Свежий чат', history: [said('сегодня')], updatedAt: newerAt },
    ],
  });
  book.select('c1');
  assert.equal(book.activeId, 'c1');
  const oldChat = book.chats.find((c) => c.id === 'c1');
  assert.equal(oldChat.updatedAt, olderAt, 'просмотр старого чата не должен менять его дату');
});

test('ChatStorage: миграция v1 → v2, запись только активного чата из 85, удаление закрытого и восстановление оборванного хода', (t) => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { ChatStorage, markCutTurn, INTERRUPTED_TEXT } = require('../src/chats/book');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-chat-storage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const indexFile = path.join(dir, 'conversation.json');

  // 1. Старый монолитный v1-файл с 85 неактивными чатами и 1 активным.
  const v1Chats = Array.from({ length: 85 }, (_, i) => ({
    id: `old-${i}`,
    updatedAt: 1000 + i,
    history: [
      { role: 'user', content: `Старый вопрос ${i}` },
      { role: 'assistant', content: `Длинный ответ ${i}: ` + 'x'.repeat(2000) },
    ],
  }));
  v1Chats.push({ id: 'active-1', updatedAt: 99999, history: [{ role: 'user', content: 'Свежий диалог' }, { role: 'assistant', content: 'Готово' }] });
  fs.writeFileSync(indexFile, JSON.stringify({ activeId: 'active-1', chats: v1Chats }), 'utf8');

  const storage = new ChatStorage(indexFile, { normalizeHistory: (h) => markCutTurn(h) });
  const book = storage.load();
  assert.equal(book.chats.length, 86);
  assert.equal(book.activeId, 'active-1');
  storage.save(book, { touch: true });

  // После миграции conversation.json — лёгкий v2-каталог без историй внутри.
  const catalog = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  assert.equal(catalog.version, 2);
  assert.equal(catalog.chats.length, 86);
  assert.ok(!('history' in catalog.chats[0]), 'истории вынесены в отдельные файлы');
  assert.ok(fs.statSync(indexFile).size < 16000, 'каталог из 86 чатов компактный');

  // 2. Повторная загрузка (холодный старт на v2) и сохранение новой реплики: неактивные файлы не перезаписываются.
  const storage2 = new ChatStorage(indexFile, { normalizeHistory: (h) => markCutTurn(h) });
  const book2 = storage2.load();
  const inactiveFile = storage2.chatFile('old-0');
  const beforeMtime = fs.statSync(inactiveFile).mtimeMs;
  const oldTime = new Date(Date.now() - 60000);
  fs.utimesSync(inactiveFile, oldTime, oldTime);
  const pinnedMtime = fs.statSync(inactiveFile).mtimeMs;

  // Пользователь отправил реплику и приложение аварийно закрылось до ответа.
  book2.active().history.push({ role: 'user', content: 'Последняя реплика перед сбоем' });
  storage2.save(book2, { touch: true });

  assert.equal(fs.statSync(inactiveFile).mtimeMs, pinnedMtime, 'неактивный чат не перезаписан');
  assert.ok(beforeMtime > 0);

  // 3. Перезапуск после сбоя: последняя реплика сохранена и отмечена markCutTurn, старый чат лениво подгружается по select().
  const storage3 = new ChatStorage(indexFile, { normalizeHistory: (h) => markCutTurn(h) });
  const book3 = storage3.load();
  assert.equal(book3.active().history.at(-2).content, 'Последняя реплика перед сбоем');
  assert.equal(book3.active().history.at(-1).content, INTERRUPTED_TEXT);
  assert.equal(book3.select('old-0'), true);
  assert.equal(book3.active().history[0].content, 'Старый вопрос 0');

  // 4. Закрытие чата удаляет его файл с диска.
  book3.close('old-0');
  storage3.save(book3, { deletedIds: ['old-0'] });
  assert.equal(fs.existsSync(inactiveFile), false, 'файл закрытого чата удалён');
});

test('ChatStorage сохраняет исходные байты повреждённого файла перед первой заменой', (t) => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { ChatStorage } = require('../src/chats/book');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-chat-damaged-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  for (const scope of ['catalog', 'history']) {
    const storage = new ChatStorage(path.join(root, scope, 'conversation.json'));
    const first = storage.load();
    first.active().history.push(said('Сообщение до сбоя'));
    storage.save(first);
    const damagedFile = scope === 'catalog' ? storage.indexFile : storage.chatFile(first.activeId);
    const original = Buffer.from('{"history":[{"content":"Запись до сбоя"}');
    fs.writeFileSync(damagedFile, original);

    const reopened = storage.load();
    reopened.active().history.push(said('Новое сообщение'));
    storage.save(reopened);
    storage.save(reopened);
    const dir = path.dirname(damagedFile);
    const copies = fs.readdirSync(dir).filter((name) => name.startsWith(`${path.basename(damagedFile)}.damaged-`));
    assert.equal(copies.length, 1, scope);
    assert.deepEqual(fs.readFileSync(path.join(dir, copies[0])), original);
    assert.deepEqual(storage.load().active().history, [said('Новое сообщение')]);
  }
});
