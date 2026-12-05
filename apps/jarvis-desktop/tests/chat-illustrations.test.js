'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Agent } = require('../src/agent/loop');
const { ToolRegistry } = require('../src/tools/registry');
const { chatHistoryRows } = require('../src/agent/sources');
const { createIllustrator, illustrationRequest } = require('../src/agent/illustrations');

test('картинку ищут только по уместной теме или прямой просьбе', () => {
  assert.equal(illustrationRequest('кто такой кир 2').asset.id, 'cyrus-cylinder');
  assert.equal(illustrationRequest('расскажи мне про космос').asset.id, 'crab-nebula');
  assert.equal(illustrationRequest('расскажи о космосе').asset.id, 'crab-nebula');
  assert.equal(illustrationRequest('что такое Крабовидная туманность').asset.id, 'crab-nebula');
  assert.equal(illustrationRequest('расскажи про исследование космоса').asset, undefined);
  assert.equal(illustrationRequest('покажи фото Эйфелевой башни').explicit, true);
  for (const phrase of ['когда Кир II взял Вавилон?', 'кто такой Кир II, без картинок', 'отправь фото маме', 'сколько будет 2+2', 'открой фото Кира', 'покажи моё фото', 'расскажи про космос без фото', 'расскажи про мой проект']) {
    assert.equal(illustrationRequest(phrase), null, phrase);
  }
});

test('быстрая карточка сохраняется и медленная автоматическая не задерживает ответ', async () => {
  const events = [];
  let calls = 0;
  let searches = 0;
  let cancelled = false;
  const { begin } = createIllustrator({ directory: 'unused', decode: (bytes) => bytes, fetchImpl(_url, { signal }) {
    searches++;
    return new Promise((_, reject) => signal.addEventListener('abort', () => { cancelled = true; reject(signal.reason); }, { once: true }));
  } });
  const tools = new ToolRegistry();
  const agent = new Agent({ brain: { async chat() {
    calls++;
    return { content: 'Краткая справка.' };
  } }, tools, journal: { append() {} }, emit: (event) => events.push(event), mode: 'full', illustrator: begin });
  await agent.run('кто такой кир 2', { ownerText: 'кто такой кир 2' });
  assert.equal(events.find((event) => event.type === 'done').illustrations[0].id, 'cyrus-cylinder');
  assert.equal(chatHistoryRows(agent.history).at(-1).illustrations[0].id, 'cyrus-cylinder');
  assert.equal(searches, 0);
  await agent.run('что такое Колизей', { ownerText: 'что такое Колизей' });
  assert.equal(events.filter((event) => event.type === 'done').at(-1).illustrations, undefined);
  assert.equal(calls, 2);
  assert.equal(searches, 1);
  assert.equal(cancelled, true);
});

test('подбор отбрасывает несвязанные и нелицензированные файлы и восстанавливает миниатюру с диска', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nox-illustrations-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const preview = 'https://upload.wikimedia.org/sample.jpg';
  const candidate = { title: 'File:Колизей.jpg', imageinfo: [{ mime: 'image/jpeg', thumbwidth: 480, thumbheight: 260,
    thumburl: preview, descriptionurl: 'https://commons.wikimedia.org/wiki/File:Colosseum.jpg', extmetadata: {
      Artist: { value: '<b>Автор</b>' }, ImageDescription: { value: 'Колизей в Риме' },
      LicenseShortName: { value: 'CC BY 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by/4.0/' },
    } }] };
  const badLicense = structuredClone(candidate);
  delete badLicense.imageinfo[0].extmetadata.LicenseUrl;
  const calls = [];
  const illustrator = createIllustrator({ directory, decode: (bytes) => bytes, fetchImpl: async (url) => {
    calls.push(url);
    return url === preview ? new Response(Uint8Array.from([255, 216, 255]), { headers: { 'content-type': 'image/jpeg' } })
      : Response.json({ query: { pages: [{ ...candidate, title: 'File:Другой объект.jpg' }, badLicense, candidate] } });
  } });
  const lookup = illustrator.begin('покажи фото Колизей');
  await lookup.wait();
  const [expected] = lookup.finish();
  assert.ok(expected);
  const events = [];
  let answer = 'Колизей — амфитеатр в Риме.';
  const agent = new Agent({ brain: { async chat() { return { content: answer }; } }, tools: new ToolRegistry(), mode: 'full', illustrator: illustrator.begin, emit: (event) => events.push(event) });
  await agent.run('что такое Колизей', { ownerText: 'что такое Колизей' });
  const cards = events.find((event) => event.type === 'done').illustrations;
  assert.equal(calls.length, 2);
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0], expected);
  assert.equal(cards[0].author, 'Автор');
  assert.equal(await createIllustrator({ directory }).thumbnail(cards[0].id), 'data:image/jpeg;base64,/9j/');
  answer = 'Колизей — название концертной площадки в Санкт-Петербурге.';
  await agent.run('что такое Колизей', { ownerText: 'что такое Колизей' });
  assert.equal(events.filter((event) => event.type === 'done').at(-1).illustrations, undefined);
});

test('при отключённом внешнем подборе сетевые запросы в Wikimedia не уходят, а встроенные карточки работают', async () => {
  let fetches = 0;
  const illustrator = createIllustrator({
    directory: 'unused',
    decode: (bytes) => bytes,
    allowRemote: () => false,
    fetchImpl: async () => { fetches += 1; throw new Error('unexpected remote fetch'); },
  });
  const local = illustrator.begin('кто такой кир 2');
  assert.equal(local.finish('Кир II')[0].id, 'cyrus-cylinder');
  const remoteExplain = illustrator.begin('что такое Колизей');
  assert.equal(remoteExplain.finish('Колизей — амфитеатр в Риме.').length, 0);
  const remoteExplicit = illustrator.begin('покажи фото Эйфелевой башни');
  assert.equal(remoteExplicit.wait(), null);
  assert.equal(remoteExplicit.finish('Башня в Париже.').length, 0);
  assert.equal(fetches, 0);
});
