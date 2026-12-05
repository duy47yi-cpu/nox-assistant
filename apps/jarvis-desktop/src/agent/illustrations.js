'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { looksSecret } = require('../memory/store');

const MAX_IMAGE_BYTES = 192 * 1024;
const COMMONS = 'commons.wikimedia.org';
const THUMB_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
const BUNDLED_ILLUSTRATIONS = [
  {
    aliases: /^(?:кир(?:а|е)?\s*(?:ii|2|велик(?:ий|ого|ом))|cyrus\s+(?:ii|the\s+great)|цилиндр(?:е)?\s+кира)$/iu,
    query: 'Cyrus Cylinder',
    card: {
      id: 'cyrus-cylinder', caption: 'Цилиндр Кира. Вавилон, VI век до н. э.', author: 'SpeakingArch',
      sourceUrl: `https://${COMMONS}/wiki/File:Cyrus_Cylinder,_Mid-6th_century_BCE,_Babylon,_Iraq,_British_Museum.jpg`,
      license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    },
  },
  {
    aliases: /^(?:космос(?:а|е)?|крабовидн(?:ая|ую|ой)\s+туманност[ьи]|outer\s+space|crab\s+nebula)$/iu,
    query: 'Crab Nebula',
    card: {
      id: 'crab-nebula', caption: 'Крабовидная туманность · снимок телескопа «Хаббл»',
      author: 'NASA, ESA and Allison Loll/Jeff Hester (Arizona State University). Acknowledgement: Davide De Martin (ESA/Hubble)',
      sourceUrl: 'https://esahubble.org/images/heic0515a/',
      license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    },
  },
];
const SUPPRESS = /без\s+(?:картинок|изображений|фото)|(?:не\s+(?:показывай|ищи|добавляй|нужно))|приватн|паспорт|насили|труп|убийств|порн|обнаж|эротик|nude|nsfw|gore|blood|violence|porn/iu;
// Абстрактные темы, программирование и чистая теория не получают декоративных фото.
const NON_VISUAL_TOPIC_RE = /(?:^|[\s,.;:!?()/-])(?:javascript|typescript|python|java|rust|golang|c\+\+|html|css|sql|json|yaml|http|rest|api|react|vue|node\.?js|git|docker|linux|windows|алгоритм\S*|замыкани\S*|рекурси\S*|полиморфизм\S*|асинхрон\S*|промис\S*|переменн\S*|функци[яией]\S*|класс[аоы]?|массив\S*|компилятор\S*|квантов\S*\s+(?:физик|суперпозиц|механик|запутанност)\S*|теорем\S*|уравнени\S*|интеграл\S*|производн\S*|программирован\S*|код|кодирован\S*|шифрован\S*|баз[ауеы]\s+данных|typeerror|syntaxerror)(?=$|[\s,.;:!?()/-])/iu;
const DISPLAY = /^(?:покажи(?:те)?|найди(?:те)?|хочу увидеть)\s+(?:мне\s+)?(?:(?:до\s+)?([1-3])\s+)?(?:фото(?:графи[юиюй])?|картинк[уи]|изображени[ея]|иллюстраци[юи])\s+(.+)$/iu;
const EXPLAIN = /^(?:кто\s+(?:такой|такая|такие)|что\s+такое|расскажи(?:те)?\s+(?:(?:мне|нам|кратко|подробнее|пожалуйста|вкратце)\s+){0,2}(?:об?|про)|объясни(?:те)?[,]?\s+что\s+такое|как\s+выгляд(?:ит|ят))\s+(.+)$/iu;
const INFO_ENTITY = /^(?:найд[иь](?:те)?|подскажи(?:те)?|дай(?:те)?|покажи(?:те)?|собери(?:те)?)\s+(?:мне\s+)?(?:актуальную\s+|подробную\s+|краткую\s+)?(?:информаци[юи]|сведени[яй]|справк[уи]|факт[ыов])\s+(?:об?|про)\s+(?:город[еа]?\s+|стран[еа]?\s+)?(.+)$/iu;
const TITLE = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .’'()-]{1,84}$/u;
const clean = (value) => typeof value === 'string' ? value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '';
const keyOf = (value) => clean(value).toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const GENERIC_WORDS = new Set(['это', 'такой', 'известный', 'известна', 'который', 'которая', 'снимок', 'фотография', 'изображение', 'русский', 'photo', 'image', 'showing', 'taken']);

// Приведение предложного падежа топонимов к именительному для точного поиска: «Челябинске» → «Челябинск».
function normalizePlaceTopic(raw) {
  const t = clean(raw);
  if (!t || /\s/.test(t) || !/^[А-ЯЁ]/.test(t)) return t;
  // Города/страны на -ске/-граде/-бурге/-ане/-иже/-име: Челябинске → Челябинск, Париже → Париж, Казахстане → Казахстан.
  if (/(?:ск|град|бург|стан|риж|рим|байкал|урал|алта[ея]|омск|томск|минск|киев|львов|краков|берлин|лондон|мадрид)е$/i.test(t)) {
    return t.slice(0, -1);
  }
  if (/^москве$/i.test(t)) return 'Москва';
  if (/^казани$/i.test(t)) return 'Казань';
  if (/^тюмени$/i.test(t)) return 'Тюмень';
  if (/^перми$/i.test(t)) return 'Пермь';
  if (/^астане$/i.test(t)) return 'Астана';
  if (/^алматы$/i.test(t)) return 'Алматы';
  if (/^россии$/i.test(t)) return 'Россия';
  if (/^японии$/i.test(t)) return 'Япония';
  if (/^франции$/i.test(t)) return 'Франция';
  if (/^италии$/i.test(t)) return 'Италия';
  return t;
}

function supportsAnswer(description, topic, answer) {
  const subject = new Set(keyOf(topic).split(' '));
  const words = new Set(keyOf(answer).split(' '));
  return keyOf(description).split(' ').some((word) => word.length >= 4 && !/^\d+$/.test(word)
    && !subject.has(word) && !GENERIC_WORDS.has(word) && words.has(word));
}

const RU_LATIN_MAP = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
const PLACE_ALIASES_EN = {
  москва: 'moscow', петербург: 'petersburg', россия: 'russia', япония: 'japan',
  франция: 'france', италия: 'italy', париж: 'paris', рим: 'rome', казахстан: 'kazakhstan',
};
function latinKeysOf(ruKey) {
  const out = new Set();
  const base = String(ruKey || '').toLowerCase();
  if (!/[а-яё]/.test(base)) return [];
  if (PLACE_ALIASES_EN[base]) out.add(PLACE_ALIASES_EN[base]);
  const tr = Array.from(base).map((ch) => (ch in RU_LATIN_MAP ? RU_LATIN_MAP[ch] : ch)).join('');
  if (tr.length >= 3) out.add(tr);
  return [...out];
}

function illustrationRequest(text) {
  const phrase = String(text || '').trim().replace(/[.?!]+$/, '');
  if (phrase.length > 145 || SUPPRESS.test(phrase) || looksSecret(phrase)) return null;
  const explicit = DISPLAY.exec(phrase);
  const infoEntity = !explicit ? INFO_ENTITY.exec(phrase) : null;
  const explain = !explicit && !infoEntity ? EXPLAIN.exec(phrase) : null;
  const rawTopic = explicit?.[2] || infoEntity?.[1] || explain?.[1];
  const topic = rawTopic ? (!explicit ? normalizePlaceTopic(rawTopic) : rawTopic) : '';
  if (!topic || !TITLE.test(topic) || /(?:^|\s)(?:мо[еёийях]|наш[еиа]|меня|моего|моей|пользователя|аккаунта|коллеги|мамы|папы)(?=\s|$)/iu.test(topic)) return null;
  if (!explicit && NON_VISUAL_TOPIC_RE.test(topic)) return null;
  const bundled = BUNDLED_ILLUSTRATIONS.find(({ aliases }) => aliases.test(topic));
  const isPlace = Boolean(rawTopic && topic && topic !== clean(rawTopic));
  const wantGallery = Boolean(infoEntity || (explain && isPlace && !bundled));
  const limit = explicit ? Number(explicit[1] || 1) : (wantGallery ? 3 : 1);
  return { topic, explicit: Boolean(explicit), gallery: wantGallery, limit, ...(bundled ? { asset: bundled.card, assetQuery: bundled.query } : {}) };
}

function checkedUrl(value, hosts) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && hosts.has(url.hostname) && !url.username && !url.password && !url.port ? url.href : null;
  } catch { return null; }
}

function licenseUrl(value) {
  const url = checkedUrl(String(value || '').replace(/^http:/i, 'https:'), new Set(['creativecommons.org']));
  return url && /^https:\/\/creativecommons\.org\/(?:licenses\/by(?:-sa)?\/[1-4]\.\d|publicdomain\/(?:zero|mark)\/1\.0)(?:\/(?:deed\.[a-z]{2,5})?)?\/?$/.test(url) ? url : null;
}

async function boundedBody(response, maxBytes) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function matchImage(page, topic) {
  const image = page?.imageinfo?.[0];
  if (!image) return null;
  const name = clean(page.title).replace(/^File:/i, '').replace(/\.[a-z]+$/i, '');
  const meta = image.extmetadata || {};
  const description = clean(meta.ImageDescription?.value);
  const author = clean(meta.Artist?.value).slice(0, 180);
  const license = clean(meta.LicenseShortName?.value).slice(0, 80);
  const sourceUrl = checkedUrl(image.descriptionurl, new Set([COMMONS]));
  const preview = checkedUrl(image.thumburl, THUMB_HOSTS);
  const terms = licenseUrl(meta.LicenseUrl?.value);
  const key = keyOf(topic);
  const nameKey = keyOf(name);
  const descKey = ` ${keyOf(description)} `;
  const altKeys = [key, ...latinKeysOf(key)];
  const descMentions = altKeys.some((k) => k && descKey.includes(` ${k} `));
  if (!sourceUrl || !preview || !terms || !author || !license || !key || !['image/jpeg', 'image/png', 'image/webp'].includes(image.mime)
      || !Number.isFinite(image.thumbwidth) || !Number.isFinite(image.thumbheight) || image.thumbwidth < 220 || image.thumbheight < 140
      || SUPPRESS.test(`${name} ${description}`) || /\b(?:logo|icon|banner|flag|meme|ai.generated)\b|логотип|баннер|скриншот/iu.test(`${name} ${description}`)
      || !(nameKey === key || (nameKey.startsWith(`${key} `) && descMentions))) return null;
  return { caption: topic, author, license, licenseUrl: terms, sourceUrl, preview, description: description.slice(0, 800) };
}

function createIllustrator({ directory, decode, fetchImpl = globalThis.fetch, allowRemote = () => true } = {}) {
  const cache = new Map();
  const headers = { 'User-Agent': 'NoxAssistant/1.0 (Wikimedia Commons sourced previews)' };

  async function find(topic, limit, signal) {
    const key = `${keyOf(topic)}:${limit}`;
    if (cache.has(key)) return cache.get(key);
    if (!directory || !decode) return [];
    const query = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', generator: 'search',
      gsrsearch: `intitle:"${topic}"`, gsrnamespace: '6', gsrlimit: '6', prop: 'imageinfo',
      iiprop: 'url|mime|extmetadata', iiurlwidth: '480', iiextmetadatafilter: 'ImageDescription|Artist|LicenseUrl|LicenseShortName' });
    const response = await fetchImpl(`https://${COMMONS}/w/api.php?${query}`, { signal, headers, redirect: 'error' });
    const body = await boundedBody(response, 128 * 1024);
    if (!body) return [];
    const pages = JSON.parse(body).query?.pages;
    if (!Array.isArray(pages)) return [];
    const gallery = [];
    for (const page of pages.sort((a, b) => (a.index || 0) - (b.index || 0))) {
      const candidate = matchImage(page, topic);
      if (!candidate || signal.aborted) continue;
      try {
        const { preview, ...card } = candidate;
        const thumbnail = await fetchImpl(preview, { signal, headers, redirect: 'error' });
        if (!/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(thumbnail.headers.get('content-type') || '')) continue;
        const bytes = await boundedBody(thumbnail, MAX_IMAGE_BYTES);
        const jpeg = bytes && decode(bytes);
        if (!jpeg?.length || jpeg.length > MAX_IMAGE_BYTES || signal.aborted) continue;
        const id = createHash('sha256').update(jpeg).digest('hex');
        if (gallery.some((entry) => entry.id === id)) continue;
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(path.join(directory, `${id}.jpg`), jpeg, { flag: 'wx' }).catch((err) => { if (err.code !== 'EEXIST') throw err; });
        if (signal.aborted) break;
        gallery.push({ ...card, id });
        if (gallery.length >= limit) break;
      } catch { if (signal.aborted) break; }
    }
    if (gallery.length) {
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(key, gallery);
    }
    return gallery;
  }

  function begin(text, parent, { onReady } = {}) {
    const request = illustrationRequest(text);
    if (!request || parent?.aborted) return null;
    let cards = request.asset ? [request.asset] : [];
    const abort = new AbortController();
    let pending = null;
    const remoteAllowed = typeof allowRemote === 'function' ? allowRemote() === true : allowRemote !== false;
    if (remoteAllowed && (!request.asset || (request.explicit && request.limit > 1))) {
      const timeoutMs = request.explicit ? 3500 : (request.gallery ? 4500 : 2200);
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeoutMs), ...(parent ? [parent] : [])]);
      pending = find(request.assetQuery || request.topic, request.limit, signal).then((found) => {
        if (!signal.aborted && found.length) {
          cards = [...cards, ...found.filter((card) => !cards.some((known) => known.sourceUrl === card.sourceUrl))].slice(0, request.limit);
          if (typeof onReady === 'function' && cards.length) {
            try { onReady(cards.map(({ description, ...card }) => card)); } catch {}
          }
        }
      }).catch(() => {});
    }
    return {
      explicit: request.explicit,
      gallery: request.gallery,
      topic: request.topic,
      wait: () => request.explicit ? pending : null,
      finish(answer) {
        abort.abort();
        if (parent?.aborted) return [];
        return cards.filter((card) => request.explicit || request.gallery || card === request.asset || supportsAnswer(card.description, request.topic, answer))
          .map(({ description, ...card }) => card);
      },
    };
  }

  async function thumbnail(id) {
    if (!directory || !/^[a-f0-9]{64}$/.test(id)) return null;
    try {
      const bytes = await fs.readFile(path.join(directory, `${id}.jpg`));
      if (bytes.length > MAX_IMAGE_BYTES || createHash('sha256').update(bytes).digest('hex') !== id) return null;
      return `data:image/jpeg;base64,${bytes.toString('base64')}`;
    } catch { return null; }
  }

  return { begin, thumbnail };
}

module.exports = { createIllustrator, illustrationRequest };
