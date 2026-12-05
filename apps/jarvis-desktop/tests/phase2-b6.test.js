'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { planRoundBatches, createIdempotencyGuard } = require('../src/agent/orchestrator');
const { messengerTools, extractContactsFromMemory, isVagueRecipient } = require('../src/tools/messenger');
const { Agent } = require('../src/agent/loop');
const { ToolRegistry } = require('../src/tools/registry');
const modes = require('../src/policy/modes');
const { WorkspaceIndex } = require('../src/rag/index');
const { documentTools } = require('../src/tools/documents');
const { pptxBuffer, verifyPptxQuality, renderPptxPreviewHtml } = require('../src/tools/pptx');
const { writeZip } = require('../src/tools/zip');

// Минимальный валидный 1x1 PNG для проверки встраивания медиа в .pptx.
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
);

test('B6: planRoundBatches runs independent T0 reads in parallel within mixed rounds and preserves order', async () => {
  const calls = [
    { id: 'c1', name: 'web_search', args: { query: 'новости' } },
    { id: 'c2', name: 'messenger_contacts', args: { query: 'Алексей' } },
    { id: 'c3', name: 'app_open', args: { name: 'browser' } },
    { id: 'c4', name: 'web_search', args: { query: 'погода' } },
  ];
  const batches = planRoundBatches(calls, (c) => c.name !== 'app_open');
  assert.equal(batches.length, 3);
  assert.equal(batches[0].kind, 'parallel');
  assert.deepEqual(batches[0].items.map((x) => x.index), [0, 1]);
  assert.equal(batches[1].kind, 'serial');
  assert.equal(batches[1].items[0].index, 2);
  assert.equal(batches[2].kind, 'parallel');
  assert.equal(batches[2].items[0].index, 3);

  // Живая проверка в Agent: два T0 по 60мс идут параллельно (<110мс), затем T1 последовательно.
  const order = [];
  const registry = new ToolRegistry();
  registry.register({
    name: 'slow_read_a', risk: 'T0', description: 'a', parameters: { type: 'object', properties: {} },
    run: async () => { order.push('start_a'); await new Promise((r) => setTimeout(r, 60)); order.push('end_a'); return { ok: true, summary: 'a' }; },
  });
  registry.register({
    name: 'slow_read_b', risk: 'T0', description: 'b', parameters: { type: 'object', properties: {} },
    run: async () => { order.push('start_b'); await new Promise((r) => setTimeout(r, 60)); order.push('end_b'); return { ok: true, summary: 'b' }; },
  });
  registry.register({
    name: 'app_open', risk: 'T1', description: 'open', parameters: { type: 'object', properties: { name: { type: 'string' } } },
    run: async () => { order.push('app_open'); return { ok: true, summary: 'opened' }; },
  });

  let round = 0;
  const agent = new Agent({
    brain: {
      chat: async () => {
        round += 1;
        if (round === 1) {
          return {
            content: '',
            toolCalls: [
              { id: 'id-1', name: 'slow_read_a', args: {} },
              { id: 'id-2', name: 'slow_read_b', args: {} },
              { id: 'id-3', name: 'app_open', args: { name: 'browser' } },
            ],
          };
        }
        return { content: 'Всё выполнено.', toolCalls: [] };
      },
    },
    tools: registry,
    mode: 'full',
  });

  const t0 = performance.now();
  const res = await agent.run('Смешанная задача');
  const elapsed = performance.now() - t0;
  assert.equal(res.ok, true);
  // Оба start_* должны сработать до первого end_* (доказательство параллельности).
  assert.ok(order.indexOf('start_b') < order.indexOf('end_a'), `expected parallel start, got ${order.join(',')}`);
  assert.ok(order.indexOf('app_open') > order.indexOf('end_a') && order.indexOf('app_open') > order.indexOf('end_b'));
  assert.ok(elapsed < 400);

  const toolMsgs = agent.history.filter((m) => m.role === 'tool');
  assert.deepEqual(toolMsgs.map((m) => m.tool_call_id), ['id-1', 'id-2', 'id-3']);
});

test('B6: Telegram Desktop messaging enforces ambiguity checks, mandatory confirmation in all modes, and idempotency', async () => {
  assert.equal(isVagueRecipient('моему другу'), true);
  assert.equal(isVagueRecipient('друг'), true);
  assert.equal(isVagueRecipient('@alex_dev'), false);
  assert.equal(isVagueRecipient('Алексей Смирнов'), false);

  // Политика: telegram_send_desktop ВСЕГДА спрашивает подтверждение, даже в режиме full!
  for (const mode of ['ask', 'auto', 'full']) {
    const verdict = modes.decide({
      mode,
      name: 'telegram_send_desktop',
      risk: 'T3',
      args: { recipient: 'Алексей', handle: '@alex_dev', text: 'Выходим через час' },
      ownerText: 'Напиши Алексею, что мы выходим через час',
    });
    assert.equal(verdict, 'ask', `telegram_send_desktop must require confirmation in mode=${mode}`);
  }
  assert.equal(modes.isOneShot('telegram_send_desktop'), true);
  const desc = modes.describe({
    name: 'telegram_send_desktop',
    args: { recipient: 'Алексей', handle: '@alex_dev', text: 'Мы выходим через час' },
  });
  assert.match(desc, /@alex_dev/);
  assert.match(desc, /Мы выходим через час/);

  // Неоднозначный контакт («моему другу» при 2 друзьях в памяти)
  const memMany = {
    list: () => [
      { text: 'Мой друг Алексей в Telegram @alex_dev' },
      { text: 'Мой друг Дмитрий в Telegram @dima_k' },
    ],
  };
  let sendCalls = 0;
  const [contactsMany, sendMany] = messengerTools({
    memory: memMany,
    probeTelegram: async () => ({ installed: true, running: true, exe: 'C:\\Telegram.exe' }),
    sendTelegram: async ({ recipient, handle, text }) => {
      sendCalls += 1;
      return { ok: true, summary: 'sent', data: { sent: true, recipient: handle || recipient, text } };
    },
  });
  const amb = await contactsMany.run({ query: 'моему другу' });
  assert.equal(amb.ok, true);
  assert.equal(amb.data.ambiguous, true);
  assert.equal(amb.data.candidates.length, 2);

  // Попытка отправить расплывчатому адресату напрямую блокируется самим инструментом
  const badSend = await sendMany.run({ recipient: 'моему другу', text: 'Мы выходим через час' });
  assert.equal(badSend.ok, false);
  assert.equal(sendCalls, 0);

  // Однозначный контакт + подтверждение + защита от дубля в Agent
  const memOne = { list: () => [{ text: 'Мой друг Алексей — Telegram @alex_dev' }] };
  let approvedPrompts = [];
  const [contactsOne, sendOne] = messengerTools({
    memory: memOne,
    probeTelegram: async () => ({ installed: true, running: true, exe: 'C:\\Telegram.exe' }),
    sendTelegram: async ({ recipient, handle, text }) => {
      sendCalls += 1;
      return { ok: true, summary: `Отправлено ${handle || recipient}`, data: { sent: true, chatVerified: true, recipient: handle || recipient, text } };
    },
  });

  const registry = new ToolRegistry();
  registry.register(contactsOne);
  registry.register(sendOne);
  registry.register({
    name: 'web_search', risk: 'T0', description: 'news', parameters: { type: 'object', properties: { query: { type: 'string' } } },
    run: async () => ({ ok: true, summary: 'Найдены новости', data: { results: [{ title: 'Главная новость', url: 'https://example.org/news' }] } }),
  });
  registry.register({
    name: 'app_open', risk: 'T1', description: 'open', parameters: { type: 'object', properties: { name: { type: 'string' } } },
    run: async () => ({ ok: true, summary: 'Браузер открыт' }),
  });

  let step = 0;
  const agent = new Agent({
    brain: {
      chat: async () => {
        step += 1;
        if (step === 1) {
          return {
            content: '',
            toolCalls: [
              { id: 's1', name: 'web_search', args: { query: 'сегодняшние новости' } },
              { id: 's2', name: 'messenger_contacts', args: { query: 'моему другу' } },
              { id: 's3', name: 'app_open', args: { name: 'browser' } },
            ],
          };
        }
        if (step === 2) {
          return {
            content: '',
            toolCalls: [
              { id: 's4', name: 'telegram_send_desktop', args: { recipient: 'Алексей', handle: '@alex_dev', text: 'Мы выходим через час' } },
            ],
          };
        }
        if (step === 3) {
          // Имитируем ошибочную повторную отправку тем же агентом в том же ходе
          return {
            content: '',
            toolCalls: [
              { id: 's5', name: 'telegram_send_desktop', args: { recipient: 'Алексей', handle: '@alex_dev', text: 'Мы выходим через час' } },
            ],
          };
        }
        return { content: 'Браузер открыт, новости собраны, сообщение отправлено Алексею.', toolCalls: [] };
      },
    },
    tools: registry,
    mode: 'full',
    approvals: {
      request: async (req) => {
        approvedPrompts.push(req);
        return 'once';
      },
    },
  });

  const out = await agent.run('Открой браузер, покажи сегодняшние новости и напиши моему другу, что мы выходим через час', {
    ownerText: 'Открой браузер, покажи сегодняшние новости и напиши моему другу, что мы выходим через час',
  });
  assert.equal(out.ok, true);
  assert.equal(approvedPrompts.length >= 1, true, 'telegram_send_desktop must ask owner approval even in full mode');
  assert.equal(sendCalls, 1, 'idempotency guard must prevent duplicate outbound send');

  // Прямая проверка createIdempotencyGuard
  const guard = createIdempotencyGuard();
  const a1 = guard.acquire('r1', 'telegram_send_desktop', { recipient: '@a', text: 'hi' });
  assert.equal(a1.allowed, true);
  const a2 = guard.acquire('r1', 'telegram_send_desktop', { recipient: '@a', text: 'hi' });
  assert.equal(a2.allowed, false, 'inflight duplicate must be blocked');
  guard.commit(a1.key, { ok: true });
  const a3 = guard.acquire('r1', 'telegram_send_desktop', { recipient: '@a', text: 'hi' });
  assert.equal(a3.allowed, false, 'completed duplicate must be blocked');
});

test('B6: Rich Wi-Fi PPTX uses themes, native tables, stats, bars, embedded PNG, and passes strict layout verification', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-b6-pptx-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = path.join(dir, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, 'wifi-diagram.png'), TINY_PNG);

  const index = new WorkspaceIndex(ws);
  const [, write] = documentTools(index);

  const spec = {
    path: 'wifi-networks.pptx',
    format: 'pptx',
    theme: 'navy',
    title: 'Современные Wi-Fi сети',
    subtitle: 'Поколения стандартов, частоты, скорость и защита домашней сети',
    slides: [
      {
        title: 'План презентации',
        layout: 'agenda',
        bullets: [
          'Как устроен Wi-Fi и какие диапазоны используются',
          'Сравнение поколений Wi-Fi 5, 6, 6E и Wi-Fi 7',
          'Пиковые скорости и задержка на практике',
          'Безопасность WPA3 и советы по выбору роутера',
        ],
      },
      {
        title: 'Ключевые показатели Wi-Fi 7',
        layout: 'stats',
        stats: [
          { value: '46 Гбит/с', label: 'Пиковая скорость', note: 'Теоретический предел 802.11be' },
          { value: '320 МГц', label: 'Ширина канала', note: 'В диапазоне 6 ГГц без перегрузки' },
          { value: 'MLO', label: 'Мультиканальность', note: 'Одновременная работа 5 и 6 ГГц' },
        ],
      },
      {
        title: 'Сравнение поколений стандарта',
        layout: 'table',
        columns: ['Стандарт', 'IEEE', 'Диапазоны', 'Пик скорости'],
        rows: [
          ['Wi-Fi 5', '802.11ac', '5 ГГц', 'до 3,5 Гбит/с'],
          ['Wi-Fi 6', '802.11ax', '2,4 и 5 ГГц', 'до 9,6 Гбит/с'],
          ['Wi-Fi 6E', '802.11ax', '2,4 / 5 / 6 ГГц', 'до 9,6 Гбит/с'],
          ['Wi-Fi 7', '802.11be', '2,4 / 5 / 6 ГГц', 'до 46 Гбит/с'],
        ],
      },
      {
        title: 'Рост теоретической пропускной способности',
        layout: 'bars',
        bars: [
          { label: 'Wi-Fi 4 (802.11n)', value: 0.6, unit: 'Гбит/с' },
          { label: 'Wi-Fi 5 (802.11ac)', value: 3.5, unit: 'Гбит/с' },
          { label: 'Wi-Fi 6 / 6E (ax)', value: 9.6, unit: 'Гбит/с' },
          { label: 'Wi-Fi 7 (802.11be)', value: 46, unit: 'Гбит/с' },
        ],
      },
      {
        title: 'Диапазоны частот: что выбрать',
        layout: 'two_column',
        leftTitle: '2,4 ГГц и 5 ГГц',
        leftBullets: [
          '2,4 ГГц лучше проходит через стены, подходит для умного дома',
          '5 ГГц даёт высокую скорость и меньше помех в квартире',
        ],
        rightTitle: '6 ГГц (Wi-Fi 6E / 7)',
        rightBullets: [
          'Широкие чистые каналы 160–320 МГц с минимальной задержкой',
          'Короче радиус действия — оптимально в пределах 1–2 комнат',
        ],
      },
      {
        title: 'Архитектура и безопасность сети',
        layout: 'image_split',
        imagePath: 'wifi-diagram.png',
        imageCaption: 'Схема беспроводной сети',
        bullets: [
          'Включайте шифрование WPA3-Personal и сложный пароль',
          'Выносите устройства умного дома в отдельную гостевую сеть',
          'Регулярно обновляйте прошивку роутера',
        ],
      },
    ],
  };

  const res = await write.run(spec);
  assert.equal(res.ok, true, res.summary);
  assert.equal(res.data.slides, 7);

  // Защита от случайной перезаписи без overwrite: true
  const overwriteRefused = await write.run(spec);
  assert.equal(overwriteRefused.ok, false);
  assert.match(overwriteRefused.summary, /overwrite/);

  const verified = await write.verify(spec, res);
  assert.equal(verified.status, 'confirmed', verified.evidence);
  assert.match(verified.evidence, /перекрытий нет/);
  assert.match(verified.evidence, /изображений: 1/);

  const buf = fs.readFileSync(path.join(ws, 'wifi-networks.pptx'));
  const quality = verifyPptxQuality(buf, 7);
  assert.equal(quality.ok, true, quality.evidence);
  assert.equal(quality.mediaCount, 1);
  assert.ok(quality.checkedShapes >= 12);

  // HTML-превью генерируется чисто и содержит все 7 слайдов
  const html = renderPptxPreviewHtml({ ...spec, slides: spec.slides.map((s) => (s.imagePath ? { ...s, imageBuffer: TINY_PNG } : s)) });
  assert.equal((html.match(/<section class="slide/g) || []).length, 7);
});

test('B6: verifyPptxQuality catches overlapping boxes and unsafe VBA macros', () => {
  // 1. Синтетический слайд с перекрывающимися текстовыми блоками
  const overlappingSlide = '<?xml version="1.0" encoding="UTF-8"?><p:sld><p:cSld><p:spTree>'
    + '<p:sp><p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="3000000" cy="2000000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>A</a:t></a:r></a:p></p:txBody></p:sp>'
    + '<p:sp><p:spPr><a:xfrm><a:off x="500000" y="500000"/><a:ext cx="3000000" cy="2000000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>B</a:t></a:r></a:p></p:txBody></p:sp>'
    + '</p:spTree></p:cSld></p:sld>';
  const badOverlapZip = writeZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'ppt/presentation.xml', data: '<p:presentation/>' },
    { name: 'ppt/slides/slide1.xml', data: overlappingSlide },
  ]);
  const overlapCheck = verifyPptxQuality(badOverlapZip, 1);
  assert.equal(overlapCheck.ok, false);
  assert.ok(overlapCheck.issues.some((i) => /перекрытие/i.test(i)));

  // 2. Архив с макросом vbaProject.bin должен отвергаться
  const macroZip = writeZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'ppt/presentation.xml', data: '<p:presentation/>' },
    { name: 'ppt/vbaProject.bin', data: 'macro' },
    { name: 'ppt/slides/slide1.xml', data: '<p:sld/>' },
  ]);
  const macroCheck = verifyPptxQuality(macroZip, 1);
  assert.equal(macroCheck.ok, false);
  assert.ok(macroCheck.issues.some((i) => /небезопасная часть/i.test(i)));
});
