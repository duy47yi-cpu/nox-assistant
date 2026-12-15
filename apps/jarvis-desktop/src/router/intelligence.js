'use strict';

// Nox Intelligence Router: единый вход для маршрутизации FAST / CHAT / SEARCH / AGENT / ARTIFACT.
// Детерминированный слой обеспечивает скорость (FAST) и жёсткие предохранители безопасности
// (чистые цитаты/отрицания, клаузный разбор ограничений); при реальной неоднозначности
// (confidence < 0.65) подключается компактный LLM-классификатор для гибкого понимания
// естественного языка без расширения прав и без обхода Execution Gate.

const { resolveLocalTurnAsync } = require('../shortcuts/scenarios');
const { hasGuardBlock, SITES, PROGRAMS } = require('../shortcuts/offline');
const { isMusicRequest, isResumeMusicRequest } = require('../music/intent');
const { inferCapabilitiesFromText, GROUP_IDS } = require('../tools/discovery');
const { parseUtteranceClauses, normalizeSafeBuiltInText } = require('./clauses');

const ROUTES = Object.freeze(['FAST', 'CHAT', 'SEARCH', 'AGENT', 'ARTIFACT']);
const CLASSIFIER_THRESHOLD = 0.65;

// Вопросы и объяснения: не путать с локальной командой.
const QUESTION_START_RE = /^\s*(?:(?:эй|привет|слушай)[\s,!]+)?(?:(?:джарвис|нокс)[\s,!]+)?(?:как\s+(?:работает|устроен|открыть|закрыть|свернуть|включить|выключить|настроить|сделать|создать|сказать|перевести|называется|использовать|пользоваться)|что\s+такое|что\s+значит|что\s+означает|в\s+ч[её]м\s+разниц|объясни|поясни|расскажи(?:\s+(?:про|о|мне))?|почему|зачем|можно\s+ли|есть\s+ли|подскажи\s+как|приведи\s+пример|переведи)/iu;
const EXPLANATORY_QUESTION_RE = /^\s*(?:(?:эй|привет|слушай)[\s,!]+)?(?:(?:джарвис|нокс)[\s,!]+)?(?:почему|зачем|как\s+(?:работает|устроен|открыть|закрыть|свернуть|включить|выключить|настроить|сказать|перевести)|что\s+(?:такое|значит|означает)|в\s+ч[её]м\s+разниц|объясни|поясни|можно\s+ли(?:\s+(?:просмотреть|открыть|сделать|узнать))?)/iu;
const NEGATION_ACTION_RE = /(?:^|[\s,.;:!?])(?:не\s+(?:открывай|открыть|запускай|запусти|закрывай|закрой|сворачивай|сверни|включай|включи|ставь|выключай|удаляй|пиши|отправляй|трогай|делай)|не\s+надо|не\s+нужно|отставить|не\s+стоит)(?=$|[\s,.;:!?])/iu;

// Естественные синонимы открытия браузера (прямой и обратный порядок «браузер открой»).
const OPEN_BROWSER_NATURAL_RE = /^(?:(?:эй|привет|слушай)[\s,!]+)?(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:можешь\s+)?(?:(?:откр[оа]й|открыть|открывай|открй|запуст[иь]|запустить|запускай|включ[иь]|включить|вруби|выведи|подними|зайди\s+в|выйди\s+в)\s+(?:мне\s+|пожалуйста\s+)?(?:(?:мой|свой|обычный|стандартный|основной|привычный|системный|дефолтный|штатный)\s+)*(?:браузер|браузер\s+по\s+умолчанию|интернет|интрнет|веб|веб-?браузер|инет)|(?:(?:мой|свой|обычный|стандартный|основной|штатный)\s+)*(?:браузер|интернет)\s+(?:открой|открыть|запусти|запустить|включи|подними))(?:[\s,]+пожалуйста)?[.!]*$/iu;

// «Оставь только окно Nox» / «прибери окошки, оставь только Nox» / «остальные окна сверни».
const KEEP_ONLY_NOX_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:(?:(?:сверни|скрой|убери|прибери)\s+(?:вс[её]|все\s+(?:окна|окошки)|лишние\s+(?:окна|окошки)|остальные\s+(?:окна|окошки))(?:[\s,]+(?:и\s+)?)?)?оставь(?:те)?\s+(?:только|лишь)\s+(?:окно\s+)?(?:нокс|nox|джарвис[а]?|себя|сво[её]\s+окно)|(?:остальные\s+(?:окна|окошки)\s+сверни|сверни\s+(?:остальные|все)\s+(?:окна|окошки)))(?:[\s,]+пожалуйста)?[.!]*$/iu;

// «Сверни всё, кроме Telegram» / «убери все окна кроме браузера и Telegram».
const MINIMIZE_EXCEPT_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:сверни(?:те)?|свернуть|скрой(?:те)?|убери(?:те)?|прибери(?:те)?)\s+(?:вс[её]|все\s+(?:окна|окошки)|остальные\s+(?:окна|окошки))(?:[\s,]+)?(?:кроме|за\s+исключением|оставив(?:\s+только)?)\s+(.+?)[.!]*$/iu;
const KEEP_ONLY_OTHER_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?оставь(?:те)?\s+(?:только|лишь)\s+(?:окн[оа]\s+)?(.+?)[.!]*$/iu;

// «Закрой окна, кроме Telegram» (T2 — всегда с подтверждением!).
const CLOSE_EXCEPT_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:закрой(?:те)?|закрыть)\s+(?:вс[её]|все\s+окна|окна)(?:[\s,]+)?(?:кроме|за\s+исключением|оставив(?:\s+только)?)\s+(.+?)[.!]*$/iu;

// «Открой Telegram и браузер» / «Сначала открой Блокнот, затем Калькулятор» / «Выведи калькулятор на экран».
const MULTI_OPEN_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:сначала\s+)?(открой|открыть|открывай|запусти|запустить|запускай|включи|выведи|подними)\s+(.+?)[.!]*$/iu;

// Естественные абсолютные громкость и яркость («приглуши звук до 17», «убавь звук до нуля», «выстави яркость 30%»).
const NATURAL_VOLUME_ABS_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:приглуши|убавь|снизь|понизь|уменьши|сделай|поставь|выставь|установи|подними|увеличь)\s+(?:системн\S*\s+)?(?:громкост[ьи]|звук)\s+(?:до|на)\s+(\d{1,3}|нул[яю]|ноль|десять|двадцать|тридцать|сорок|пятьдесят|шестьдесят|семьдесят|восемьдесят|девяносто|сто)(?:\s*(?:%|процент\S*))?[.!]*$/iu;
const NATURAL_BRIGHTNESS_ABS_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:поставь|сделай|выставь|установи|уменьши|снизь|подними|увеличь)?\s*яркост[ьи](?:\s+(?:экрана|монитора|дисплея))?\s+(?:на|до)?\s*(\d{1,3}|нул[яю]|ноль)(?:\s*(?:%|процент\S*))?[.!]*$/iu;
const NATURAL_MEDIA_PAUSE_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:поставь|ставь|приостанови)\s+(?:(?:текущ\S*\s+)?(?:плеер|музыку|трек|видео|воспроизведение)\s+)?на\s+пауз[уе]|^приостанови\s+(?:плеер|музыку|трек|воспроизведение)[.!]*$/iu;

const SMALL_NUM_WORDS = Object.freeze({
  ноль: 0, нуля: 0, нулю: 0, десять: 10, двадцать: 20, тридцать: 30,
  сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70, восемьдесят: 80, девяносто: 90, сто: 100,
});

// Канонические псевдонимы популярных приложений Windows для поиска в AppInventory.
const APP_ALIASES = {
  telegram: ['telegram', 'telegram desktop', 'телеграм', 'телеграмм', 'тг'],
  discord: ['discord', 'дискорд'],
  steam: ['steam', 'стим'],
  spotify: ['spotify', 'спотифай', 'спотик'],
  vscode: ['visual studio code', 'vs code', 'vscode', 'вскод', 'вс код'],
  notepad: ['notepad', 'блокнот'],
  calc: ['calc', 'calculator', 'калькулятор'],
  obs: ['obs', 'obs studio', 'обс'],
  vlc: ['vlc', 'vlc media player'],
  chrome: ['chrome', 'google chrome', 'хром', 'гугл хром'],
  edge: ['edge', 'microsoft edge', 'msedge', 'эдж'],
  firefox: ['firefox', 'mozilla firefox', 'файрфокс', 'лиса'],
  librewolf: ['librewolf', 'либревольф'],
  yandex: ['yandex', 'yandex browser', 'яндекс браузер'],
  word: ['word', 'microsoft word', 'ворд'],
  excel: ['excel', 'microsoft excel', 'эксель', 'эксел'],
  powerpoint: ['powerpoint', 'microsoft powerpoint', 'пауэрпоинт'],
};

const BROWSER_WORDS = new Set(['браузер', 'мой браузер', 'обычный браузер', 'стандартный браузер', 'штатный браузер', 'интернет', 'browser']);

// Признаки не-локальных задач (чтобы составной запрос не перехватывался как FAST).
const NON_LOCAL_INTENT_RE = /(?:новост|напиши\s+|отправь\s+|сообщени|письм|презентац|слайд|документ|таблиц|сравн|рейтинг|найди\s+информац|узнай|проверь\s+|объясни|расскажи|сделай\s+(?:отч[её]т|файл|презентац|документ|таблиц)|проанализ|поищи|посмотри\s+на\s+экран)/iu;

// Признаки маршрутов ARTIFACT, SEARCH, AGENT, CHAT.
const ARTIFACT_FORMAT_RE = /(?:презентац\S*|слайд\S*|\b(?:pptx|docx|xlsx|pdf)\b|(?:^|[\s,.;:])(?:пдф|пэдээф|ворд|эксел[ьи]?)(?=$|[\s,.;:!?]))/iu;
const ARTIFACT_CREATE_CUE_RE = /(?:сделай|создай|подготовь|собери|сгенерируй|оформи|слепи|сформируй|выдай|напиши|нужен\s+готовый|нужна\s+готовая|готовый\s+(?:файл|документ|отч[её]т|pdf|пдф|пэдээф))/iu;
const ARTIFACT_RE = /(?:(?:сделай|создай|подготовь|собери|сгенерируй|оформи|напиши|слепи|сформируй)\s+(?:(?:мне|нам|из\s+этого|по\s+этому|по\s+этим\s+данным|на\s+основе\s+этого|отсюда)\s+){0,2}(?:презентац|слайд|документ|файл\s+(?:word|docx|excel|xlsx|pdf|pptx)|таблиц\S*\s+(?:в\s+)?(?:excel|xlsx|csv)|отч[её]т\s+в\s+(?:pdf|docx|word)|резюме\s+в\s+(?:pdf|docx)|pptx|docx|xlsx|pdf|пдф|пэдээф)|презентац\S*\s+(?:про|на\s+тему|о\s+|по\s+))/iu;
const ARTIFACT_FOLLOWUP_RE = /^(?:добавь|вставь|дополни|обнови|измени|переделай|исправь|убери)\s+(?:туда|в\s+не[её]|в\s+него|в\s+слайд|в\s+презентац|в\s+документ|в\s+файл|слайд|презентац|таблиц|документ|файл)/iu;
// Поддерживаем хвостовой ограничитель («Открой вторую — только её», «Открой второй вариант, без остальных»).
const OPEN_REFERENT_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:открой|открыть|покажи|перейди\s+(?:на|по))\s+(?:(?:эту|ту|перв\S+|втор\S+|трет\S+|четв[её]рт\S+|пят\S+|последн\S+)\s*){1,2}(?:ссылк\S*|вариант\S*|сайт\S*|страниц\S*|источник\S*|результат\S*|пункт\S*)?(?:\s*(?:[—–,-]\s*)?(?:только\s+(?:е[её]|его|эту|этот)|и\s+вс[её]|без\s+остальных))?[.!]*$/iu;

const SEARCH_RE = /(?:(?:кто|что|какой|какая|какие|сколько|где|когда)\s+(?:сейчас|сегодня|в\s+202\d|на\s+данный\s+момент|теперь|актуальн)|президент\s+[а-яёa-z]|премьер-?министр|губернатор|мэр\s+|найд[иь]\s+информац|поищи|погугли|свежи[ех]\s+новост|сегодняшни[ех]\s+новост|главны[ех]\s+новост|последни[ех]\s+новост|новости\s+(?:сегодня|за\s+сегодня|мира|россии|в\s+)|сравни\s+(?:топ|лучш|\d+|цен|магазин|модел|телефон|ноутбук|тариф|сервис)|топ-?\s*\d+|(?:актуальн\S*|текущ\S*|действующ\S*)\s+(?:цен|верси|данн|сведени|информац|новост|курс|график|расписан|тариф|состав|статус))/iu;
const SEARCH_PROPER_ENTITY_RE = /(?:[Рр]асскажи(?:те)?\s+(?:(?:мне|нам|кратко|подробнее|пожалуйста|вкратце)\s+){0,2}(?:про|об?)\s+(?:город[е]?\s+|стран[е]?\s+)?[А-ЯЁA-Z][а-яёa-z-]{2,}|[Ии]нформац\S*\s+(?:об?|про)\s+(?:город[е]?\s+|стран[е]?\s+)?[А-ЯЁA-Z][а-яёa-z-]{2,})/u;

// Локальная работа с данными, уже находящимися в самом запросе (алфавитный порядок, сортировка слов, текстовый план).
const INLINE_DATA_OP_RE = /(?:по\s+алфавиту|по\s+буквам|в\s+алфавитном\s+порядке|упорядоч\S*|отсортируй|какое\s+слово\s+(?:раньше|позже|идёт\s+первым))/iu;
const TEXT_PLAN_ONLY_RE = /(?:составь|напиши|подготовь|предложи|набросай|дай)\s+(?:краткий\s+|пошаговый\s+)?план/iu;

// Очевидные базовые вопросы знаний/кода — идут прямо в чистый CHAT (0 инструментов), если не просят свежую документацию/поиск.
const PURE_CHAT_KNOWLEDGE_RE = /^(?:(?:привет|здравствуй|хай|добр\S+\s+(?:утро|день|вечер)|спасибо|благодарю|пока|ок|окей|ладно|понял)[\s!.,?]*$|(?:объясни|поясни|что\s+такое|как\s+работает|в\s+ч[её]м\s+разница|расскажи\s+простыми\s+словами|напиши\s+(?:функци|код|пример|стих|текст)|переведи|исправь\s+ошибки\s+в\s+тексте|реши\s+уравнение|посчитай)(?=$|[\s,.;:!?]))/iu;
const FRESHNESS_OVERRIDE_RE = /(?:сегодня|сейчас|2025|2026|2027|свеж|актуальн|текущ\S*\s+(?:график|расписан|тариф|курс)|последн\S+\s+верси|найди\s+в\s+интернет|проверь\s+в\s+сети|с\s+источник|ссылк)/iu;

const AGENT_MULTI_OR_ACTION_RE = /(?:напиши\s+(?:мо[её]му\s+|моему\s+)?(?:друг|коллег|мам|пап|жен|муж|в\s+телеграм|в\s+tg|в\s+whatsapp|в\s+почт|письм)|отправь\s+(?:сообщени|письм|файл)|зайди\s+на\s+|заполни\s+форм|нажми\s+|кликни\s+|посмотри\s+на\s+экран|сделай\s+на\s+экране|проверь\s+(?:почт|проект|тест|код|файл|логи)|запусти\s+тест|собери\s+проект|исправь\s+(?:баг|ошибку\s+в\s+коде|файл)|в\s+терминал|powershell|выполни\s+команд|установи\s+программ|скачай\s+)/iu;

// Сигналы незнакомой/условной/действенной просьбы, где детерминированный словарь не совпал,
// но это НЕ обычный бытовой чат → попадает в зону неоднозначности (confidence < 0.65) для LLM-классификатора.
const UNFAMILIAR_ACTION_CUE_RE = /(?:^|[\s,.;:])(?:если\s+[^.!?]{3,60}(?:—|-|,|\s+то\s+)|дай\s+ход|запусти|открой|выясни|проверь|сделай\s+(?:резервн|копи|бэкап)|резервн\S*\s+копи|разгрузи|разберись|выдели|запиши|сохрани|возобнови|перезапусти|отредактируй|выполни|поставь|подними|убавь|прибавь|приглуши)(?=$|[\s,.;:!?])/iu;
const CLEAR_ACTION_VERB_RE = /(?:^|[\s,.;:])(?:открой|открыть|запусти|запустить|закрой|закрыть|сверни|свернуть|установи|установить|удали|удалить|поставь|выстави|убавь|прибавь|приглуши|увеличь|уменьши|прочитай|запиши|сохрани|покажи|найди|поищи|выполни|переключи|нажми|кликни|отправь|напиши|создай|сделай|подготовь|собери|проверь|выведи|подними)(?=$|[\s,.;:!?])/iu;

function inferRecentHistoryCapabilities(history) {
  const out = new Set();
  if (!Array.isArray(history) || !history.length) return out;
  for (const m of history.slice(-8)) {
    if (!m) continue;
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    for (const call of calls) {
      const name = String(call?.function?.name || call?.name || '').toLowerCase();
      if (!name) continue;
      if (name.startsWith('web_')) out.add('web');
      else if (/^(?:pptx|docx|xlsx|pdf|document)_/.test(name)) { out.add('documents'); out.add('files'); }
      else if (name.startsWith('browser_') || name === 'url_open') { out.add('browser'); out.add('apps'); }
      else if (name.startsWith('app_') || name.startsWith('windows_')) { out.add('apps'); out.add('windows'); }
      else if (name.startsWith('workspace_') || name.startsWith('fs_')) out.add('files');
      else if (name.startsWith('telegram_') || name.startsWith('messenger_')) out.add('hands');
      else if (name.startsWith('mail_')) out.add('mail');
    }
    const text = typeof m.content === 'string' ? m.content : '';
    if (text && /https?:\/\//i.test(text)) { out.add('web'); out.add('browser'); out.add('apps'); }
    if (text && /\.(?:pptx|docx|xlsx|pdf)\b/i.test(text)) { out.add('documents'); out.add('files'); }
  }
  return out;
}

// Компактная безопасная сводка последних ходов для LLM-классификатора (без сырого текста страниц/файлов).
function summarizeHistoryForClassifier(history) {
  if (!Array.isArray(history) || !history.length) return '';
  const lines = [];
  for (const m of history.slice(-6)) {
    if (!m) continue;
    if (m.role === 'user' && typeof m.content === 'string' && !m.fromTool) {
      lines.push(`user: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 120)}`);
    } else if (m.role === 'assistant') {
      const toolNames = Array.isArray(m.tool_calls)
        ? m.tool_calls.map((c) => c?.function?.name || c?.name).filter(Boolean).slice(0, 4)
        : [];
      const hasLinks = typeof m.content === 'string' && /https?:\/\//i.test(m.content);
      if (toolNames.length) lines.push(`assistant_tools: [${toolNames.join(', ')}]`);
      else if (hasLinks) lines.push('assistant: [содержит список ссылок]');
    }
  }
  return lines.slice(-4).join('\n').slice(0, 420);
}

function stripPunct(s) {
  return String(s || '').trim().replace(/^[«»"'(]+|[«»"')]+$/g, '').replace(/[.!?,;:]+$/g, '').trim();
}

function splitListTargets(raw) {
  return String(raw || '')
    .split(/\s*(?:,|\s+и\s+|\s+а\s+также\s+|\s+плюс\s+|\s+затем\s+|\s+а\s+потом\s+|\s+потом\s+)\s*/iu)
    .map((part) => stripPunct(part)
      .replace(/^(?:сначала|затем|потом|открой|запусти|включи|выведи)\s+/iu, '')
      .replace(/^(?:окно|окна|программу|приложение)\s+/iu, '')
      .replace(/\s+на\s+экран$/iu, '')
      .trim())
    .filter(Boolean);
}

function isNoxName(name) {
  const n = String(name || '').trim().toLowerCase().replace(/ё/g, 'е');
  return /^(?:nox|нокс|джарвис|jarvis|сво[её]\s+окно|себя)$/.test(n);
}

function resolveAppStep(rawTarget, ctx = {}) {
  const cleaned = normalizeSafeBuiltInText(stripPunct(rawTarget).toLowerCase().replace(/ё/g, 'е'));
  if (!cleaned) return null;

  // 1) Браузер по умолчанию
  if (BROWSER_WORDS.has(cleaned)) {
    return { title: 'открыть браузер', step: { tool: 'app_open', args: { name: 'браузер' } } };
  }
  // 2) Известный сайт
  const siteKey = cleaned.replace(/^сайт\s+/, '');
  if (SITES[siteKey]) {
    return { title: `открыть ${siteKey}`, step: { tool: 'url_open', args: { url: SITES[siteKey] } } };
  }
  // 3) Известная встроенная программа
  if (PROGRAMS[cleaned]) {
    return { title: `открыть ${cleaned}`, step: { tool: 'app_open', args: { name: PROGRAMS[cleaned] } } };
  }
  // 4) Канонический псевдоним + поиск в AppInventory (только целые слова / канонические имена, без угадывания чужих программ)
  const inventory = ctx.appInventory;
  if (inventory && typeof inventory.find === 'function') {
    const queryNames = new Set([cleaned]);
    for (const [canon, aliases] of Object.entries(APP_ALIASES)) {
      if (canon === cleaned || aliases.includes(cleaned)) {
        queryNames.add(canon);
        for (const a of aliases) queryNames.add(a);
      }
    }
    const matchedPaths = new Set();
    for (const q of queryNames) {
      const hits = inventory.find(q) || [];
      for (const entry of hits) {
        if (!entry || !entry.name || !/\.exe$/i.test(entry.path || '')) continue;
        const entryName = entry.name.toLowerCase().replace(/ё/g, 'е').trim();
        const exact = entryName === q;
        const wordPrefix = q.length >= 4 && entryName.startsWith(`${q} `) && (entryName.includes('desktop') || queryNames.has(q));
        if (exact || wordPrefix) {
          matchedPaths.add(entry.path);
        }
      }
    }
    if (matchedPaths.size === 1) {
      const exePath = [...matchedPaths][0];
      return { title: `открыть ${rawTarget.trim()}`, step: { tool: 'app_open', args: { name: exePath } } };
    }
  }
  // 5) Встроенные браузеры по имени
  if (/^(?:chrome|хром|google chrome|firefox|файрфокс|edge|эдж|msedge|librewolf|либревольф|opera|опера|brave|брейв|yandex|яндекс браузер)$/i.test(cleaned)) {
    return { title: `открыть ${rawTarget.trim()}`, step: { tool: 'app_open', args: { name: cleaned } } };
  }
  return null;
}

// Проверяет, не запрещают ли выделенные пользователем ограничения сам запланированный FAST-шаг.
function constraintsBlockPlan(constraints, steps) {
  if (!Array.isArray(constraints) || !constraints.length) return false;
  const joined = constraints.join(' ').toLowerCase();
  for (const s of Array.isArray(steps) ? steps : []) {
    if (s.tool === 'windows_close_all' && /закрыва|не\s+закры/i.test(joined)) return true;
    if (s.tool === 'windows_minimize_all' && /сворачива|не\s+сверн/i.test(joined)) return true;
    if (s.tool === 'volume_set' && /(?:звук|громкост)\S*\s+не\s+трог/i.test(joined)) return true;
    if (s.tool === 'screen_brightness' && /яркост\S*\s+не\s+трог/i.test(joined)) return true;
    if (s.tool === 'url_open' && /без\s+перехода|не\s+переход|на\s+сайт/i.test(joined)) return true;
  }
  return false;
}

function makeFastPlan(title, steps, extra = {}) {
  return {
    kind: 'command',
    isSequence: steps.length > 1,
    source: 'router-fast',
    title,
    name: title,
    ownerCommand: false,
    parts: steps.map((step) => ({ title, source: 'router-fast', steps: [step] })),
    steps,
    notes: [],
    ...extra,
  };
}

function tryNaturalFastPlan(phrase, ctx = {}) {
  const raw = String(phrase || '').trim();
  if (!raw || raw.length > 220) return null;
  const parsed = parseUtteranceClauses(raw);
  if (parsed.isPureQuote || parsed.isMetaQuote) return null;
  const positive = parsed.positiveText;
  if (!positive || positive.length > 180) return null;
  if (positive.includes('?') || hasGuardBlock(positive) || QUESTION_START_RE.test(positive) || NEGATION_ACTION_RE.test(positive)) {
    return null;
  }
  if (NON_LOCAL_INTENT_RE.test(positive)) return null;

  const normPos = normalizeSafeBuiltInText(positive);

  // 1) Естественные перефразировки открытия браузера (включая опечатки и обратный порядок «браузер открой»).
  if (OPEN_BROWSER_NATURAL_RE.test(normPos)) {
    const steps = [{ tool: 'app_open', args: { name: 'браузер' } }];
    if (!constraintsBlockPlan(parsed.constraints, steps)) return makeFastPlan('открыть браузер', steps);
  }

  // 2) «Оставь только окно Nox» / «Прибери окошки, оставь только Nox» / «Остальные окна сверни».
  if (KEEP_ONLY_NOX_RE.test(normPos)) {
    const steps = [{ tool: 'windows_minimize_all', args: {} }];
    if (!constraintsBlockPlan(parsed.constraints, steps)) return makeFastPlan('оставить только окно Nox', steps);
  }

  // 3) «Закрой окна, кроме Telegram» → windows_close_all { except } (T2: всегда через подтверждение политики!).
  const closeExcept = CLOSE_EXCEPT_RE.exec(normPos);
  if (closeExcept) {
    const except = splitListTargets(closeExcept[1]).filter((t) => !isNoxName(t));
    if (except.length > 0) {
      const steps = [{ tool: 'windows_close_all', args: { except } }];
      if (!constraintsBlockPlan(parsed.constraints, steps)) {
        return makeFastPlan(`закрыть окна, кроме ${except.join(', ')}`, steps, { requiresApprovalHint: true });
      }
    }
  }

  // 4) «Сверни всё, кроме Telegram» или «Оставь только Telegram».
  const minExcept = MINIMIZE_EXCEPT_RE.exec(normPos) || KEEP_ONLY_OTHER_RE.exec(normPos);
  if (minExcept) {
    const targets = splitListTargets(minExcept[1]);
    if (targets.length > 0) {
      const except = targets.filter((t) => !isNoxName(t));
      const args = except.length > 0 ? { except } : {};
      const steps = [{ tool: 'windows_minimize_all', args }];
      const title = except.length ? `свернуть всё, кроме ${except.join(', ')}` : 'оставить только окно Nox';
      if (!constraintsBlockPlan(parsed.constraints, steps)) return makeFastPlan(title, steps);
    }
  }

  // 5) Абсолютная громкость («Приглуши звук до 17», «Убавь звук до нуля»).
  const volAbs = NATURAL_VOLUME_ABS_RE.exec(normPos);
  if (volAbs) {
    const rawNum = volAbs[1].toLowerCase().replace(/ё/g, 'е');
    const percent = /^\d+$/.test(rawNum) ? Number(rawNum) : SMALL_NUM_WORDS[rawNum];
    if (Number.isInteger(percent) && percent >= 0 && percent <= 100) {
      const steps = [{ tool: 'volume_set', args: { percent } }];
      if (!constraintsBlockPlan(parsed.constraints, steps)) return makeFastPlan(`громкость ${percent}`, steps);
    }
  }

  // 6) Абсолютная яркость («Выстави яроксть 30%»).
  const brightAbs = NATURAL_BRIGHTNESS_ABS_RE.exec(normPos);
  if (brightAbs) {
    const rawNum = brightAbs[1].toLowerCase().replace(/ё/g, 'е');
    const percent = /^\d+$/.test(rawNum) ? Number(rawNum) : SMALL_NUM_WORDS[rawNum];
    if (Number.isInteger(percent) && percent >= 0 && percent <= 100) {
      const steps = [{ tool: 'screen_brightness', args: { percent } }];
      if (!constraintsBlockPlan(parsed.constraints, steps)) return makeFastPlan(`яркость ${percent}`, steps);
    }
  }

  // 7) Пауза плеера с отделёнными оговорками («Поставь плеер на паузу, вкладки не трогай»).
  if (NATURAL_MEDIA_PAUSE_RE.test(normPos)) {
    const steps = [{ tool: 'media_control', args: { action: 'pause' } }];
    if (!constraintsBlockPlan(parsed.constraints, steps)) return makeFastPlan('пауза плеера', steps);
  }

  // 8) Одиночное или последовательное открытие известных программ («Сначала открой Блокнот, затем Калькулятор», «Открай блокнот», «Выведи калькулятор на экран»).
  const multiOpen = MULTI_OPEN_RE.exec(normPos);
  if (multiOpen && !isMusicRequest(normPos) && !isResumeMusicRequest(normPos)) {
    const rawList = multiOpen[2];
    const items = splitListTargets(rawList);
    if (items.length >= 1 && items.length <= 4) {
      const resolved = items.map((item) => resolveAppStep(item, ctx));
      if (resolved.every(Boolean)) {
        const steps = resolved.map((r) => r.step);
        if (!constraintsBlockPlan(parsed.constraints, steps)) {
          const title = resolved.length === 1 ? resolved[0].title : `открыть: ${items.join(', ')}`;
          return {
            kind: 'command',
            isSequence: steps.length > 1,
            source: 'router-fast',
            title,
            name: title,
            ownerCommand: false,
            parts: resolved.map((r) => ({ title: r.title, source: 'router-fast', steps: [r.step] })),
            steps,
            notes: [],
          };
        }
      }
    }
  }

  return null;
}

// Чисто синхронная семантическая оценка маршрута (без запуска localPlan).
// Уверенность калибрована так, чтобы однозначные маршруты не вызывали LLM-классификатор,
// а пограничные / незнакомые / условные формулировки (< 0.65) действительно попадали в него.
function classifyIntent(phrase, { forceAgentMode = false, hasFiles = false, history = [] } = {}) {
  const text = String(phrase || '').trim();
  const parsed = parseUtteranceClauses(text);
  const positive = parsed.positiveText;
  const normPos = normalizeSafeBuiltInText(positive);
  const constraints = parsed.constraints;

  const isQuestion = positive.includes('?') || QUESTION_START_RE.test(positive);
  const isQuote = parsed.isPureQuote || parsed.isMetaQuote;
  const hasProhibition = constraints.length > 0;
  const isPureNegation = hasProhibition && !positive;

  // Группы возможностей извлекаем СТРОГО из положительной части (без цитат-данных и без запретов!).
  const caps = inferCapabilitiesFromText(normPos);
  // Нормализация встроенных имён в положительной части также не должна ошибочно включать `hands` от «на экран» при запуске известного приложения.
  if (caps.has('apps') && caps.has('hands') && /\bна\s+экран/iu.test(normPos) && !/(?:клик|нажм|введи|скрин|посмотри|телеграм|telegram|друг|сообщени)/iu.test(normPos)) {
    caps.delete('hands');
  }

  const signals = {
    isQuestion,
    isQuote,
    isNegation: isPureNegation,
    hasProhibition,
    isMultiStep: false,
    hasFiles: Boolean(hasFiles),
    forceAgent: Boolean(forceAgentMode),
    constraints,
  };

  if (forceAgentMode) {
    return {
      route: 'AGENT',
      confidence: 1.0,
      reason: 'manual_agent_mode',
      capabilityGroups: [...caps],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 0) Жёсткие предохранители безопасности (никогда не ослабляются классификатором):
  // чистая цитата / метаречь о цитате, чистый запрет без положительного действия.
  if (isQuote && !CLEAR_ACTION_VERB_RE.test(normPos.replace(/(?:объясни|поясни|разбери|переведи|покажи)/giu, ''))) {
    return {
      route: 'CHAT',
      confidence: 0.95,
      reason: 'quote_or_meta',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }
  if (isPureNegation) {
    return {
      route: 'CHAT',
      confidence: 0.94,
      reason: 'negated_action',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  const needsFreshness = FRESHNESS_OVERRIDE_RE.test(positive);

  // 0б) Объяснительный / понятийный вопрос («Как закрыть…?», «Почему в редакторе две копии…?», «Можно ли просмотреть заметку без запуска?»)
  // определяется ДО подбора инструментов, чтобы упоминание «окна» или «документа» в вопросе не превращало его в AGENT.
  if (isQuestion && EXPLANATORY_QUESTION_RE.test(positive) && !needsFreshness && !SEARCH_RE.test(positive) && !AGENT_MULTI_OR_ACTION_RE.test(positive)) {
    return {
      route: 'CHAT',
      confidence: 0.93,
      reason: /^(?:как\s+(?:открыть|закрыть|свернуть|включить|выключить|сказать|перевести)|что\s+означает|почему\s+команда)/iu.test(positive)
        ? 'how_to_question'
        : 'explanatory_question',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 0в) Локальная обработка данных прямо из запроса (алфавитный порядок слов) или текстовый план при явном запрете изменений.
  if (!needsFreshness && INLINE_DATA_OP_RE.test(positive) && !caps.has('files') && !caps.has('documents')) {
    return {
      route: 'CHAT',
      confidence: 0.92,
      reason: 'inline_data_task',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }
  if (hasProhibition && TEXT_PLAN_ONLY_RE.test(positive) && !needsFreshness && !ARTIFACT_FORMAT_RE.test(positive)
      && constraints.some((c) => /ничего\s+не\s+меня|никаких\s+изменений|без\s+изменений/iu.test(c))) {
    return {
      route: 'CHAT',
      confidence: 0.92,
      reason: 'plan_without_changes',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  const recentCaps = inferRecentHistoryCapabilities(history);

  // 1) ARTIFACT: создание или правка документа/презентации/таблицы/PDF (формат ищется по всей положительной части).
  const isArtifactCreation = ARTIFACT_RE.test(normPos) || (ARTIFACT_FORMAT_RE.test(normPos) && ARTIFACT_CREATE_CUE_RE.test(normPos));
  if ((isArtifactCreation || (recentCaps.has('documents') && ARTIFACT_FOLLOWUP_RE.test(normPos))) && !isQuestion) {
    const groups = new Set(['documents', 'files', 'web', ...caps]);
    return {
      route: 'ARTIFACT',
      confidence: 0.92,
      reason: isArtifactCreation ? 'artifact_creation' : 'artifact_followup',
      capabilityGroups: [...groups],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: true,
      constraints,
      signals,
    };
  }

  // 1б) Контекстное открытие по порядковому номеру или ссылке из предыдущего ответа («Открой вторую — только её»).
  if (!isQuestion && OPEN_REFERENT_RE.test(normPos) && (recentCaps.has('web') || recentCaps.has('browser') || recentCaps.has('apps'))) {
    const groups = new Set(['apps', 'browser', 'web', 'memory', ...recentCaps]);
    return {
      route: 'AGENT',
      confidence: 0.88,
      reason: 'followup_open_referent',
      capabilityGroups: [...groups],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 2) Многошаговые и смешанные задачи или прямое агентное действие.
  const hasConjunction = /(?:,|\s+и\s+|\s+а\s+потом\s+|\s+затем\s+|\s+после\s+этого\s+)/iu.test(normPos);
  const actionVerbMatches = normPos.match(/(?:^|[\s,])(?:открой|запусти|покажи|найди|напиши|отправь|закрой|сверни|проверь|создай|сделай|установи|скачай|заполни|нажми|введи|сохрани)(?=$|[\s,])/giu) || [];
  const multiStep = hasConjunction && actionVerbMatches.length >= 2 && (NON_LOCAL_INTENT_RE.test(normPos) || AGENT_MULTI_OR_ACTION_RE.test(normPos) || caps.size >= 2);
  signals.isMultiStep = multiStep;

  if (multiStep || (AGENT_MULTI_OR_ACTION_RE.test(normPos) && !isQuestion)) {
    const groups = new Set(caps);
    if (/новост|найди|поищи|информац/iu.test(normPos)) groups.add('web');
    if (/браузер|сайт|ссылк/iu.test(normPos)) groups.add('apps');
    if (/телеграм|telegram|друг|сообщени|нажми|клик|экран/iu.test(normPos)) {
      groups.add('hands');
      groups.add('windows');
      groups.add('memory');
    }
    return {
      route: 'AGENT',
      confidence: 0.9,
      reason: multiStep ? 'multi_step_task' : 'agent_action',
      capabilityGroups: [...groups],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: multiStep,
      constraints,
      signals,
    };
  }

  // Если приложены файлы — нужен доступ к файлам/документам.
  if (hasFiles) {
    const groups = new Set(['documents', 'files', ...caps]);
    return {
      route: 'AGENT',
      confidence: 0.86,
      reason: 'attached_files',
      capabilityGroups: [...groups],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 3) SEARCH: актуальные факты, новости, текущий график/расписание, люди, города, сравнения.
  if (SEARCH_RE.test(positive) || SEARCH_PROPER_ENTITY_RE.test(positive)) {
    return {
      route: 'SEARCH',
      confidence: 0.9,
      reason: 'fresh_info_or_lookup',
      capabilityGroups: ['web'],
      compactPrompt: true,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 4) Очевидный чистый CHAT (базовые знания, код, объяснение, приветствие) без запроса свежести и инструментов.
  const nonChatCaps = [...caps].filter((c) => c !== 'code' || /проект|репозитор|тест|git|npm|файл/iu.test(normPos));
  if (!needsFreshness && PURE_CHAT_KNOWLEDGE_RE.test(positive) && nonChatCaps.length === 0 && !hasProhibition) {
    return {
      route: 'CHAT',
      confidence: 0.93,
      reason: 'pure_chat_knowledge',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 5) Нет совпавших групп возможностей и нет запроса свежести.
  if (nonChatCaps.length === 0 && !needsFreshness) {
    const lastTurnUsedTools = Array.isArray(history)
      && history.slice(-8).some((m) => m && Array.isArray(m.tool_calls) && m.tool_calls.length > 0);
    if (lastTurnUsedTools) {
      const inherited = new Set(['memory', ...recentCaps]);
      if (/фото|картинк|изображен|иллюстрац/iu.test(normPos)) inherited.add('web');
      return {
        route: 'AGENT',
        confidence: 0.58,
        reason: 'followup_after_tools',
        capabilityGroups: [...inherited],
        compactPrompt: false,
        allowDynamicDiscovery: true,
        escalateToSmart: false,
        constraints,
        signals,
      };
    }

    // Незнакомая/условная/действенная формулировка без словарных маркеров → зона неоднозначности (< 0.65)!
    // Классификатор получит шанс гибко определить маршрут; при его отсутствии безопасный fallback AGENT + discovery + clarify.
    const looksUnfamiliarAction = UNFAMILIAR_ACTION_CUE_RE.test(normPos)
      || (hasProhibition && positive.split(/\s+/).length >= 3);
    if (looksUnfamiliarAction) {
      const safeGroups = new Set(['memory']);
      if (/(?:редактор|программ|приложен|утилит|инструмент|ход)/iu.test(normPos)) safeGroups.add('apps');
      if (/(?:реестр|копи|резервн|конфиг|полк|архив|отметк|оригинал|запис|образц)/iu.test(normPos)) safeGroups.add('files');
      if (/(?:индикатор|окн|экран|панел)/iu.test(normPos)) safeGroups.add('windows');
      return {
        route: 'AGENT',
        confidence: 0.48,
        reason: 'ambiguous_unfamiliar_action',
        capabilityGroups: [...safeGroups],
        compactPrompt: false,
        allowDynamicDiscovery: true,
        escalateToSmart: false,
        constraints,
        signals,
      };
    }

    // Простой разговорный обмен или общий вопрос знаний без императива — чистый CHAT без лишнего вызова классификатора.
    return {
      route: 'CHAT',
      confidence: 0.82,
      reason: 'conversational_default',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 6) Свежие сведения по запросу (например «свежая документация React 19»).
  if (needsFreshness && nonChatCaps.every((c) => c === 'web' || c === 'code')) {
    return {
      route: 'SEARCH',
      confidence: 0.84,
      reason: 'freshness_requested',
      capabilityGroups: ['web'],
      compactPrompt: true,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      constraints,
      signals,
    };
  }

  // 7) Прочие запросы с маркерами инструментов → AGENT; уверенность зависит от наличия явного глагола действия.
  const hasClearVerb = CLEAR_ACTION_VERB_RE.test(normPos);
  const weakOrAmbiguous = !hasClearVerb || isQuestion;
  return {
    route: 'AGENT',
    confidence: weakOrAmbiguous ? 0.56 : 0.78,
    reason: weakOrAmbiguous ? 'ambiguous_capability_signal' : 'capability_matched',
    capabilityGroups: [...caps],
    compactPrompt: false,
    allowDynamicDiscovery: true,
    escalateToSmart: false,
    constraints,
    signals,
  };
}

// Компактный LLM-классификатор для пограничных/неоднозначных запросов (confidence < 0.65).
// Никогда не возвращает FAST, не расширяет права политики и строго ограничен 90 токенами,
// 0 инструментами и таймаутом (первоначальная гипотеза — 2000 мс).
async function classifyRouteWithBrain(text, { brain, history = [], constraints = [], signal, timeoutMs = 2000 } = {}) {
  if (!brain || typeof brain.chat !== 'function') return null;
  const controller = new AbortController();
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) { clearTimeout(timer); return null; }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  try {
    const historyNote = summarizeHistoryForClassifier(history);
    const constraintNote = Array.isArray(constraints) && constraints.length
      ? `\nЯвные ограничения пользователя: ${constraints.join('; ').slice(0, 200)}`
      : '';
    const userPayload = historyNote
      ? `Контекст последних реплик:\n${historyNote}\n\nТекущий запрос: ${String(text || '').slice(0, 500)}${constraintNote}`
      : `${String(text || '').slice(0, 500)}${constraintNote}`;

    const chatPromise = Promise.resolve().then(() => brain.chat({
      tier: 'fast',
      thinking: 'low',
      maxTokens: 80,
      purpose: 'route_classify',
      signal: controller.signal,
      messages: [
        {
          role: 'system',
          content: 'Классифицируй запрос пользователя. Верни только JSON без markdown: {"route":"CHAT|SEARCH|AGENT|ARTIFACT","capabilities":["web","windows","apps","media","hands","browser","documents","files","code","terminal","mail","schedule","memory","commands","mcp"],"needsClarification":false}. Вопросы знаний/объяснения/метаречь о цитатах/локальный план без действий = CHAT; актуальные факты/новости/расписания = SEARCH; создание pptx/docx/xlsx/pdf = ARTIFACT; действия на ПК, чтение состояния, условные или незнакомые задачи = AGENT. Никогда не возвращай FAST.',
        },
        { role: 'user', content: userPayload },
      ],
    }));
    // Не даём необработанному отклонению повиснуть, если таймер сработал раньше.
    chatPromise.catch(() => {});
    const res = await Promise.race([chatPromise, timeoutPromise]);
    if (!res || controller.signal.aborted) return null;
    const raw = String((res && res.content) || '').trim();
    const match = /\{[\s\S]*\}/.exec(raw);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const route = String(parsed.route || '').toUpperCase();
    if (!['CHAT', 'SEARCH', 'AGENT', 'ARTIFACT'].includes(route)) return null;
    const capabilities = Array.isArray(parsed.capabilities)
      ? [...new Set(parsed.capabilities.map((c) => String(c || '').toLowerCase()).filter((c) => GROUP_IDS.has(c)))].slice(0, 6)
      : [];
    return {
      route,
      capabilities,
      ...(parsed.needsClarification === true ? { needsClarification: true } : {}),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

// Единая точка входа маршрутизатора хода.
async function routeTurn(phrase, ctx = {}) {
  const text = String(phrase || '').trim();
  const forceAgentMode = Boolean(ctx.forceAgentMode);
  const hasFiles = Boolean(ctx.hasFiles);
  const parsed = parseUtteranceClauses(text);

  // 1) Сначала проверяем FAST (только если не приложены файлы, не включён ручной Agent Mode
  //    и фраза не заблокирована жёсткими предохранителями чистой цитаты/отрицания/вопроса).
  const blockedFromFast = parsed.isPureQuote
    || parsed.isMetaQuote
    || !parsed.positiveText
    || parsed.positiveText.includes('?')
    || hasGuardBlock(parsed.positiveText)
    || QUESTION_START_RE.test(parsed.positiveText);

  if (!hasFiles && !forceAgentMode && text && !blockedFromFast) {
    // Legacy offline parser запускаем на чистой фразе (если нет запретов, которые legacy-парсер не умеет отделять).
    if (parsed.constraints.length === 0) {
      const legacyLocal = await resolveLocalTurnAsync(text, ctx);
      if (legacyLocal) {
        return {
          route: 'FAST',
          confidence: 0.98,
          reason: legacyLocal.source || 'local',
          capabilityGroups: [],
          localPlan: legacyLocal,
          requiresApprovalHint: false,
          compactPrompt: true,
          allowDynamicDiscovery: false,
          escalateToSmart: false,
          constraints: [],
          classifier: { called: false, triggerReason: null, ms: 0, fromRoute: 'FAST', toRoute: 'FAST', fallbackReason: null },
          signals: { isQuestion: false, isQuote: false, isNegation: false, hasProhibition: false, isMultiStep: false, hasFiles: false, forceAgent: false, constraints: [] },
        };
      }
    }
    const naturalFast = tryNaturalFastPlan(text, ctx);
    if (naturalFast) {
      return {
        route: 'FAST',
        confidence: 0.94,
        reason: naturalFast.source,
        capabilityGroups: [],
        localPlan: naturalFast,
        requiresApprovalHint: Boolean(naturalFast.requiresApprovalHint),
        compactPrompt: true,
        allowDynamicDiscovery: false,
        escalateToSmart: false,
        constraints: parsed.constraints,
        classifier: { called: false, triggerReason: null, ms: 0, fromRoute: 'FAST', toRoute: 'FAST', fallbackReason: null },
        signals: {
          isQuestion: false,
          isQuote: false,
          isNegation: false,
          hasProhibition: parsed.constraints.length > 0,
          isMultiStep: false,
          hasFiles: false,
          forceAgent: false,
          constraints: parsed.constraints,
        },
      };
    }
  }

  // 2) Семантическая классификация маршрута CHAT / SEARCH / AGENT / ARTIFACT.
  const decision = classifyIntent(text, {
    forceAgentMode,
    hasFiles,
    history: ctx.history,
  });

  // 3) При реальной неоднозначности (confidence < 0.65) подключаем компактный LLM-классификатор.
  // Жёсткие охранные ветки (quote_or_meta, negated_action) имеют confidence >= 0.94 и сюда не попадают.
  if (decision.confidence < CLASSIFIER_THRESHOLD && ctx.classifierBrain) {
    const started = Date.now();
    const refined = await classifyRouteWithBrain(text, {
      brain: ctx.classifierBrain,
      history: ctx.history,
      constraints: decision.constraints,
      signal: ctx.signal,
      timeoutMs: ctx.classifierTimeoutMs || 2000,
    });
    const classifierMs = Date.now() - started;
    if (refined) {
      const nextCaps = refined.capabilities.length ? refined.capabilities : decision.capabilityGroups;
      return {
        ...decision,
        route: refined.route,
        confidence: 0.78,
        reason: `llm_refined:${decision.reason}`,
        capabilityGroups: refined.route === 'CHAT' ? [] : nextCaps,
        compactPrompt: refined.route === 'CHAT' || refined.route === 'SEARCH',
        allowDynamicDiscovery: refined.route !== 'CHAT' || decision.allowDynamicDiscovery,
        localPlan: null,
        requiresApprovalHint: false,
        needsClarification: refined.needsClarification,
        classifier: {
          called: true,
          triggerReason: decision.reason,
          ms: classifierMs,
          fromRoute: decision.route,
          toRoute: refined.route,
          fallbackReason: null,
          needsClarification: refined.needsClarification,
        },
      };
    }
    return {
      ...decision,
      localPlan: null,
      requiresApprovalHint: false,
      classifier: {
        called: true,
        triggerReason: decision.reason,
        ms: classifierMs,
        fromRoute: decision.route,
        toRoute: decision.route,
        fallbackReason: 'classifier_null_or_timeout',
      },
    };
  }

  return {
    ...decision,
    localPlan: null,
    requiresApprovalHint: false,
    classifier: {
      called: false,
      triggerReason: decision.confidence < CLASSIFIER_THRESHOLD ? 'no_classifier_brain' : null,
      ms: 0,
      fromRoute: decision.route,
      toRoute: decision.route,
      fallbackReason: null,
    },
  };
}

module.exports = {
  ROUTES,
  CLASSIFIER_THRESHOLD,
  routeTurn,
  classifyIntent,
  tryNaturalFastPlan,
  classifyRouteWithBrain,
  summarizeHistoryForClassifier,
  resolveAppStep,
  splitListTargets,
};
