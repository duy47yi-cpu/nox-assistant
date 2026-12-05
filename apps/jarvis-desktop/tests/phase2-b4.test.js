'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  ACTIVITY_VERSION,
  createActivityEmitter,
  validateAdaptiveBlock,
  parseAdaptiveBlocksFromText,
  buildAdaptiveBlocks,
} = require('../src/agent/activity');
const { createIllustrator, illustrationRequest } = require('../src/agent/illustrations');
const { Agent } = require('../src/agent/loop');
const { ToolRegistry } = require('../src/tools/registry');
const { chatHistoryRows } = require('../src/agent/sources');
const storeMod = require('../renderer/aether/store');
const mdMod = require('../renderer/aether/markdown');

// Минимальный DOM-мок для проверки инкрементального стриминга Markdown в Node без jsdom.
function createMiniDom() {
  class MiniNode {
    constructor(nodeType, tagName = '', text = '') {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this._text = text;
      this.className = '';
      this.children = [];
      this.parentElement = null;
      this.attributes = new Map();
    }
    get textContent() {
      if (this.nodeType === 3) return this._text;
      return this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v ?? '');
      this.children = [];
    }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.nodeType === 11) {
          this.append(...n.children.slice());
          n.children = [];
        } else {
          n.parentElement = this;
          this.children.push(n);
        }
      }
    }
    insertBefore(node, ref) {
      const idx = this.children.indexOf(ref);
      if (idx < 0) return this.append(node);
      node.parentElement = this;
      this.children.splice(idx, 0, node);
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentElement = null;
      this.children = [];
      this.append(...nodes);
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    addEventListener() {}
  }
  return {
    createElement: (tag) => new MiniNode(1, tag.toUpperCase()),
    createTextNode: (t) => new MiniNode(3, '#text', String(t ?? '')),
    createDocumentFragment: () => new MiniNode(11, '#fragment'),
  };
}

test('B4: ActivityEvent v1 enforces monotonic seq, masks secrets, and closes after terminal event', () => {
  const received = [];
  const emitter = createActivityEmitter('run-42', (ev) => received.push(ev));

  const e1 = emitter.emit('accepted', { summary: 'Запрос принят' });
  const e2 = emitter.emit('search.started', {
    summary: 'Поиск с ключом sk-secretkey1234567890abcdef',
    payload: { query: 'Челябинск погода token=ghp_1234567890abcdef12345678', news: false },
  });
  const e3 = emitter.emit('task.completed', { summary: 'Готово', payload: { status: 'succeeded' } });
  const e4 = emitter.emit('search.results', { summary: 'Позднее событие' });

  assert.equal(e1.version, ACTIVITY_VERSION);
  assert.equal(e1.taskId, 'run-42');
  assert.equal(e1.seq, 1);
  assert.equal(e1.eventId, 'run-42:1');
  assert.equal(e2.seq, 2);
  assert.doesNotMatch(e2.summary, /sk-secretkey/i);
  assert.doesNotMatch(e2.payload.query, /ghp_1234567890/i);
  assert.equal(e3.seq, 3);
  assert.equal(e3.kind, 'task.completed');
  assert.equal(e4, null, 'events after terminal kind must be dropped');
  assert.equal(received.length, 3);
});

test('B4: Adaptive blocks schema validates safe blocks and rejects HTML/JS and 1-row tables', () => {
  assert.equal(validateAdaptiveBlock({ type: 'html', content: '<script>alert(1)</script>' }), null);
  assert.equal(validateAdaptiveBlock({
    type: 'fact_table',
    columns: ['Параметр', 'Значение'],
    rows: [['Один факт', '42']],
  }), null, '1-row table must be rejected');

  const table = validateAdaptiveBlock({
    type: 'fact_table',
    title: 'Челябинск',
    columns: ['Характеристика', 'Значение'],
    rows: [
      ['Страна', 'Россия'],
      ['Год основания', '1736'],
      ['Река', 'Миасс'],
    ],
  });
  assert.equal(table.type, 'fact_table');
  assert.equal(table.rows.length, 3);

  const gallery = validateAdaptiveBlock({
    type: 'image_gallery',
    items: [
      { id: 'a'.repeat(64), caption: 'Вид 1', sourceUrl: 'https://commons.wikimedia.org/wiki/1', licenseUrl: 'javascript:alert(1)' },
      { id: 'b'.repeat(64), caption: 'Вид 2', sourceUrl: 'https://commons.wikimedia.org/wiki/2' },
      { id: 'c'.repeat(64), caption: 'Вид 3', sourceUrl: 'https://commons.wikimedia.org/wiki/3' },
    ],
    totalCount: 11,
  });
  assert.equal(gallery.layout, 'bento');
  assert.equal(gallery.totalCount, 11);
  assert.equal(gallery.items[0].licenseUrl, null, 'javascript: URL must be rejected');

  const parsed = parseAdaptiveBlocksFromText([
    'Челябинск — город на Южном Урале.',
    '```nox-block',
    JSON.stringify({
      type: 'fact_table',
      columns: ['Характеристика', 'Значение'],
      rows: [['Регион', 'Южный Урал'], ['Река', 'Миасс']],
    }),
    '```',
  ].join('\n'));
  assert.equal(parsed.text, 'Челябинск — город на Южном Урале.');
  assert.equal(parsed.blocks.length, 1);
  assert.equal(parsed.blocks[0].type, 'fact_table');
});

test('B4: Image intelligence picks places/entities with 3-photo bento limit and rejects code/abstract topics', () => {
  const chelyabinsk = illustrationRequest('Найди информацию о Челябинске.');
  assert.ok(chelyabinsk, 'city info query should plan illustrations');
  assert.equal(chelyabinsk.topic, 'Челябинск');
  assert.equal(chelyabinsk.limit, 3);

  const kazan = illustrationRequest('Расскажи о Казани');
  assert.ok(kazan);
  assert.equal(kazan.topic, 'Казань');

  // Никаких декоративных фото на коде, математике и абстрактных терминах
  assert.equal(illustrationRequest('Что такое замыкание в JavaScript?'), null);
  assert.equal(illustrationRequest('Объясни асинхронность в Python и asyncio'), null);
  assert.equal(illustrationRequest('Что такое квантовая суперпозиция?'), null);
  assert.equal(illustrationRequest('Как исправить ошибку TypeError в React?'), null);
});

test('B4: Agent emits live activity sequence (search + images.ready + task.completed) and preserves blocks in history', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-b4-'));
  try {
    const events = [];
    const registry = new ToolRegistry();
    registry.register({
      name: 'web_search',
      risk: 'T0',
      description: 'search',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
      run: async ({ query }) => ({
        ok: true,
        summary: 'Найдено 2 результата',
        data: {
          query,
          results: [
            { title: 'Челябинск — Википедия', url: 'https://ru.wikipedia.org/wiki/Chelyabinsk', host: 'ru.wikipedia.org', snippet: 'Город на Южном Урале, основан в 1736 году.' },
            { title: 'Новости Челябинска', url: 'https://74.ru/news', host: '74.ru', snippet: 'События региона.' },
          ],
        },
      }),
    });

    const cards = [
      { id: '1'.repeat(64), caption: 'Набережная Миасса', author: 'Автор 1', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', sourceUrl: 'https://commons.wikimedia.org/wiki/File:1.jpg' },
      { id: '2'.repeat(64), caption: 'Кировка', author: 'Автор 2', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', sourceUrl: 'https://commons.wikimedia.org/wiki/File:2.jpg' },
      { id: '3'.repeat(64), caption: 'Панорама города', author: 'Автор 3', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', sourceUrl: 'https://commons.wikimedia.org/wiki/File:3.jpg' },
    ];

    const fakeIllustrator = (_text, _signal, { onReady } = {}) => {
      if (typeof onReady === 'function') onReady(cards);
      return {
        explicit: false,
        wait: () => null,
        finish: () => cards,
      };
    };

    let callNum = 0;
    const fakeBrain = {
      chat: async () => {
        callNum += 1;
        if (callNum === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'tc-1', name: 'web_search', args: { query: 'Челябинск' } }],
          };
        }
        return {
          content: [
            'Челябинск — город на Южном Урале.',
            '```nox-block',
            JSON.stringify({
              type: 'fact_table',
              columns: ['Характеристика', 'Значение'],
              rows: [['Страна', 'Россия'], ['Год основания', '1736'], ['Река', 'Миасс']],
            }),
            '```',
          ].join('\n'),
          toolCalls: [],
        };
      },
    };

    const agent = new Agent({
      brain: fakeBrain,
      tools: registry,
      emit: (ev) => events.push(ev),
      illustrator: fakeIllustrator,
      chatReplies: true,
    });

    const res = await agent.run('Найди информацию о Челябинске', {
      route: 'SEARCH',
      capabilityGroups: ['web'],
      withIllustrations: true,
      ownerText: 'Найди информацию о Челябинске',
    });
    assert.equal(res.ok, true);

    const activityKinds = events.filter((e) => e.type === 'activity').map((e) => e.event.kind);
    assert.ok(activityKinds.includes('accepted'));
    assert.ok(activityKinds.includes('route.selected'));
    assert.ok(activityKinds.includes('images.ready'));
    assert.ok(activityKinds.includes('search.started'));
    assert.ok(activityKinds.includes('search.results'));
    assert.equal(activityKinds.at(-1), 'task.completed');

    // Проверяем монотонность seq и совпадение taskId
    const actEvents = events.filter((e) => e.type === 'activity').map((e) => e.event);
    for (let i = 1; i < actEvents.length; i += 1) {
      assert.equal(actEvents[i].taskId, actEvents[0].taskId);
      assert.ok(actEvents[i].seq > actEvents[i - 1].seq);
    }

    const doneEv = events.find((e) => e.type === 'done');
    assert.ok(doneEv);
    assert.equal(doneEv.blocks.length, 2, 'should contain image_gallery bento + fact_table');
    assert.equal(doneEv.blocks[0].type, 'image_gallery');
    assert.equal(doneEv.blocks[0].layout, 'bento');
    assert.equal(doneEv.blocks[1].type, 'fact_table');

    const rows = chatHistoryRows(agent.history);
    const lastAssistant = rows.findLast((r) => r.role === 'assistant');
    assert.ok(Array.isArray(lastAssistant.blocks) && lastAssistant.blocks.length === 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('B4: Store deduplicates ActivityEvent v1, ignores stale taskId, and preserves live preview until done', () => {
  const store = storeMod.createStore({ bridge: { has: () => false }, storage: null });
  store.state.sendingLock = true;
  store.onAgentEvent({ type: 'route_selected', runId: 't1', route: 'SEARCH' });
  store.onAgentEvent({
    type: 'activity',
    runId: 't1',
    event: { version: 1, taskId: 't1', seq: 1, eventId: 't1:1', kind: 'search.started', summary: 'Ищу данные', payload: { query: 'Челябинск' } },
  });
  // Дубль того же eventId
  store.onAgentEvent({
    type: 'activity',
    runId: 't1',
    event: { version: 1, taskId: 't1', seq: 1, eventId: 't1:1', kind: 'search.started', summary: 'Дубль' },
  });
  // Чужой taskId должен игнорироваться
  store.onAgentEvent({
    type: 'activity',
    runId: 't-other',
    event: { version: 1, taskId: 't-other', seq: 99, eventId: 't-other:99', kind: 'search.started', summary: 'Чужая задача' },
  });
  store.onAgentEvent({
    type: 'activity',
    runId: 't1',
    event: {
      version: 1, taskId: 't1', seq: 2, eventId: 't1:2', kind: 'search.results',
      summary: 'Изучаю материалы',
      payload: { count: 2, items: [{ title: 'Челябинск', host: 'ru.wikipedia.org', url: 'https://ru.wikipedia.org/wiki/1', snippet: 'Южный Урал' }] },
    },
  });
  const liveCard = { id: 'a'.repeat(64), caption: 'Набережная', author: 'А', license: 'CC BY', sourceUrl: 'https://commons.wikimedia.org/1' };
  store.onAgentEvent({
    type: 'activity',
    runId: 't1',
    event: { version: 1, taskId: 't1', seq: 3, eventId: 't1:3', kind: 'images.ready', summary: 'Подбираю фото', payload: { items: [liveCard] } },
  });

  assert.equal(store.state.activeTurn.route, 'SEARCH');
  assert.equal(store.state.activeTurn.activitySteps.length, 3);
  assert.equal(store.state.activeTurn.liveFindings.length, 1);
  assert.equal(store.state.activeTurn.liveIllustrations.length, 1);

  store.onAgentEvent({ type: 'text', delta: 'Готовый ответ.' });
  store.onAgentEvent({
    type: 'done',
    runId: 't1',
    status: 'succeeded',
    blocks: [{ version: 1, type: 'callout', tone: 'info', text: 'Справка проверена.' }],
  });

  assert.equal(store.state.activeTurn, null);
  const item = store.state.feedItems.at(-1);
  assert.equal(item.route, 'SEARCH');
  assert.equal(item.activitySteps.length, 3);
  assert.equal(item.illustrations.length, 1);
  assert.equal(item.blocks.length, 1);
  assert.equal(item.blocks[0].type, 'callout');
});

test('B4: Incremental streaming Markdown reuses settled blocks instead of O(N^2) re-parsing', () => {
  const prevDoc = global.document;
  global.document = createMiniDom();
  try {
    const container = global.document.createElement('div');
    const paragraphs = Array.from({ length: 20 }, (_, i) => `Параграф ${i + 1}: **важный** текст с \`кодом\` и фактами №${i + 1}.`);

    let acc = '';
    let totalReparsed = 0;
    let totalReused = 0;
    const t0 = performance.now();
    for (let i = 0; i < paragraphs.length; i += 1) {
      const words = paragraphs[i].split(' ');
      for (const w of words) {
        acc += (acc && !acc.endsWith('\n') ? ' ' : '') + w;
        const stats = mdMod.renderStreamingMarkdown(container, acc);
        totalReparsed += stats.reparsedChunks;
        totalReused += stats.reusedChunks;
      }
      if (i < paragraphs.length - 1) acc += '\n\n';
    }
    const streamMs = performance.now() - t0;

    // Повторный полный рендер на каждый токен для сравнения
    let accFull = '';
    const t1 = performance.now();
    for (let i = 0; i < paragraphs.length; i += 1) {
      const words = paragraphs[i].split(' ');
      for (const w of words) {
        accFull += (accFull && !accFull.endsWith('\n') ? ' ' : '') + w;
        const tmp = global.document.createElement('div');
        tmp.append(mdMod.renderMarkdown(accFull));
      }
      if (i < paragraphs.length - 1) accFull += '\n\n';
    }
    const fullMs = performance.now() - t1;

    assert.ok(totalReused > totalReparsed, `expected settled chunks to be reused heavily (reused=${totalReused}, reparsed=${totalReparsed})`);
    assert.equal(container.children.length, paragraphs.length, 'should have 19 settled chunks + 1 tail chunk');
    assert.ok(container.textContent.includes('Параграф 1:') && container.textContent.includes('Параграф 20:'));
    // Проверяем, что в конце текст идентичен полному renderMarkdown
    const ref = global.document.createElement('div');
    ref.append(mdMod.renderMarkdown(acc));
    assert.equal(container.textContent, ref.textContent);
    assert.ok(streamMs <= fullMs * 1.1 || streamMs < 30, `streaming (${streamMs.toFixed(2)}ms) vs full (${fullMs.toFixed(2)}ms)`);
  } finally {
    global.document = prevDoc;
  }
});

test('B4: buildAdaptiveBlocks auto-wraps >=2 illustrations into bento/strip gallery', () => {
  const two = [
    { id: 'a'.repeat(64), caption: '1', sourceUrl: 'https://commons.wikimedia.org/1' },
    { id: 'b'.repeat(64), caption: '2', sourceUrl: 'https://commons.wikimedia.org/2' },
  ];
  const r2 = buildAdaptiveBlocks({ text: 'Описание', illustrations: two });
  assert.equal(r2.blocks.length, 1);
  assert.equal(r2.blocks[0].layout, 'strip');

  const three = [...two, { id: 'c'.repeat(64), caption: '3', sourceUrl: 'https://commons.wikimedia.org/3' }];
  const r3 = buildAdaptiveBlocks({ text: 'Описание', illustrations: three });
  assert.equal(r3.blocks.length, 1);
  assert.equal(r3.blocks[0].layout, 'bento');
});
