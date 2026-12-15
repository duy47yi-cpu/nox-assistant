'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Agent } = require('../src/agent/loop');
const { DeepSeekClient } = require('../src/brain/deepseek');
const { createActivityEmitter, describeToolActivity, describeModelStage } = require('../src/agent/activity');
const { ToolRegistry } = require('../src/tools/registry');
const { ApprovalBroker } = require('../src/policy/approvals');
const { createStore } = require('../renderer/aether/store');

function makeAgent({ brain, tools = [], mode = 'full', approvals = new ApprovalBroker(), context = null, stream = true } = {}) {
  const registry = new ToolRegistry();
  for (const t of tools) registry.register(t);
  const events = [];
  const journal = { append() {}, lastUnclosedHands() { return null; } };
  const agent = new Agent({
    brain,
    tools: registry,
    approvals,
    journal,
    emit: (ev) => events.push(ev),
    mode,
    chatReplies: true,
    stream,
    ...(context ? { context } : {}),
  });
  return { agent, events, approvals };
}

function makeStoreForTest(initialChats = [{ id: 'chat-1', title: 'Чат 1' }, { id: 'chat-2', title: 'Чат 2' }]) {
  let activeId = initialChats[0].id;
  const histories = new Map(initialChats.map((c) => [c.id, []]));
  const bridge = {
    has: () => true,
    errText: (e) => (e && e.message) || String(e),
    async call(method, ...args) {
      if (method === 'chatList') return { chats: initialChats, activeId };
      if (method === 'chatSelect') {
        activeId = args[0];
        return { ok: true, chats: initialChats, activeId };
      }
      if (method === 'chatHistory') return histories.get(activeId) || [];
      if (method === 'stop') return { ok: true };
      return { ok: true };
    },
  };
  const store = createStore({ bridge, storage: null });
  store.state.chats = initialChats;
  store.state.activeChatId = activeId;
  return { store, histories };
}

test('1. Обычный вопрос: честный статус анализа без фейкового поиска и потоковый текст', async () => {
  const brain = {
    async chat({ onDelta, onStreamEvent }) {
      if (onStreamEvent) onStreamEvent({ phase: 'answering' });
      if (onDelta) {
        onDelta('Привет! ');
        onDelta('Чем помочь?');
      }
      return { content: 'Привет! Чем помочь?', reasoningContent: null, toolCalls: [] };
    },
  };
  const { agent, events } = makeAgent({ brain });
  const res = await agent.run('Привет, как дела?', { ownerText: 'Привет, как дела?', chatId: 'chat-1' });
  assert.equal(res.ok, true);

  const acts = events.filter((e) => e.type === 'activity').map((e) => e.event);
  const texts = events.filter((e) => e.type === 'text').map((e) => e.delta);
  assert.deepEqual(texts, ['Привет! ', 'Чем помочь?']);
  assert.ok(acts.some((a) => a.kind === 'stage.updated' && a.summary === 'Анализирую запрос…'));
  assert.ok(acts.some((a) => a.kind === 'answer.delta'));
  assert.ok(acts.some((a) => a.kind === 'task.completed'));
  // Достоверность: никакого фейкового поиска или проверки кода.
  assert.equal(acts.some((a) => a.kind === 'search.started' || /поиск|ищу|код/i.test(a.summary || '')), false);
});

test('2. Сложная задача программирования: чтение, проверка кода и скрытые рассуждения без утечки текста', async () => {
  let round = 0;
  const secretThought = 'INTERNAL_CHAIN_OF_THOUGHT_DO_NOT_LEAK_42';
  const brain = {
    async chat({ onDelta, onStreamEvent }) {
      round += 1;
      if (round === 1) {
        if (onStreamEvent) onStreamEvent({ phase: 'reasoning' });
        return {
          content: '',
          reasoningContent: secretThought,
          toolCalls: [
            { id: 'c1', name: 'fs_read_lines', args: { path: 'src/app.js' } },
            { id: 'c2', name: 'project_diagnostics', args: {} },
          ],
        };
      }
      if (onStreamEvent) onStreamEvent({ phase: 'answering' });
      if (onDelta) onDelta('Ошибка найдена и исправлена.');
      return { content: 'Ошибка найдена и исправлена.', reasoningContent: null, toolCalls: [] };
    },
  };
  const tools = [
    { name: 'fs_read_lines', risk: 'T0', description: 'read', parameters: { type: 'object', properties: { path: { type: 'string' } } }, async run() { return { ok: true, summary: 'прочитано' }; } },
    { name: 'project_diagnostics', risk: 'T0', description: 'diag', parameters: { type: 'object', properties: {} }, async run() { return { ok: true, summary: '0 ошибок' }; } },
  ];
  const { agent, events } = makeAgent({ brain, tools });
  await agent.run('Проверь src/app.js на ошибки', { ownerText: 'Проверь src/app.js на ошибки', chatId: 'chat-1' });

  const acts = events.filter((e) => e.type === 'activity').map((e) => e.event);
  const summaries = acts.map((a) => a.summary || '');
  assert.ok(summaries.some((s) => s === 'Обдумываю решение…'));
  assert.ok(summaries.some((s) => s.includes('Читаю файл app.js')));
  assert.ok(summaries.some((s) => s === 'Проверяю код на ошибки…'));
  assert.ok(summaries.some((s) => s === 'Анализирую результаты проверки кода…'));
  // Скрытые рассуждения не утекают ни в одно событие активности.
  assert.equal(JSON.stringify(acts).includes(secretThought), false);
});

test('3. Поиск информации: конкретный запрос, реальное число источников и чтение страницы', async () => {
  let round = 0;
  const brain = {
    async chat({ onDelta }) {
      round += 1;
      if (round === 1) {
        return {
          content: '',
          toolCalls: [{ id: 's1', name: 'web_search', args: { query: 'продавцы на Playerok' } }],
        };
      }
      if (round === 2) {
        return {
          content: '',
          toolCalls: [{ id: 's2', name: 'web_fetch', args: { url: 'https://playerok.com/catalog' } }],
        };
      }
      if (onDelta) onDelta('Сравнил предложения.');
      return { content: 'Сравнил предложения.', toolCalls: [] };
    },
  };
  const tools = [
    {
      name: 'web_search', risk: 'T0', description: 'search',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
      async run() {
        return {
          ok: true,
          summary: 'ok',
          data: {
            results: [
              { title: 'Playerok каталог', url: 'https://playerok.com/catalog', snippet: 'Предложения' },
              { title: 'Отзывы Playerok', url: 'https://example.org/reviews', snippet: 'Рейтинг' },
            ],
          },
        };
      },
    },
    {
      name: 'web_fetch', risk: 'T0', description: 'fetch',
      parameters: { type: 'object', properties: { url: { type: 'string' } } },
      async run() { return { ok: true, summary: 'read', data: { title: 'Каталог Playerok', url: 'https://playerok.com/catalog' } }; },
    },
  ];
  const { agent, events } = makeAgent({ brain, tools });
  await agent.run('Найди продавцов на Playerok', { ownerText: 'Найди продавцов на Playerok', chatId: 'chat-1' });

  const acts = events.filter((e) => e.type === 'activity').map((e) => e.event);
  assert.ok(acts.some((a) => a.kind === 'search.started' && a.summary.includes('продавцы на Playerok')));
  const resultsEv = acts.find((a) => a.kind === 'search.results');
  assert.ok(resultsEv);
  assert.equal(resultsEv.payload.count, 2); // Строго реальное количество
  assert.ok(acts.some((a) => a.kind === 'page.read' && a.summary.includes('playerok.com')));
  assert.ok(acts.some((a) => a.kind === 'stage.updated' && a.summary === 'Сравниваю найденные данные…'));
});

test('4. Извлечение воспоминаний: автоматический контекст и инструмент recall', async () => {
  let round = 0;
  const brain = {
    async chat() {
      round += 1;
      if (round === 1) {
        return { content: '', toolCalls: [{ id: 'm1', name: 'recall', args: { query: 'прошлые поручения' } }] };
      }
      return { content: 'Вспомнил предыдущее поручение.', toolCalls: [] };
    },
  };
  const tools = [
    {
      name: 'recall', risk: 'T0', description: 'recall',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
      async run() { return { ok: true, summary: 'найдено', data: { items: [{ text: 'Поручение А' }] } }; },
    },
  ];
  const { agent, events } = makeAgent({
    brain,
    tools,
    context: () => 'Факт из памяти: пользователь предпочитает краткие сводки.',
  });
  await agent.run('Вспомни прошлые поручения', { ownerText: 'Вспомни прошлые поручения', chatId: 'chat-1' });

  const memActs = events.filter((e) => e.type === 'activity' && e.event.kind === 'memory.recalled').map((e) => e.event.summary);
  assert.ok(memActs.some((s) => s === 'Вспоминаю сохранённый контекст…'));
  assert.ok(memActs.some((s) => s.includes('прошлые поручения')));
  assert.ok(memActs.some((s) => s === 'Найдено в памяти: 1'));
});

test('5. Создание документа: подготовка, проверка результата и готовность артефакта', async () => {
  let round = 0;
  const brain = {
    async chat() {
      round += 1;
      if (round === 1) {
        return { content: '', toolCalls: [{ id: 'd1', name: 'document_write', args: { path: 'reports/plan.docx', content: 'План' } }] };
      }
      return { content: 'Документ готов.', toolCalls: [] };
    },
  };
  const tools = [
    {
      name: 'document_write', risk: 'T1', description: 'write doc',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } },
      async run() { return { ok: true, summary: 'создан', data: { path: 'reports/plan.docx', size: 1024 } }; },
      async verify() { return { status: 'confirmed', evidence: 'файл на диске' }; },
    },
  ];
  const { agent, events } = makeAgent({ brain, tools });
  await agent.run('Создай документ plan.docx', { ownerText: 'Создай документ plan.docx', chatId: 'chat-1' });

  const acts = events.filter((e) => e.type === 'activity').map((e) => e.event);
  assert.ok(acts.some((a) => a.kind === 'tool.started' && a.summary.includes('Подготавливаю документ plan.docx')));
  assert.ok(acts.some((a) => a.kind === 'tool.verifying' && a.summary === 'Проверяю результат…'));
  assert.ok(acts.some((a) => a.kind === 'artifact.ready' && a.summary.includes('plan.docx')));
});

test('6. Многошаговое поручение: последовательность этапов, монотонный seq и итог времени в done', async () => {
  let round = 0;
  const brain = {
    async chat() {
      round += 1;
      if (round === 1) return { content: '', toolCalls: [{ id: 't1', name: 'study_calculation', args: { expression: '12*45' } }] };
      if (round === 2) return { content: '', toolCalls: [{ id: 't2', name: 'document_write', args: { path: 'calc.md', content: '540' } }] };
      return { content: 'Готово: 540 записано в calc.md.', toolCalls: [] };
    },
  };
  const tools = [
    { name: 'study_calculation', risk: 'T0', description: 'calc', parameters: { type: 'object', properties: { expression: { type: 'string' } } }, async run() { return { ok: true, summary: '540' }; } },
    { name: 'document_write', risk: 'T1', description: 'doc', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } }, async run() { return { ok: true, summary: 'ok', data: { path: 'calc.md', size: 12 } }; }, async verify() { return { status: 'confirmed' }; } },
  ];
  const { agent, events } = makeAgent({ brain, tools });
  await agent.run('Посчитай и сохрани', { ownerText: 'Посчитай и сохрани', chatId: 'chat-1' });

  const acts = events.filter((e) => e.type === 'activity').map((e) => e.event);
  for (let i = 1; i < acts.length; i += 1) {
    assert.ok(acts[i].seq > acts[i - 1].seq, 'seq должен строго возрастать');
  }
  assert.ok(acts.some((a) => a.summary === 'Выполняю расчёты…'));
  assert.ok(acts.some((a) => a.summary.includes('Подготавливаю документ calc.md')));
  const doneEv = events.find((e) => e.type === 'done');
  assert.ok(doneEv && Array.isArray(doneEv.activitySteps) && doneEv.activitySteps.length >= 3);
  assert.ok(Number.isFinite(doneEv.workElapsedMs) && doneEv.workElapsedMs >= 0);
});

test('7. Ошибка инструмента: честный статус tool.failed без фейкового успеха', async () => {
  let round = 0;
  const brain = {
    async chat() {
      round += 1;
      if (round === 1) return { content: '', toolCalls: [{ id: 'f1', name: 'terminal_exec', args: { command: 'node --test' } }] };
      return { content: 'Тесты упали.', toolCalls: [] };
    },
  };
  const tools = [
    { name: 'terminal_exec', risk: 'T1', description: 'exec', parameters: { type: 'object', properties: { command: { type: 'string' } } }, async run() { return { ok: false, summary: 'exit code 1' }; } },
  ];
  const { agent, events } = makeAgent({ brain, tools });
  await agent.run('Запусти тесты', { ownerText: 'Запусти тесты', chatId: 'chat-1' });

  const acts = events.filter((e) => e.type === 'activity').map((e) => e.event);
  assert.ok(acts.some((a) => a.kind === 'tool.started' && a.summary === 'Проверяю код на ошибки…'));
  assert.ok(acts.some((a) => a.kind === 'tool.failed' && a.summary === 'Проверка кода завершилась с ошибкой'));
});

test('8. Отмена выполнения: task.cancelled и отсутствие зависших активных статусов в Store', async () => {
  const brain = {
    async chat({ signal }) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2000);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
      const err = new Error('запрос отменён');
      err.name = 'AbortError';
      throw err;
    },
  };
  const { agent, events } = makeAgent({ brain });
  const runPromise = agent.run('Долгий запрос', { ownerText: 'Долгий запрос', chatId: 'chat-1' });
  await new Promise((r) => setTimeout(r, 20));
  agent.stop();
  const res = await runPromise;
  assert.equal(res.outcome, 'stopped');

  const { store } = makeStoreForTest();
  for (const ev of events) store.onAgentEvent(ev);
  assert.equal(store.state.activeTurn, null, 'после отмены активного хода быть не должно');
  const last = store.state.feedItems.at(-1);
  assert.ok(last && last.cancelled === true);
  assert.equal(last.activitySteps.some((s) => s.status === 'running' || s.status === 'waiting'), false);

  // Позднее событие после отмены не воскрешает статус.
  const doneEv = events.find((e) => e.type === 'done');
  store.onAgentEvent({
    type: 'activity',
    runId: doneEv.runId,
    chatId: 'chat-1',
    event: { version: 1, taskId: doneEv.runId, chatId: 'chat-1', seq: 99, eventId: `${doneEv.runId}:99`, kind: 'stage.updated', summary: 'Поздний статус' },
  });
  assert.equal(store.state.activeTurn, null);
});

test('9. Ожидание подтверждения: approval.required в потоке активности и продолжение после согласия', async () => {
  let round = 0;
  const brain = {
    async chat() {
      round += 1;
      if (round === 1) return { content: '', toolCalls: [{ id: 'a1', name: 'fs_edit', args: { path: 'config.json' } }] };
      return { content: 'Файл обновлён.', toolCalls: [] };
    },
  };
  const tools = [
    {
      name: 'fs_edit', risk: 'T2', description: 'edit',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
      async run() { return { ok: true, summary: 'изменён' }; },
      async verify() { return { status: 'confirmed' }; },
    },
  ];
  const approvals = new ApprovalBroker();
  const { agent, events } = makeAgent({ brain, tools, mode: 'ask', approvals });
  const runPromise = agent.run('Отредактируй config.json', { ownerText: 'Отредактируй config.json', chatId: 'chat-1' });

  // Ждём появления запроса подтверждения и одобряем его.
  await new Promise((r) => setTimeout(r, 25));
  const reqEv = events.find((e) => e.type === 'approval_request');
  assert.ok(reqEv, 'должен прийти approval_request');
  const waitingAct = events.find((e) => e.type === 'activity' && e.event.kind === 'approval.required');
  assert.ok(waitingAct && waitingAct.event.summary === 'Ожидаю подтверждения…');
  approvals.respond(reqEv.id, 'once');

  const res = await runPromise;
  assert.equal(res.ok, true);
});

test('10 & 11. Переключение между чатами и два одновременно выполняемых поручения без смешивания событий', async () => {
  const { store } = makeStoreForTest([
    { id: 'chat-a', title: 'Чат A' },
    { id: 'chat-b', title: 'Чат B' },
  ]);

  // Поручение 1 стартует в chat-a (активный чат).
  store.onAgentEvent({ type: 'activity', runId: 'run-a', chatId: 'chat-a', event: { version: 1, taskId: 'run-a', chatId: 'chat-a', seq: 1, eventId: 'run-a:1', kind: 'accepted', summary: 'Запрос принят' } });
  store.onAgentEvent({ type: 'activity', runId: 'run-a', chatId: 'chat-a', event: { version: 1, taskId: 'run-a', chatId: 'chat-a', seq: 2, eventId: 'run-a:2', kind: 'search.started', summary: 'Ищу: продавцы на Playerok…', payload: { query: 'продавцы на Playerok' } } });
  store.onAgentEvent({ type: 'text', runId: 'run-a', chatId: 'chat-a', delta: 'Ответ A: ' });

  // Одновременно стартует поручение 2 в chat-b (фоновый чат).
  store.onAgentEvent({ type: 'activity', runId: 'run-b', chatId: 'chat-b', event: { version: 1, taskId: 'run-b', chatId: 'chat-b', seq: 1, eventId: 'run-b:1', kind: 'accepted', summary: 'Запрос принят' } });
  store.onAgentEvent({ type: 'activity', runId: 'run-b', chatId: 'chat-b', event: { version: 1, taskId: 'run-b', chatId: 'chat-b', seq: 2, eventId: 'run-b:2', kind: 'tool.started', summary: 'Проверяю код на ошибки…' } });
  store.onAgentEvent({ type: 'text', runId: 'run-b', chatId: 'chat-b', delta: 'Ответ B: ' });

  // Проверяем, что в chat-a НЕТ событий из chat-b.
  assert.equal(store.state.activeTurn.runId, 'run-a');
  assert.equal(store.state.activeTurn.text, 'Ответ A: ');
  assert.equal(store.state.activeTurn.activitySteps.length, 1);
  assert.match(store.state.activeTurn.activitySteps[0].label, /Playerok/);

  // Переключаемся на chat-b — видим его изолированный живой статус и текст.
  await store.selectChat('chat-b', { force: true });
  assert.equal(store.state.activeChatId, 'chat-b');
  assert.ok(store.state.activeTurn, 'в chat-b должен восстановиться его активный ход');
  assert.equal(store.state.activeTurn.runId, 'run-b');
  assert.equal(store.state.activeTurn.text, 'Ответ B: ');
  assert.equal(store.state.activeTurn.activitySteps[0].label, 'Проверяю код на ошибки…');

  // Завершаем run-a в фоне: это НЕ должно трогать активный chat-b!
  store.onAgentEvent({ type: 'done', runId: 'run-a', chatId: 'chat-a', status: 'succeeded', outcome: 'answered' });
  assert.equal(store.state.activeTurn.runId, 'run-b');
  assert.equal(store.state.activeTurn.text, 'Ответ B: ');

  // Возвращаемся в chat-a: завершённый ход НЕ показывает активный статус.
  await store.selectChat('chat-a', { force: true });
  assert.equal(store.state.activeTurn, null);

  // Возвращаемся в chat-b и завершаем его.
  await store.selectChat('chat-b', { force: true });
  store.onAgentEvent({ type: 'text', runId: 'run-b', chatId: 'chat-b', delta: 'всё чисто.' });
  store.onAgentEvent({ type: 'done', runId: 'run-b', chatId: 'chat-b', status: 'succeeded', outcome: 'answered' });
  assert.equal(store.state.activeTurn, null);
  assert.equal(store.state.feedItems.at(-1).text, 'Ответ B: всё чисто.');
});

test('Streaming: DeepSeekClient разделяет reasoning/answering фазы и поток текста без утечки рассуждений', async () => {
  const sseChunks = [
    'data: {"choices":[{"delta":{"reasoning_content":"секретная мысль 1"}}]}\n\n',
    'data: {"choices":[{"delta":{"reasoning_content":"секретная мысль 2"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Первая часть. "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Вторая часть."},"finish_reason":"stop"}]}\n\n',
    'data: [DONE]\n\n',
  ];
  const encoder = new TextEncoder();
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: (async function* () {
      for (const chunk of sseChunks) yield encoder.encode(chunk);
    })(),
  });
  const client = new DeepSeekClient({ baseUrl: 'https://example.local/v1', apiKey: 'test-key', model: 'm', fetchImpl: fakeFetch });
  const deltas = [];
  const streamEvents = [];
  const res = await client.chat({
    messages: [{ role: 'user', content: 'hi' }],
    onDelta: (d) => deltas.push(d),
    onStreamEvent: (ev) => streamEvents.push(ev),
  });
  assert.deepEqual(deltas, ['Первая часть. ', 'Вторая часть.']);
  assert.deepEqual(streamEvents, [{ phase: 'reasoning' }, { phase: 'answering' }]);
  assert.equal(res.content, 'Первая часть. Вторая часть.');
});

test('Достоверность и защита секретов: маскировка ключей и отсутствие дублей/мерцания', () => {
  const emitted = [];
  const emitter = createActivityEmitter('run-sec', (e) => emitted.push(e), { chatId: 'chat-sec' });
  const e1 = emitter.emit('stage.updated', { summary: 'Анализирую запрос…' });
  const e2 = emitter.emit('stage.updated', { summary: 'Анализирую запрос…' });
  assert.ok(e1);
  assert.equal(e2, null, 'идентичный подряд статус не должен дублироваться в IPC');

  const desc = describeToolActivity('web_search', { query: 'token=sk-1234567890abcdef1234567890' }, 'start');
  assert.equal(desc.summary.includes('sk-1234567890abcdef1234567890'), false, 'секрет обязан маскироваться');
  assert.equal(describeModelStage({ round: 1, phase: 'start' }), 'Анализирую запрос…');
  assert.equal(describeModelStage({ round: 2, hadSearch: true, phase: 'start' }), 'Сравниваю найденные данные…');
});
