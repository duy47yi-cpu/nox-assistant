'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  buildLocalMemorySummary,
  parseAiMemoryJson,
  parseMemoryAskIntent,
  hashMemoryItems,
} = require('../src/memory/summary');
const { describePacks, applyPackSelection, availableCommands } = require('../src/commands/packs');
const { CommandStore } = require('../src/commands/store');
const { chatHistoryRows } = require('../src/agent/sources');
const { createStore } = require('../renderer/aether/store');

function makeTempCommandStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-round2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new CommandStore(path.join(dir, 'commands.json'));
}

test('Сводка памяти: индивидуальная сборка без шаблонов, с дедупликацией и разбором команд', () => {
  const empty = buildLocalMemorySummary([]);
  assert.equal(empty.empty, true);
  assert.deepEqual(empty.sections, []);

  const items = [
    { id: '1', text: 'Я люблю кошек и меня зовут Абу', kind: 'profile' },
    { id: '2', text: 'люблю кошек', kind: 'note' },
    { id: '3', text: 'зовут Абу', kind: 'note' },
    { id: '4', text: 'Собираем помощник Nox на Electron', kind: 'note', about: 'Nox Assistant' },
  ];
  const sum = buildLocalMemorySummary(items);
  assert.equal(sum.empty, false);
  assert.equal(sum.count, 4);
  assert.ok(sum.sections.some((s) => s.title === 'О тебе' && /Ты любишь кошек/i.test(s.body)));
  assert.ok(sum.sections.some((s) => s.title === 'Nox Assistant'));
  // Дубли «люблю кошек» и «зовут Абу» не плодят лишний шумный раздел
  assert.equal(sum.sections.some((s) => s.title === 'Заметки и предпочтения'), false);
  assert.ok(sum.suggestions.length >= 2);
  assert.equal(hashMemoryItems(items).length, 24);

  const parsed = parseAiMemoryJson('```json\n{"sections":[{"title":"Проекты","body":"Работаешь над Nox."}],"suggestions":["Что улучшить дальше?"]}\n```');
  assert.deepEqual(parsed, {
    sections: [{ title: 'Проекты', body: 'Работаешь над Nox.' }],
    suggestions: ['Что улучшить дальше?'],
  });

  assert.equal(parseMemoryAskIntent('Запомни, что я живу в Душанбе').type, 'remember');
  assert.equal(parseMemoryAskIntent('Забудь про кошек').type, 'forget');
  assert.equal(parseMemoryAskIntent('Меня зовут Абу').type, 'remember');
  assert.equal(parseMemoryAskIntent('Что ты обо мне знаешь?').type, 'ask');
});

test('Паки команд: describePacks отдаёт подробный состав, applyPackSelection выборочно ставит и удаляет', (t) => {
  const store = makeTempCommandStore(t);
  const avail = availableCommands('browser');
  assert.ok(avail.length >= 4);

  const before = describePacks(store.list()).find((p) => p.id === 'browser');
  assert.equal(before.installed, 0);
  assert.equal(before.commands[0].installed, false);
  assert.ok(Array.isArray(before.commands[0].phrases) && before.commands[0].phrases.length > 0);
  assert.ok(Array.isArray(before.commands[0].steps) && before.commands[0].steps.length > 0);

  const pick = [avail[0].name, avail[1].name];
  const res1 = applyPackSelection(store, 'browser', { includeNames: pick });
  assert.deepEqual(res1.added, pick);
  assert.deepEqual(res1.removed, []);

  const mid = describePacks(store.list()).find((p) => p.id === 'browser');
  assert.equal(mid.installed, 2);
  assert.equal(mid.commands.find((c) => c.name === pick[0]).installed, true);
  assert.equal(mid.commands.find((c) => c.name === avail[2].name).installed, false);

  const res2 = applyPackSelection(store, 'browser', {
    includeNames: [avail[2].name],
    removeNames: [pick[0]],
  });
  assert.deepEqual(res2.added, [avail[2].name]);
  assert.deepEqual(res2.removed, [pick[0]]);

  const after = describePacks(store.list()).find((p) => p.id === 'browser');
  assert.equal(after.installed, 2);
  assert.equal(after.commands.find((c) => c.name === pick[0]).installed, false);
  assert.equal(after.commands.find((c) => c.name === avail[2].name).installed, true);
});

test('Промежуточный процесс поиска: помечается в chatHistoryRows и автоматически сворачивается в store', async () => {
  const history = [
    { role: 'user', content: 'Кто такой Кир 2?' },
    { role: 'assistant', content: 'Ищу свежие данные про Кира II…', tool_calls: [{ id: 'c1', function: { name: 'web_search', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: JSON.stringify({ ok: true, data: { results: [] } }) },
    { role: 'assistant', content: 'Поиск ушёл не туда, уточню запрос.', tool_calls: [{ id: 'c2', function: { name: 'web_search', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c2', content: JSON.stringify({ ok: true, data: { results: [] } }) },
    { role: 'assistant', content: 'Кир II Великий — основатель державы Ахеменидов.' },
  ];

  const rows = chatHistoryRows(history);
  assert.equal(rows[1].intermediate, true);
  assert.equal(rows[2].intermediate, true);
  assert.equal(rows[3].intermediate, undefined);

  // Проверка живого потока в store: текст перед tool_start уходит в progressNotes, итог чистый.
  const store = createStore({
    bridge: {
      has: (name) => name === 'chatHistory',
      call: async (name) => (name === 'chatHistory' ? rows : null),
      errText: (e) => String(e),
    },
    storage: null,
  });

  store.onAgentEvent({ type: 'text', delta: 'Ищу данные…' });
  store.onAgentEvent({ type: 'tool_start', id: 't1', name: 'web_search', args: { query: 'Кир II' } });
  assert.deepEqual(store.state.activeTurn.progressNotes, ['Ищу данные…']);
  assert.equal(store.state.activeTurn.text, '');
  store.onAgentEvent({ type: 'tool_result', id: 't1', name: 'web_search', ok: true, summary: 'найдено' });
  store.onAgentEvent({ type: 'text', delta: 'Вот итоговый ответ.' });
  store.onAgentEvent({ type: 'done', status: 'succeeded' });

  const doneTurn = store.state.feedItems.at(-1);
  assert.equal(doneTurn.text, 'Вот итоговый ответ.');
  assert.deepEqual(doneTurn.progressNotes, ['Ищу данные…']);

  // Проверка загрузки истории: 2 промежуточных сообщения свёрнуты в progressNotes итогового ответа!
  await store.loadChatHistory();
  assert.equal(store.state.feedItems.length, 2); // 1 user + 1 assistant
  assert.equal(store.state.feedItems[1].text, 'Кир II Великий — основатель державы Ахеменидов.');
  assert.deepEqual(store.state.feedItems[1].progressNotes, [
    'Ищу свежие данные про Кира II…',
    'Поиск ушёл не туда, уточню запрос.',
  ]);
});
