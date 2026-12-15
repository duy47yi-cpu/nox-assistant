'use strict';

// Разбор высказывания на область действия:
// - quotedSpans: цитируемые фрагменты (данные, обсуждаемые в метаречи);
// - prohibitionClauses: явные запреты/ограничения («закрывать не надо», «ничего не меняй», «яркость не трогай»);
// - positiveText: положительная часть просьбы после отделения цитат-данных и запретов;
// - overrideText: явная поздняя поправка («вместо этого ...», «нет, лучше ...»);
// - normalizeSafeBuiltInToken: консервативная нормализация единичных опечаток (Дамерау–Левенштейн <= 1)
//   строго по узкому словарю встроенных безопасных целей и глаголов.

const WRAPPED_QUOTE_RE = /^\s*["«„“]([\s\S]+)["»”]\s*[.!?]*$/;
const QUOTED_SPAN_RE = /[«"„“]([^»"”]{1,180})[»"”]/gu;
const META_AROUND_QUOTE_RE = /(?:как\s+сказать|что\s+значит|что\s+означает|в\s+диалоге|в\s+тексте|в\s+сказке|в\s+книге|в\s+примере|разбери|объясни|поясни|переведи|цитат|фраз|выражени|слов[оа]|глагол|императив|повелительн|грамматик|форма\s+слова|употреблен)/iu;

// Явные ограничительные/запрещающие сегменты (отделяются от положительного действия, а не гасят его целиком).
const PROHIBITION_CLAUSE_RE = /(?:^|[\s,.;:—–-])((?:(?:но|а|и|только|при\s+этом)\s+)?(?:(?:ничего|никого|остальн\S*|лишн\S*|други\S*|других|вкладк\S*|яркост\S*|громкост\S*|звук\S*|оригинал\S*|исходник\S*|файл\S*|окн\S*|их|е[её]|его|вовне|наружу|в\s+системе|на\s+сайт\S*|программ\S*)\s+){0,3}(?:не\s+(?:надо|нужно|стоит|трогай|меняй|изменяй|закрывай|закрывать|открывай|открывать|запускай|запускать|удаляй|удалять|переноси|переносить|отправляй|отправлять|переходи|переходить|печатай|печатать|сохраняй|сохранять|сворачивай|сворачивать|включай|включать|выключай|выключать|ставь|ставить|пиши|писать|делай|делать)|(?:закрывать|отправлять|менять|удалять|переносить|запускать|открывать|трогать|печатать)\s+(?:их\s+|е[её]\s+|его\s+|ничего\s+|вовне\s+|наружу\s+|в\s+системе\s+){0,3}не\s+(?:надо|нужно|стоит)|отставить|никаких\s+(?:изменений|правок|других|лишних|дополнительных|посторонних|внешних)[^.!?;\n]*|без\s+(?:перехода|переходов|изменений|правок|удаления|отправки|запуска|открытия|закрытия)[^.!?;\n]*)(?:[^.!?;\n]{0,60}))/giu;

// Одиночное чистое запрещающее действие («не открывай браузер», «не закрывай блокнот», «отставить»).
const PURE_NEGATION_RE = /^\s*(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:не\s+(?:открывай|открыть|запускай|запусти|закрывай|закрой|сворачивай|сверни|включай|включи|ставь|выключай|удаляй|пиши|отправляй|трогай|делай|переноси|меняй)|не\s+надо|не\s+нужно|отставить|не\s+стоит)(?=$|[\s,.;:!?])/iu;

// Явная поздняя поправка («вместо этого ...», «нет, лучше ...», «лучше открой ...»).
const OVERRIDE_CLAUSE_RE = /(?:^|[\s,.;:—–-])(?:вместо\s+этого|нет,?\s+лучше|лучше\s+(?:открой|запусти|сделай|сверни|покажи|найди)|а\s+(?:открой|запусти|найди|сделай|сверни))\s+([\s\S]+)$/iu;

function cleanClause(text) {
  return String(text || '')
    .replace(/^[\s,.;:—–-]+|[\s,.;:—–-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseUtteranceClauses(rawPhrase) {
  const raw = String(rawPhrase || '').trim();
  const quotedSpans = [];
  const prohibitionClauses = [];

  // 1. Вся фраза целиком в кавычках — это цитата-данные.
  const wrapped = WRAPPED_QUOTE_RE.exec(raw);
  if (wrapped) {
    return {
      raw,
      quotedSpans: [wrapped[1].trim()],
      isPureQuote: true,
      isMetaQuote: true,
      prohibitionClauses: [],
      positiveText: '',
      overrideText: '',
      constraints: [],
    };
  }

  // 2. Извлекаем цитируемые фрагменты и проверяем, является ли внешняя часть метаречью о цитате.
  let outsideQuotes = raw;
  for (const m of raw.matchAll(QUOTED_SPAN_RE)) {
    quotedSpans.push(m[1].trim());
  }
  const hasQuotes = quotedSpans.length > 0;
  if (hasQuotes) {
    outsideQuotes = cleanClause(raw.replace(QUOTED_SPAN_RE, ' '));
  }
  const isMetaQuote = hasQuotes && META_AROUND_QUOTE_RE.test(outsideQuotes);

  // Для разбора намерения в метаречи о цитате работаем только с внешней частью, чтобы цитируемый императив не уходил в действия!
  let working = isMetaQuote ? outsideQuotes : raw;

  // 3. Проверяем явную позднюю поправку («вместо этого ...», «нет, лучше ...»).
  let overrideText = '';
  const overrideMatch = OVERRIDE_CLAUSE_RE.exec(working);
  if (overrideMatch) {
    overrideText = cleanClause(overrideMatch[0].replace(/^(?:вместо\s+этого|нет,?\s+лучше|лучше|а)\s+/iu, ''));
  }

  // 4. Сегментируем фразы по предложениям и клаузам, отделяя запреты/ограничения от положительного намерения.
  const segments = working.split(/(?<=[.!?;\n])\s+|\s+[—–]\s+|(?<=[^,\s])\s*,\s*(?=(?:но|а|при\s+этом|только\s+не|ничего\s+не|не\s+надо|не\s+нужно|закрывать|отправлять|яркость|вкладки|оригинал|без\s+|[^,.;!?]{0,40}(?:не\s+(?:надо|нужно|стоит|трогай|меняй|изменяй|закрывай|закрывать|открывай|запускай|удаляй|переноси|отправляй|печатай|сохраняй)|оставь\s+как\s+есть|на\s+этом\s+вс[её])))/iu);
  const positiveParts = [];

  for (const seg of segments) {
    const trimmed = cleanClause(seg);
    if (!trimmed) continue;

    // Извлекаем хвостовые ограничения вида «без перехода на сайты», «не трогая яркость», «но закрывать не надо».
    let rest = trimmed;
    const inlineTailRe = /\s+(?:без\s+(?:перехода|переходов|открытия|закрытия|изменений|правок|удаления|отправки|запуска)[^.!?;]*|не\s+трогая\s+[^.!?;]*|не\s+меняя\s+[^.!?;]*|не\s+закрывая\s+[^.!?;]*|не\s+удаляя\s+[^.!?;]*|не\s+отправляя\s+[^.!?;]*)$/iu;
    const tailMatch = inlineTailRe.exec(rest);
    if (tailMatch) {
      prohibitionClauses.push(cleanClause(tailMatch[0]));
      rest = cleanClause(rest.slice(0, tailMatch.index));
    }

    if (!rest) continue;

    // Если весь сегмент является пустым завершением («на этом всё», «и хватит») — отбрасываем его.
    if (/^(?:и\s+)?(?:на\s+этом\s+вс[её]|хватит|достаточно|вс[её])[.!]*$/iu.test(rest)) {
      continue;
    }

    // Если весь сегмент является запретом/ограничением — переносим его в prohibitionClauses.
    const isProhibSeg = PURE_NEGATION_RE.test(rest)
      || /^(?:(?:но|а|и|только|при\s+этом)\s+)?(?:[^.!?;]{0,45}\s+)?(?:не\s+(?:надо|нужно|стоит|трогай|меняй|изменяй|закрывай|закрывать|открывай|запускай|удаляй|переноси|отправляй|переходи|печатай|сохраняй|сворачивай|включай|выключай|ставь|пиши|делай)|(?:закрывать|отправлять|менять|удалять|переносить|запускать|открывать|трогать|печатать)\s+(?:их\s+|е[её]\s+|его\s+|ничего\s+|вовне\s+|наружу\s+|в\s+системе\s+){0,3}не\s+(?:надо|нужно|стоит)|оставь(?:те)?\s+как\s+есть|никаких\s+(?:изменений|правок|других|лишних|дополнительных|посторонних|внешних))(?=$|[\s,.;:!?])/iu.test(rest);

    if (isProhibSeg) {
      prohibitionClauses.push(rest);
      continue;
    }

    // Проверяем, нет ли внутри длинного сегмента встроенного «но/а <запрет>».
    const embeddedNeg = /\s+(?:но|а)\s+((?:[^.!?;]{0,40})?(?:не\s+(?:надо|нужно|стоит|трогай|меняй|закрывай|удаляй|переноси|отправляй)|(?:закрывать|отправлять|менять|удалять|переносить)\s+[^.!?;]{0,25}не\s+(?:надо|нужно|стоит))[^.!?;]*)$/iu.exec(rest);
    if (embeddedNeg) {
      prohibitionClauses.push(cleanClause(embeddedNeg[1]));
      rest = cleanClause(rest.slice(0, embeddedNeg.index));
    }

    // Убираем пустые вежливые хвосты вроде «и хватит», «и всё», «больше ничего».
    const politeTail = /\s*(?:,|\s+и)?\s+(?:хватит|достаточно|вс[её]|больше\s+ничего(?:\s+не\s+(?:надо|нужно|делай|трогай))?)[.!]*$/iu.exec(rest);
    if (politeTail && rest.slice(0, politeTail.index).trim().length >= 4) {
      if (/не\s+(?:надо|нужно|делай|трогай)/iu.test(politeTail[0])) {
        prohibitionClauses.push(cleanClause(politeTail[0]));
      }
      rest = cleanClause(rest.slice(0, politeTail.index));
    }

    if (rest) positiveParts.push(rest);
  }

  const positiveText = overrideText || cleanClause(positiveParts.join('. '));
  const constraints = prohibitionClauses.map((c) => cleanClause(c)).filter(Boolean);

  return {
    raw,
    quotedSpans,
    isPureQuote: false,
    isMetaQuote,
    prohibitionClauses: constraints,
    positiveText,
    overrideText,
    constraints,
  };
}

// ── Консервативная нормализация единичных опечаток (Дамерау–Левенштейн <= 1) ──
// Применяется ТОЛЬКО к узкому списку встроенных безопасных слов (никакого нечёткого
// угадывания произвольных имён программ пользователя!).

function damerauLevenshtein(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  const m = s.length;
  const n = t.length;
  if (Math.abs(m - n) > 2) return 99;
  if (s === t) return 0;
  const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) d[i][0] = i;
  for (let j = 0; j <= n; j += 1) d[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

const SAFE_BUILTIN_LEXICON = Object.freeze([
  'открой', 'запусти', 'включи',
  'браузер', 'блокнот', 'калькулятор', 'яркость', 'громкость',
]);

function normalizeSafeBuiltInToken(token) {
  const clean = String(token || '').toLowerCase().replace(/ё/g, 'е').trim();
  if (clean.length < 5) return clean;
  if (SAFE_BUILTIN_LEXICON.includes(clean)) return clean;
  const hits = [];
  for (const word of SAFE_BUILTIN_LEXICON) {
    if (Math.abs(word.length - clean.length) > 1) continue;
    if (damerauLevenshtein(clean, word) === 1) hits.push(word);
  }
  // Меняем только при единственном однозначном встроенном кандидате.
  return hits.length === 1 ? hits[0] : clean;
}

function normalizeSafeBuiltInText(text) {
  return String(text || '').replace(/[а-яё]{5,}/giu, (word) => normalizeSafeBuiltInToken(word));
}

module.exports = {
  parseUtteranceClauses,
  damerauLevenshtein,
  normalizeSafeBuiltInToken,
  normalizeSafeBuiltInText,
  PROHIBITION_CLAUSE_RE,
  PURE_NEGATION_RE,
};
