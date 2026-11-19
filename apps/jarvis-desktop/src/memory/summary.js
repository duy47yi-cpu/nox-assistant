'use strict';

// Персональная «Сводка памяти» Nox:
// - строит живой связный рассказ о владельце строго по реальным сохранённым записям (без заготовленных шаблонов и домыслов);
// - предлагает индивидуальные вопросы «Узнать больше» на основе именно этих записей;
// - разбирает простые фразы из строки «Спросить или обновить» (запомнить / забыть / спросить).

const crypto = require('crypto');

function cleanText(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function normalizeCmp(s) {
  return cleanText(s).toLowerCase().replace(/ё/g, 'е');
}

function hashMemoryItems(items = []) {
  const h = crypto.createHash('sha256');
  for (const it of Array.isArray(items) ? items : []) {
    h.update(`${it?.id || ''}|${it?.text || ''}|${it?.kind || ''}|${it?.about || ''}|${it?.updatedAt || it?.createdAt || ''}\n`);
  }
  return h.digest('hex').slice(0, 24);
}

function sentenceCase(s) {
  const t = cleanText(s);
  if (!t) return '';
  const chars = Array.from(t);
  return chars[0].toUpperCase() + chars.slice(1).join('');
}

function ensurePeriod(s) {
  const t = cleanText(s);
  if (!t) return '';
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

// Переводит короткую «сырую» заметку от первого лица в естественное обращение на «ты» для локальной сводки.
function toSecondPersonFragment(raw) {
  let t = cleanText(raw);
  if (!t) return '';
  t = t.replace(/^меня\s+зовут\s+/i, 'Тебя зовут ');
  t = t.replace(/^зовут\s+/i, 'Тебя зовут ');
  t = t.replace(/^зови\s+меня\s+/i, 'К тебе лучше обращаться «')
    .replace(/^К тебе лучше обращаться «([^»]+)$/, 'К тебе лучше обращаться «$1»');
  t = t.replace(/^я\s+люблю\s+/i, 'Ты любишь ');
  t = t.replace(/^люблю\s+/i, 'Ты любишь ');
  t = t.replace(/^я\s+живу\s+/i, 'Ты живёшь ');
  t = t.replace(/^живу\s+/i, 'Ты живёшь ');
  t = t.replace(/^я\s+работаю\s+/i, 'Ты работаешь ');
  t = t.replace(/^работаю\s+/i, 'Ты работаешь ');
  t = t.replace(/^я\s+учусь\s+/i, 'Ты учишься ');
  t = t.replace(/^учусь\s+/i, 'Ты учишься ');
  t = t.replace(/^я\s+занимаюсь\s+/i, 'Ты занимаешься ');
  t = t.replace(/^мне\s+нравится\s+/i, 'Тебе нравится ');
  t = t.replace(/^мне\s+нравятся\s+/i, 'Тебе нравятся ');
  t = t.replace(/^мне\s+важно\s+/i, 'Тебе важно ');
  t = t.replace(/^у\s+меня\s+есть\s+/i, 'У тебя есть ');
  t = t.replace(/^у\s+меня\s+/i, 'У тебя ');
  t = t.replace(/^мой\s+/i, 'Твой ');
  t = t.replace(/^моя\s+/i, 'Твоя ');
  t = t.replace(/^мо[её]\s+/i, 'Твоё ');
  t = t.replace(/^мои\s+/i, 'Твои ');
  t = t.replace(/\bменя\s+зовут\b/gi, 'тебя зовут');
  t = t.replace(/\bмне\s+нравится\b/gi, 'тебе нравится');
  t = t.replace(/\bя\s+люблю\b/gi, 'ты любишь');
  return ensurePeriod(sentenceCase(t));
}

// Убирает очевидные повторы вроде «Я люблю кошек и меня зовут Абу» + «люблю кошек» + «зовут Абу».
function dedupeMemoryTexts(items) {
  const unique = [];
  const normList = items
    .map((it) => ({ item: it, text: cleanText(it?.text), norm: normalizeCmp(it?.text) }))
    .filter((x) => x.text);

  for (let i = 0; i < normList.length; i += 1) {
    const cur = normList[i];
    const isExactDup = unique.some((u) => u.norm === cur.norm);
    if (isExactDup) continue;
    const subsumed = normList.some((other, j) => (
      j !== i
      && other.norm.length > cur.norm.length + 3
      && other.norm.includes(cur.norm)
    ));
    if (subsumed) continue;
    unique.push(cur);
  }
  return unique;
}

// Индивидуальная локальная сборка сводки (когда ИИ недоступен или нет сети).
// Никогда не создаёт «пустые» шаблонные разделы — группирует ровно то, что реально есть в памяти.
function buildLocalMemorySummary(rawItems = []) {
  const items = Array.isArray(rawItems) ? rawItems.filter((it) => it && cleanText(it.text)) : [];
  const now = new Date().toISOString();
  if (!items.length) {
    return {
      empty: true,
      count: 0,
      updatedAt: now,
      source: 'local',
      sections: [],
      suggestions: [],
    };
  }

  const deduped = dedupeMemoryTexts(items);
  const bySubject = new Map();
  const profileLines = [];
  const agreementLines = [];
  const otherLines = [];

  for (const entry of deduped) {
    const it = entry.item;
    const about = cleanText(it.about);
    const kind = normalizeCmp(it.kind || 'note');
    const line = toSecondPersonFragment(entry.text);
    if (!line) continue;
    if (kind === 'profile') {
      profileLines.push(line);
    } else if (kind === 'agreement') {
      agreementLines.push(line);
    } else if (about) {
      const key = normalizeCmp(about);
      if (!bySubject.has(key)) bySubject.set(key, { title: sentenceCase(about), lines: [] });
      bySubject.get(key).lines.push(line);
    } else {
      otherLines.push(line);
    }
  }

  const sections = [];
  if (profileLines.length) {
    sections.push({ title: 'О тебе', body: profileLines.join(' ') });
  }
  for (const grp of bySubject.values()) {
    sections.push({ title: grp.title, body: grp.lines.join(' ') });
  }
  if (agreementLines.length) {
    sections.push({ title: 'Договорённости и планы', body: agreementLines.join(' ') });
  }
  if (otherLines.length) {
    sections.push({
      title: sections.length ? 'Заметки и предпочтения' : 'Что я о тебе помню',
      body: otherLines.join(' '),
    });
  }

  // Индивидуальные подсказки «Узнать больше» строятся строго из реальных тем и фактов этой памяти.
  const suggestions = [];
  const topicTitles = [...bySubject.values()].map((g) => g.title);
  if (topicTitles.length) {
    suggestions.push(`Собери всё, что у меня накопилось по теме «${topicTitles[0]}», и предложи следующий шаг.`);
  }
  if (deduped.length >= 2) {
    const sample = deduped[0].text.slice(0, 60).replace(/[.!?]+$/, '');
    suggestions.push(`Учитывая то, что ты знаешь обо мне («${sample}»), как лучше подстроить твои ответы и помощь?`);
  }
  if (agreementLines.length) {
    suggestions.push('Напомни мои текущие договорённости и подскажи, что из этого стоит проверить в первую очередь.');
  } else {
    suggestions.push('Предложи, что полезного обо мне, моих привычках или проектах стоит запомнить ещё.');
  }

  return {
    empty: false,
    count: items.length,
    updatedAt: now,
    source: 'local',
    sections: sections.slice(0, 8),
    suggestions: [...new Set(suggestions)].slice(0, 3),
  };
}

function buildAiMemoryPrompt(items = []) {
  const lines = (Array.isArray(items) ? items : [])
    .slice(0, 120)
    .map((it, idx) => {
      const parts = [`${idx + 1}. ${cleanText(it.text)}`];
      if (it.kind && it.kind !== 'note') parts.push(`[тип: ${it.kind}]`);
      if (it.about) parts.push(`[тема: ${cleanText(it.about)}]`);
      if (it.until) parts.push(`[до: ${cleanText(it.until)}]`);
      return parts.join(' ');
    })
    .join('\n');

  return [
    {
      role: 'system',
      content: [
        'Ты составляешь персональную «Сводку памяти» помощника Nox для владельца — по стилю как живая, тёплая и точная сводка на «ты».',
        'Строгие правила:',
        '1. Опирайся ТОЛЬКО на перечисленные факты из памяти. Ничего не выдумывай, не додумывай профессию, город, проекты или увлечения, которых нет в списке.',
        '2. НЕ используй жёсткий шаблон разделов! Придумай 1–5 естественных коротких заголовков именно под те факты, которые реально есть у этого человека (если фактов 1–3, достаточно одного-двух разделов).',
        '3. Объединяй дубли и обрывки в плавные, грамотные русские абзацы. Пиши на «ты», спокойно и естественно.',
        '4. Придумай 2–3 индивидуальных вопроса для блока «Узнать больше» — конкретных, живых, полезных именно для этого владельца по его реальным фактам и интересам.',
        '5. Верни ТОЛЬКО валидный JSON без markdown-обёртки вида:',
        '{"sections":[{"title":"Заголовок","body":"Абзац..."}],"suggestions":["Конкретный вопрос 1","Конкретный вопрос 2"]}',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `Вот текущие записи памяти владельца (${items.length} шт.):\n\n${lines}`,
    },
  ];
}

function parseAiMemoryJson(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return null;
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : s).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object') return null;
    const sections = (Array.isArray(parsed.sections) ? parsed.sections : [])
      .map((sec) => ({
        title: cleanText(sec?.title).slice(0, 80),
        body: cleanText(sec?.body).slice(0, 1200),
      }))
      .filter((sec) => sec.title && sec.body)
      .slice(0, 8);
    if (!sections.length) return null;
    const suggestions = (Array.isArray(parsed.suggestions) ? parsed.suggestions : [])
      .map((q) => cleanText(q).slice(0, 180))
      .filter(Boolean)
      .slice(0, 3);
    return { sections, suggestions };
  } catch {
    return null;
  }
}

// Разбирает быструю команду пользователя из нижней строки «Спросить или обновить».
function parseMemoryAskIntent(raw) {
  const text = cleanText(raw);
  if (!text) return { type: 'empty', text: '' };

  const forgetMatch = text.match(/^(?:забудь|удали(?:\s+из\s+памяти)?|убери(?:\s+из\s+памяти)?|не\s+помни|сотри)(?:\s+(?:что|про|о|об))?\s*[:,—–-]?\s*(.+)$/i);
  if (forgetMatch && cleanText(forgetMatch[1])) {
    return { type: 'forget', query: cleanText(forgetMatch[1]), text };
  }

  const rememberMatch = text.match(/^(?:запомни|добавь(?:\s+в\s+память)?|сохрани(?:\s+в\s+память)?|запиши(?:\s+в\s+память)?|обнови(?:\s+в\s+памяти)?)(?:\s*,?\s*что)?\s*[:,—–-]?\s*(.+)$/i);
  if (rememberMatch && cleanText(rememberMatch[1])) {
    const fact = cleanText(rememberMatch[1]);
    const isProfile = /^(?:меня\s+зовут|зови\s+меня|я\s+живу|я\s+работаю|я\s+люблю|мне\s+нравится|обращайся)/i.test(fact);
    return { type: 'remember', fact, kind: isProfile ? 'profile' : 'note', text };
  }

  // Прямое утверждение о себе без вопросительного знака: «Меня зовут…», «Я люблю…», «Живу в…»
  if (!text.includes('?') && /^(?:меня\s+зовут|зови\s+меня|я\s+живу|я\s+работаю|я\s+учусь|я\s+люблю|мне\s+нравится|у\s+меня\s+есть|предпочитаю)(?![\p{L}])/iu.test(text)) {
    return { type: 'remember', fact: text, kind: 'profile', text };
  }

  return { type: 'ask', text };
}

module.exports = {
  hashMemoryItems,
  buildLocalMemorySummary,
  buildAiMemoryPrompt,
  parseAiMemoryJson,
  parseMemoryAskIntent,
};
