'use strict';

const { MAX_TEXT } = require('../schedule/store');
const { MAX_MINUTES } = require('../tools/reminders');
const { looksSecretEgress } = require('../memory/secrets');

// Короткие фразы без модели: «громкость 50», «окна свернуть», «таймер 5 минут», «открой ютуб».
// Разбор только по точным шаблонам (вся фраза целиком). Всё остальное, включая опасные слова,
// возвращает null и идёт обычным путём к модели. Сам разбор ничего не запускает:
// вызывающий отдаёт шаги в исполнитель команд, а там их проверяют decide и verify.

const SITES = {
  ютуб: 'https://www.youtube.com',
  youtube: 'https://www.youtube.com',
  спотифай: 'https://open.spotify.com',
  spotify: 'https://open.spotify.com',
  клод: 'https://claude.ai',
  claude: 'https://claude.ai',
  гугл: 'https://www.google.com',
  google: 'https://www.google.com',
  википедия: 'https://ru.wikipedia.org',
};

// Программы из короткого списка. Имя передаётся в app_open, сама программа ищется там же.
const PROGRAMS = {
  блокнот: 'notepad',
  калькулятор: 'calc',
  браузер: 'браузер',
};

// Явный поиск в браузере. Его запрос сохраняет регистр и передаётся только как значение q.
const BROWSER_SEARCH = /^(?:(?:джарвис|нокс)[ ,]+)?(?:найди в браузере|поищи в браузере|открой браузер и найди) +([^\r\n]+)$/iu;
const SEARCH_FOLLOW_UP = /(?:, *|\s+)(?:и|затем|потом|после этого)\s+(?:открой|закрой|запусти|включи|выключи|введи|напиши|найди|покажи|отправь|нажми|скачай|установи|сделай|добавь)(?=\s|[,.!?]|$)/iu;

// Страховка: такие слова никогда не разбираются здесь, даже если шаблон подошёл бы.
const DANGER = /удал|выключ|перезагруз|отправ|оплат|плат|перевед|купи|продай|пароль/;
// Отрицания, кавычки и обсуждение самой фразы («как сказать "напомни..."») всегда уходят к модели.
const QUOTE_CHARS = /["«»„“'`]/;
const META_OR_NEGATION = /(?:^|[\s,.:;!?])(?:как сказать|как перевести|переведи|что значит|что означает|объясни|пример|приведи пример|почему|зачем|можно ли|если я скажу|когда я говорю|расскажи про|не напоминай|не напомни|не ставь|не включай|не заводи|не засекай|не показывай|не говори|не подсказывай|не надо|не нужно|без таймера|без напоминани|отмени|удали)(?:$|[\s,.:;!?])/iu;
const CLOCK_DISQUALIFY = /(?:^|[\s,.:;!?])(?:в\s+[а-яёa-z]|на\s+(?:марсе|луне|сервере|часах\s+в)|по\s+(?:гринвичу|москве|мск|utc|gmt)|займ[её]т|осталось|прошло|нужно|потребуется|трат|вчера|завтра|послезавтра|до\s+|после\s+|разниц)/iu;
const NUMBER_WORDS = { ноль: 0, нуль: 0, один: 1, одна: 1, одну: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14, пятнадцать: 15, шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19, двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70, восемьдесят: 80, девяносто: 90, сто: 100 };

function hasGuardBlock(raw) {
  const text = String(raw || '').trim();
  if (!text) return true;
  if (QUOTE_CHARS.test(text)) return true;
  if (META_OR_NEGATION.test(text.toLocaleLowerCase().replace(/ё/g, 'е'))) return true;
  return false;
}

function parseDurationMinutes(numPart, unitPart) {
  const unit = String(unitPart || '').toLocaleLowerCase().replace(/ё/g, 'е').trim();
  if (!unit) return NaN;
  if (unit === 'полчаса') return numPart ? NaN : 30;
  if (unit === 'полтора часа') return numPart ? NaN : 90;
  if (unit === 'четверть часа') return numPart ? NaN : 15;
  // «через минут» и «через дней» без числа неоднозначны.
  if (!numPart && !['час', 'день', 'минута', 'минуту'].includes(unit)) return NaN;
  const count = numPart ? spokenNumber(numPart) : 1;
  const factor = unit.startsWith('мин') ? 1 : (unit === 'ч' || unit.startsWith('час')) ? 60 : 1440;
  const minutes = count * factor;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) return NaN;
  return minutes;
}

// Естественные русские вопросы о текущем местном времени.
// Отрицания, кавычки, мета-вопросы и вопросы про другие часовые пояса/длительность уходят модели.
function isClockQuery(text) {
  const raw = String(text || '').trim();
  if (hasGuardBlock(raw)) return false;
  const norm = raw.toLocaleLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  if (CLOCK_DISQUALIFY.test(norm)) return false;
  return /^(?:(?:эй|привет|слушай)[\s,!]+)?(?:(?:джарвис|нокс)[\s,!]+)?(?:(?:пожалуйста|плиз|подскажи|скажи|покажи|глянь|посмотри|назови)(?:\s+пожалуйста|\s+мне)?[\s,:]+)?(?:который(?:\s+сейчас)?\s+час|сколько(?:\s+сейчас)?\s+(?:времени|время|на\s+часах)|что(?:\s+сейчас)?\s+(?:на\s+часах|по\s+времени)|какое(?:\s+сейчас)?(?:\s+текущее)?\s+время|(?:текущее|точное)\s+время|время\s+сейчас)(?:[\s,]+(?:сейчас|пожалуйста))?[.!?]*$/iu.test(norm);
}

function spokenNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const words = value.toLocaleLowerCase().replace(/ё/g, 'е').trim().split(/\s+/);
  if (words.length === 1) return NUMBER_WORDS[words[0]] ?? NaN;
  const tens = NUMBER_WORDS[words[0]];
  const ones = NUMBER_WORDS[words[1]];
  return words.length === 2 && tens >= 20 && tens <= 90 && tens % 10 === 0 && ones >= 1 && ones <= 9 ? tens + ones : NaN;
}

function normalizePhrase(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.!?,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Частые действия из одной фразы: окна, яркость, звук, чтение вслух, экран, погода. Только точные фразы,
// без разбора. Шаги — настоящие инструменты; опасные фразы сюда не входят (выключение ПК — только через модель).
const VOLUME_STEP_KEYS = 'volume_up volume_up volume_up volume_up volume_up'; // пять нажатий: примерно 10%
const VOLUME_DOWN_KEYS = 'volume_down volume_down volume_down volume_down volume_down';
const close = { title: 'закрыть окно', steps: [{ tool: 'window_close_active', args: {} }] };
const closeAll = { title: 'закрыть окна', steps: [{ tool: 'windows_close_all', args: {} }] };
const brighter = { title: 'ярче', steps: [{ tool: 'screen_brightness', args: { change: 20 } }] };
const darker = { title: 'темнее', steps: [{ tool: 'screen_brightness', args: { change: -20 } }] };
const readAloud = { title: 'прочитать вслух', steps: [{ tool: 'read_clipboard_aloud', args: {} }] };
// Выделенное читаем без Ctrl+C: буфер обмена не трогаем, он остаётся за владельцем.
const readSelection = {
  title: 'прочитать выделенное',
  steps: [{ tool: 'read_clipboard_aloud', args: { source: 'selection' } }],
};
// Управление чтением: пауза, продолжение с того же места, остановка.
const readPause = { title: 'пауза чтения', steps: [{ tool: 'read_clipboard_aloud', args: { action: 'pause' } }] };
const readResume = { title: 'продолжить чтение', steps: [{ tool: 'read_clipboard_aloud', args: { action: 'resume' } }] };
const readStop = { title: 'остановить чтение', steps: [{ tool: 'read_clipboard_aloud', args: { action: 'stop' } }] };
const mediaPause = { title: 'пауза плеера', steps: [{ tool: 'media_control', args: { action: 'pause', allowNoSession: true } }] };
const mediaPlay = { title: 'продолжить плеер', steps: [{ tool: 'media_control', args: { action: 'play' } }] };
const mediaNext = { title: 'следующий трек', steps: [{ tool: 'media_control', args: { action: 'next' } }] };
const mediaPrev = { title: 'предыдущий трек', steps: [{ tool: 'media_control', args: { action: 'previous' } }] };
const screenOff = { title: 'выключить экран', steps: [{ tool: 'monitor_off', args: {} }] };
const weather = { title: 'погода', steps: [{ tool: 'weather_now', args: {} }] };
const louder = { title: 'громче', steps: [{ tool: 'ui_keys', args: { keys: VOLUME_STEP_KEYS } }] };
const quieter = { title: 'тише', steps: [{ tool: 'ui_keys', args: { keys: VOLUME_DOWN_KEYS } }] };
const mute = { title: 'выключить звук', steps: [{ tool: 'volume_set', args: { percent: 0 } }] };
const twoWindows = { title: 'два окна рядом', steps: [{ tool: 'windows_arrange', args: { layout: 'row', count: 2 } }] };
const FREQUENT = {
  'закрой окна': closeAll,
  'закрой все окна': closeAll,
  'закрой окно': close,
  'закрой это окно': close,
  'закрой текущее окно': close,
  'ярче': brighter,
  'сделай ярче': brighter,
  'темнее': darker,
  'сделай темнее': darker,
  'громче': louder,
  'сделай громче': louder,
  'погромче': louder,
  'звук громче': louder,
  'прибавь громкость': louder,
  'прибавь звук': louder,
  'тише': quieter,
  'сделай тише': quieter,
  'потише': quieter,
  'звук тише': quieter,
  'убавь громкость': quieter,
  'убавь звук': quieter,
  'убери звук': mute,
  'без звука': mute,
  'два окна рядом': twoWindows,
  'поставь два окна рядом': twoWindows,
  'расположи два окна рядом': twoWindows,
  'размести два окна рядом': twoWindows,
  'прочитай вслух': readAloud,
  'прочитай буфер вслух': readAloud,
  'прочитай выделенное': readSelection,
  'пауза чтения': readPause,
  'поставь музыку на паузу': mediaPause,
  'музыку на паузу': mediaPause,
  'пауза музыки': mediaPause,
  'останови музыку': mediaPause,
  'следующий трек': mediaNext,
  'следующая песня': mediaNext,
  'предыдущий трек': mediaPrev,
  'предыдущая песня': mediaPrev,
  'продолжай читать': readResume,
  'продолжи чтение': readResume,
  'продолжай чтение': readResume,
  'стоп читать': readStop,
  'хватит читать': readStop,
  'останови чтение': readStop,
  'заблокируй экран': { title: 'блокировка экрана', steps: [{ tool: 'ui_keys', args: { keys: 'win+l' } }] },
  'выключи монитор': screenOff,
  'выключи экран': screenOff,
  'погода': weather,
  'какая погода': weather,
};

// Возвращает {title, steps: [{tool, args}]} или null.
// ctx.readingAloud === true: «пауза» и «поставь на паузу» ставят на паузу чтение вслух.
// ctx.readingAloud === false: «пауза» ставит на паузу активный медиаплеер через SMTC.
function parseOffline(text, ctx = {}) {
  const p = normalizePhrase(text);
  if (!p) return null;

  // Контекстная пауза: если читалка не активна, «поставь на паузу» / «пауза» управляют медиаплеером.
  if (p === 'поставь на паузу' || p === 'поставь паузу') {
    const target = ctx && ctx.readingAloud === true ? readPause : mediaPause;
    return JSON.parse(JSON.stringify(target));
  }
  if (p === 'пауза') {
    const target = ctx && ctx.readingAloud === false ? mediaPause : readPause;
    return JSON.parse(JSON.stringify(target));
  }
  if (p === 'сними с паузы' || p === 'продолжи воспроизведение') {
    const target = ctx && ctx.readingAloud === true ? readResume : mediaPlay;
    return JSON.parse(JSON.stringify(target));
  }

  // Текст после времени только сохраняется как напоминание, не исполняется.
  // Сохраняем исходный регистр и пунктуацию, чтобы не изменить смысл просьбы.
  const raw = String(text || '').trim();
  const guarded = hasGuardBlock(raw);
  if (!guarded) {
    const numUnit = '(?:(полтора\\s+часа|четверть\\s+часа|полчаса)|(?:(\\d{1,5}|[а-яё]+(?:\\s+[а-яё]+)?)\\s+)?(минут(?:а|у|ы)?|мин|час(?:а|ов)?|ч|день|дня|дней))';
    const remindVerb = '(?:напомни|маякни|стукни|предупреди|сообщи|напиши|скажи)(?:\\s+мне)?';
    const prefix = '^(?:(?:эй|привет|слушай)[\\s,!]+)?(?:(?:джарвис|нокс)[\\s,!]+)?(?:пожалуйста[\\s,]+)?';
    const remVerbFirst = raw.match(new RegExp(`${prefix}${remindVerb}\\s+через\\s+${numUnit}(?:\\s*[,.:—-]\\s*|\\s+)(\\S[\\s\\S]*)$`, 'iu'));
    const remTimeFirst = !remVerbFirst && raw.match(new RegExp(`${prefix}через\\s+${numUnit}[\\s,]+${remindVerb}(?:\\s*[,.:—-]\\s*|\\s+)(\\S[\\s\\S]*)$`, 'iu'));
    const reminder = remVerbFirst || remTimeFirst;
    if (reminder) {
      const minutes = reminder[1]
        ? parseDurationMinutes(null, reminder[1])
        : parseDurationMinutes(reminder[2], reminder[3]);
      const reminderText = reminder[4].replace(/^(?:что|чтобы)\s+/iu, '').trim();
      if (!Number.isInteger(minutes) || !reminderText || Array.from(reminderText).length > MAX_TEXT) return null;
      return { title: 'напоминание', steps: [{ tool: 'remind_in', args: { minutes, text: reminderText } }] };
    }
  }

  const frequent = Object.prototype.hasOwnProperty.call(FREQUENT, p) ? FREQUENT[p] : null;
  if (frequent) return JSON.parse(JSON.stringify(frequent));

  if (DANGER.test(p)) return null;

  const browserSearch = !guarded && raw.match(BROWSER_SEARCH);
  if (browserSearch) {
    const query = browserSearch[1].replace(/[.!?]+$/, '').trim();
    if (!query || query.length > 160 || SEARCH_FOLLOW_UP.test(query) || looksSecretEgress(query)) return null;
    const url = new URL('/search', SITES.google);
    url.searchParams.set('q', query);
    return { title: 'поиск в браузере', steps: [{ tool: 'url_open', args: { url: url.href } }] };
  }

  // Яркость встроенного экрана: только целые от 0 до 100. «яркость 150» — не распознано.
  const bright = p.match(/^(?:(?:джарвис|нокс) )?(?:пожалуйста )?(?:(?:поставь|сделай|выставь|установи) )?яркост(?:ь|и)(?: экрана| монитора)?(?: (?:поставь|сделай|выставь|установи))?(?: на)? (\d{1,3}|[а-я]+(?: [а-я]+)?)(?: ?%| процент(?:а|ов)?)?$/);
  if (bright) {
    const percent = spokenNumber(bright[1]);
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) return null;
    return { title: `яркость ${percent}`, steps: [{ tool: 'screen_brightness', args: { percent } }] };
  }

  // Громкость: только целые от 0 до 100 (цифрами или словами). «громкость 150» — не распознано.
  const vol = p.match(/^(?:(?:джарвис|нокс) )?(?:пожалуйста )?(?:(?:поставь|сделай|выставь|установи) )?(?:уровень )?(?:громкост(?:ь|и)|звук)(?: (?:поставь|сделай|выставь|установи))?(?: на)? (\d{1,3}|[а-я]+(?: [а-я]+)?)(?: ?%| процент(?:а|ов)?)?$/);
  if (vol) {
    const percent = spokenNumber(vol[1]);
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) return null;
    return { title: `громкость ${percent}`, steps: [{ tool: 'volume_set', args: { percent } }] };
  }

  if (/^(сверни|свернуть) (все )?окна$/.test(p) || p === 'окна свернуть') {
    return { title: 'свернуть окна', steps: [{ tool: 'windows_minimize_all', args: {} }] };
  }

  // Раскладка окон: «разложи окна», «размести окна красиво», «окна сеткой», «окна рядом», «окна каскадом».
  // Без названия раскладки — сетка: самый предсказуемый вид.
  const arrangeAll = /^(?:размести|разложи) (?:все )?окна(?: красиво| по экрану)?$/.test(p);
  const arrangeNamed = p.match(/^окна (рядом|сеткой|каскадом)$/);
  if (arrangeAll || arrangeNamed) {
    const layout = !arrangeNamed ? 'grid' : arrangeNamed[1] === 'рядом' ? 'row' : arrangeNamed[1] === 'каскадом' ? 'cascade' : 'grid';
    return { title: 'разложить окна', steps: [{ tool: 'windows_arrange', args: { layout } }] };
  }

  if (!guarded) {
    const timer = p.match(/^(?:(?:джарвис|нокс) )?(?:пожалуйста )?(?:(?:поставь|заведи|включи|установи|запусти|сделай) )?(?:таймер(?: на)?|засеки(?: мне)?(?: на)?) (?:(полтора часа|четверть часа|полчаса)|(?:(\d{1,4}|[а-я]+(?: [а-я]+)?) )?(минут[ауы]?|мин|час(?:а|ов)?|ч))(?:(?: для| на|,|:)? (.+))?$/);
    if (timer) {
      const minutes = timer[1]
        ? parseDurationMinutes(null, timer[1])
        : parseDurationMinutes(timer[2], timer[3]);
      if (!Number.isInteger(minutes)) return null;
      const tail = (timer[4] || '').trim();
      const label = tail ? `таймер на ${minutes} мин: ${tail}` : `таймер на ${minutes} мин`;
      if (Array.from(label).length > MAX_TEXT) return null;
      return {
        title: `таймер ${minutes} мин`,
        steps: [{ tool: 'remind_in', args: { minutes, text: label } }],
      };
    }
  }

  const openInBrowser = p.match(/^(?:(?:джарвис|нокс) )?(?:открой|открыть|открывай) (?:сайт )?(\S+) (?:в|через) (файрфоксе?|firefox|mozilla firefox|хроме?|chrome|google chrome|эдже?|edge|microsoft edge|опере?|opera|либревольфе?|librewolf|яндексе?|яндекс браузере?|yandex|брейве?|brave)$/);
  if (openInBrowser) {
    const siteKey = openInBrowser[1] === 'википедию' ? 'википедия' : openInBrowser[1];
    const browserRaw = openInBrowser[2].replace(/(?:оксе|е|ом)$/u, (m) => (m === 'оксе' ? 'окс' : m === 'ом' ? '' : ''));
    const browserMap = {
      файрфокс: 'firefox', firefox: 'firefox', 'mozilla firefox': 'firefox',
      хром: 'chrome', chrome: 'chrome', 'google chrome': 'chrome',
      эдж: 'edge', edge: 'edge', 'microsoft edge': 'edge',
      опер: 'opera', opera: 'opera',
      либревольф: 'librewolf', librewolf: 'librewolf',
      яндекс: 'yandex', 'яндекс браузер': 'yandex', yandex: 'yandex',
      брейв: 'brave', brave: 'brave',
    };
    const browser = browserMap[browserRaw] || browserRaw;
    if (SITES[siteKey]) {
      return {
        title: `открыть ${siteKey} в ${browser}`,
        steps: [{ tool: 'url_open', args: { url: SITES[siteKey], browser } }],
      };
    }
  }

  const open = p.match(/^(открой|открыть|открывай|запусти) (.+)$/);
  if (open) {
    const target = open[2].replace(/^сайт /, '');
    if (SITES[target]) {
      return { title: `открыть ${target}`, steps: [{ tool: 'url_open', args: { url: SITES[target] } }] };
    }
    if (PROGRAMS[target]) {
      return { title: `открыть ${target}`, steps: [{ tool: 'app_open', args: { name: PROGRAMS[target] } }] };
    }
  }

  return null;
}

module.exports = { parseOffline, isClockQuery, hasGuardBlock, normalizePhrase, SITES, PROGRAMS };
