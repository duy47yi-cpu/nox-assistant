'use strict';

// Nox Intelligence Router: единый вход для маршрутизации FAST / CHAT / SEARCH / AGENT / ARTIFACT.
// Комбинирует детерминированные предохранители (вопрос/цитата/отрицание), естественный разбор быстрых
// действий Windows, семантическую классификацию намерения, контекст диалога и опциональный
// компактный LLM-фолбэк при низкой уверенности.

const { resolveLocalTurnAsync } = require('../shortcuts/scenarios');
const { hasGuardBlock, normalizePhrase, SITES, PROGRAMS } = require('../shortcuts/offline');
const { isMusicRequest, isResumeMusicRequest } = require('../music/intent');
const { inferCapabilitiesFromText } = require('../tools/discovery');

const ROUTES = Object.freeze(['FAST', 'CHAT', 'SEARCH', 'AGENT', 'ARTIFACT']);

// Вопросы, объяснения, цитаты и отрицания: НЕ путать с локальной командой!
const QUESTION_START_RE = /^\s*(?:(?:эй|привет|слушай)[\s,!]+)?(?:(?:джарвис|нокс)[\s,!]+)?(?:как\s+(?:работает|устроен|открыть|закрыть|свернуть|включить|выключить|настроить|сделать|создать|сказать|перевести|называется|использовать|пользоваться)|что\s+такое|что\s+значит|что\s+означает|в\s+ч[её]м\s+разниц|объясни|поясни|расскажи(?:\s+(?:про|о|мне))?|почему|зачем|можно\s+ли|есть\s+ли|подскажи\s+как|приведи\s+пример|переведи)/iu;
const NEGATION_ACTION_RE = /(?:^|[\s,.;:!?])(?:не\s+(?:открывай|открыть|запускай|запусти|закрывай|закрой|сворачивай|сверни|включай|включи|ставь|выключай|удаляй|пиши|отправляй|трогай|делай)|не\s+надо|не\s+нужно|отставить|не\s+стоит)(?=$|[\s,.;:!?])/iu;
const QUOTE_META_RE = /["«»„“]/;
const WRAPPED_QUOTE_RE = /^\s*["«„“][\s\S]+["»”]\s*[.!?]*$/;

// Естественные синонимы открытия браузера (включая опечатки и разговорные формулировки).
const OPEN_BROWSER_NATURAL_RE = /^(?:(?:эй|привет|слушай)[\s,!]+)?(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:можешь\s+)?(?:откр[оа]й|открыть|открывай|открй|запуст[иь]|запустить|запускай|включ[иь]|включить|вруби|выведи|зайди\s+в|выйди\s+в)\s+(?:мне\s+|пожалуйста\s+)?(?:(?:мой|свой|обычный|стандартный|основной|привычный|системный|дефолтный)\s+)*(?:брауз[е]?р|браузер\s+по\s+умолчанию|интернет|интрнет|веб|веб-?браузер|инет)(?:[\s,]+пожалуйста)?[.!]*$/iu;

// «Оставь только окно Nox» / «оставь только нокс» / «сверни всё, оставь только Nox».
const KEEP_ONLY_NOX_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:(?:сверни|скрой|убери)\s+(?:вс[её]|все\s+окна)(?:[\s,]+и)?\s+)?оставь(?:те)?\s+(?:только|лишь)\s+(?:окно\s+)?(?:нокс|nox|джарвис[а]?|себя|сво[её]\s+окно)(?:[\s,]+пожалуйста)?[.!]*$/iu;

// «Сверни всё, кроме Telegram» / «убери все окна кроме браузера и Telegram».
const MINIMIZE_EXCEPT_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:сверни(?:те)?|свернуть|скрой(?:те)?|убери(?:те)?)\s+(?:вс[её]|все\s+окна|остальные\s+окна)(?:[\s,]+)?(?:кроме|за\s+исключением|оставив(?:\s+только)?)\s+(.+?)[.!]*$/iu;
const KEEP_ONLY_OTHER_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?оставь(?:те)?\s+(?:только|лишь)\s+(?:окн[оа]\s+)?(.+?)[.!]*$/iu;

// «Закрой окна, кроме Telegram» / «закрой все окна кроме браузера» (T2 — всегда с подтверждением!).
const CLOSE_EXCEPT_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(?:закрой(?:те)?|закрыть)\s+(?:вс[её]|все\s+окна|окна)(?:[\s,]+)?(?:кроме|за\s+исключением|оставив(?:\s+только)?)\s+(.+?)[.!]*$/iu;

// «Открой Telegram и браузер» / «запусти блокнот, телеграм и браузер» (разнесение глагола по частям).
const MULTI_OPEN_RE = /^(?:(?:джарвис|нокс)[\s,!]+)?(?:пожалуйста[\s,]+)?(открой|открыть|открывай|запусти|запустить|запускай|включи)\s+(.+?)[.!]*$/iu;

// Канонические псевдонимы популярных приложений Windows для нечёткого поиска в AppInventory.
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

const BROWSER_WORDS = new Set(['браузер', 'мой браузер', 'обычный браузер', 'стандартный браузер', 'интернет', 'browser']);

// Признаки не-локальных задач (чтобы составной запрос вроде «открой браузер, покажи новости и напиши другу» НЕ перехватывался как FAST).
const NON_LOCAL_INTENT_RE = /(?:новост|напиши\s+|отправь\s+|сообщени|письм|презентац|слайд|документ|таблиц|сравн|рейтинг|найди\s+информац|узнай|проверь\s+|объясни|расскажи|сделай\s+(?:отч[её]т|файл|презентац|документ|таблиц)|проанализ|поищи|посмотри\s+на\s+экран)/iu;

// Признаки маршрутов ARTIFACT, SEARCH, AGENT, CHAT.
const ARTIFACT_RE = /(?:(?:сделай|создай|подготовь|собери|сгенерируй|оформи|напиши)\s+(?:(?:мне|нам|из\s+этого|по\s+этому|по\s+этим\s+данным|на\s+основе\s+этого|отсюда)\s+){0,2}(?:презентац|слайд|документ|файл\s+(?:word|docx|excel|xlsx|pdf|pptx)|таблиц\S*\s+(?:в\s+)?(?:excel|xlsx|csv)|отч[её]т\s+в\s+(?:pdf|docx|word)|резюме\s+в\s+(?:pdf|docx)|pptx|docx|xlsx|pdf)|презентац\S*\s+(?:про|на\s+тему|о\s+|по\s+))/iu;
const ARTIFACT_FOLLOWUP_RE = /^(?:добавь|вставь|дополни|обнови|измени|переделай|исправь|убери)\s+(?:туда|в\s+не[её]|в\s+него|в\s+слайд|в\s+презентац|в\s+документ|в\s+файл|слайд|презентац|таблиц|документ|файл)/iu;
const OPEN_REFERENT_RE = /^(?:открой|открыть|покажи|перейди\s+(?:на|по))\s+(?:(?:эту|ту|перв\S+|втор\S+|трет\S+|четв[её]рт\S+|пят\S+|последн\S+)\s*){1,2}(?:ссылк\S*|вариант|сайт|страниц\S*|источник|результат|пункт)?[.!]*$/iu;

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
    if (text && /https?:\/\//i.test(text)) out.add('web');
    if (text && /\.(?:pptx|docx|xlsx|pdf)\b/i.test(text)) { out.add('documents'); out.add('files'); }
  }
  return out;
}

const SEARCH_RE = /(?:(?:кто|что|какой|какая|какие|сколько|где|когда)\s+(?:сейчас|сегодня|в\s+202\d|на\s+данный\s+момент|теперь|актуальн)|президент\s+[а-яёa-z]|премьер-?министр|губернатор|мэр\s+|найд[иь]\s+информац|поищи|погугли|свежи[ех]\s+новост|сегодняшни[ех]\s+новост|главны[ех]\s+новост|последни[ех]\s+новост|новости\s+(?:сегодня|за\s+сегодня|мира|россии|в\s+)|сравни\s+(?:топ|лучш|\d+|цен|магазин|модел|телефон|ноутбук|тариф|сервис)|топ-?\s*\d+|актуальн\S*\s+(?:цен|верси|данн|сведени|информац|новост|курс))/iu;
const SEARCH_PROPER_ENTITY_RE = /(?:[Рр]асскажи(?:те)?\s+(?:(?:мне|нам|кратко|подробнее|пожалуйста|вкратце)\s+){0,2}(?:про|об?)\s+(?:город[е]?\s+|стран[е]?\s+)?[А-ЯЁA-Z][а-яёa-z-]{2,}|[Ии]нформац\S*\s+(?:об?|про)\s+(?:город[е]?\s+|стран[е]?\s+)?[А-ЯЁA-Z][а-яёa-z-]{2,})/u;

// Очевидные базовые вопросы знаний/кода — идут прямо в чистый CHAT (0 инструментов), если не просят свежую документацию/поиск.
const PURE_CHAT_KNOWLEDGE_RE = /^(?:(?:привет|здравствуй|хай|добр\S+\s+(?:утро|день|вечер)|спасибо|благодарю|пока|ок|окей|ладно|понял)[\s!.,?]*$|(?:объясни|поясни|что\s+такое|как\s+работает|в\s+ч[её]м\s+разница|расскажи\s+простыми\s+словами|напиши\s+(?:функци|код|пример|стих|текст)|переведи|исправь\s+ошибки\s+в\s+тексте|реши\s+уравнение|посчитай)(?=$|[\s,.;:!?]))/iu;
const FRESHNESS_OVERRIDE_RE = /(?:сегодня|сейчас|2025|2026|2027|свеж|актуальн|последн\S+\s+верси|найди\s+в\s+интернет|проверь\s+в\s+сети|с\s+источник|ссылк)/iu;

const AGENT_MULTI_OR_ACTION_RE = /(?:напиши\s+(?:мо[её]му\s+|моему\s+)?(?:друг|коллег|мам|пап|жен|муж|в\s+телеграм|в\s+tg|в\s+whatsapp|в\s+почт|письм)|отправь\s+(?:сообщени|письм|файл)|зайди\s+на\s+|заполни\s+форм|нажми\s+|кликни\s+|посмотри\s+на\s+экран|сделай\s+на\s+экране|проверь\s+(?:почт|проект|тест|код|файл|логи)|запусти\s+тест|собери\s+проект|исправь\s+(?:баг|ошибку\s+в\s+коде|файл)|в\s+терминал|powershell|выполни\s+команд|установи\s+программ|скачай\s+)/iu;

function stripPunct(s) {
  return String(s || '').trim().replace(/^[«»"'(]+|[«»"')]+$/g, '').replace(/[.!?,;:]+$/g, '').trim();
}

function splitListTargets(raw) {
  return String(raw || '')
    .split(/\s*(?:,|\s+и\s+|\s+а\s+также\s+|\s+плюс\s+)\s*/iu)
    .map((part) => stripPunct(part).replace(/^(?:окно|окна|программу|приложение)\s+/iu, '').trim())
    .filter(Boolean);
}

function isNoxName(name) {
  const n = String(name || '').trim().toLowerCase().replace(/ё/g, 'е');
  return /^(?:nox|нокс|джарвис|jarvis|сво[её]\s+окно|себя)$/.test(n);
}

function resolveAppStep(rawTarget, ctx = {}) {
  const cleaned = stripPunct(rawTarget).toLowerCase().replace(/ё/g, 'е');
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
  // 4) Канонический псевдоним + поиск в AppInventory (только целые слова / канонические имена, без обрывков вроде "Stea")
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
        // Точное совпадение ИЛИ совпадение по первому целому слову (например, "telegram" → "telegram desktop").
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
  // 5) Встроенные браузеры по имени (chrome, firefox, edge, librewolf, opera, brave, yandex)
  if (/^(?:chrome|хром|google chrome|firefox|файрфокс|edge|эдж|msedge|librewolf|либревольф|opera|опера|brave|брейв|yandex|яндекс браузер)$/i.test(cleaned)) {
    return { title: `открыть ${rawTarget.trim()}`, step: { tool: 'app_open', args: { name: cleaned } } };
  }
  return null;
}

function tryNaturalFastPlan(phrase, ctx = {}) {
  const raw = String(phrase || '').trim();
  if (!raw || raw.length > 180) return null;
  if (raw.includes('?') || hasGuardBlock(raw) || QUESTION_START_RE.test(raw) || NEGATION_ACTION_RE.test(raw) || QUOTE_META_RE.test(raw)) {
    return null;
  }

  // Если во фразе есть явная не-локальная часть (новости, написать другу, презентация и т.п.), не перехватываем!
  if (NON_LOCAL_INTENT_RE.test(raw)) return null;

  // 1) Естественные перефразировки открытия браузера («запусти интернет», «открой мой обычный браузер»).
  if (OPEN_BROWSER_NATURAL_RE.test(raw)) {
    const steps = [{ tool: 'app_open', args: { name: 'браузер' } }];
    return {
      kind: 'command',
      isSequence: false,
      source: 'router-fast',
      title: 'открыть браузер',
      name: 'открыть браузер',
      ownerCommand: false,
      parts: [{ title: 'открыть браузер', source: 'router-fast', steps }],
      steps,
      notes: [],
    };
  }

  // 2) «Оставь только окно Nox» → свернуть остальные окна, сохранив Nox.
  if (KEEP_ONLY_NOX_RE.test(raw)) {
    const steps = [{ tool: 'windows_minimize_all', args: {} }];
    return {
      kind: 'command',
      isSequence: false,
      source: 'router-fast',
      title: 'оставить только окно Nox',
      name: 'оставить только окно Nox',
      ownerCommand: false,
      parts: [{ title: 'оставить только окно Nox', source: 'router-fast', steps }],
      steps,
      notes: [],
    };
  }

  // 3) «Закрой окна, кроме Telegram» → windows_close_all { except } (T2: всегда идёт через подтверждение политики!).
  const closeExcept = CLOSE_EXCEPT_RE.exec(raw);
  if (closeExcept) {
    const except = splitListTargets(closeExcept[1]).filter((t) => !isNoxName(t));
    if (except.length > 0) {
      const steps = [{ tool: 'windows_close_all', args: { except } }];
      const title = `закрыть окна, кроме ${except.join(', ')}`;
      return {
        kind: 'command',
        isSequence: false,
        source: 'router-fast',
        title,
        name: title,
        ownerCommand: false,
        parts: [{ title, source: 'router-fast', steps }],
        steps,
        notes: [],
        requiresApprovalHint: true,
      };
    }
  }

  // 4) «Сверни всё, кроме Telegram» или «Оставь только Telegram».
  const minExcept = MINIMIZE_EXCEPT_RE.exec(raw) || KEEP_ONLY_OTHER_RE.exec(raw);
  if (minExcept) {
    const targets = splitListTargets(minExcept[1]);
    if (targets.length > 0) {
      const except = targets.filter((t) => !isNoxName(t));
      const args = except.length > 0 ? { except } : {};
      const steps = [{ tool: 'windows_minimize_all', args }];
      const title = except.length ? `свернуть всё, кроме ${except.join(', ')}` : 'оставить только окно Nox';
      return {
        kind: 'command',
        isSequence: false,
        source: 'router-fast',
        title,
        name: title,
        ownerCommand: false,
        parts: [{ title, source: 'router-fast', steps }],
        steps,
        notes: [],
      };
    }
  }

  // 5) Составное или одиночное «Открой Telegram и браузер» / «Запусти телеграм» с разнесением глагола.
  const multiOpen = MULTI_OPEN_RE.exec(raw);
  if (multiOpen && !isMusicRequest(raw) && !isResumeMusicRequest(raw)) {
    const rawList = multiOpen[2];
    const items = splitListTargets(rawList);
    if (items.length >= 1 && items.length <= 4) {
      const resolved = items.map((item) => resolveAppStep(item, ctx));
      if (resolved.every(Boolean)) {
        const steps = resolved.map((r) => r.step);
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

  return null;
}

// Чисто синхронная семантическая оценка маршрута (без запуска localPlan).
function classifyIntent(phrase, { forceAgentMode = false, hasFiles = false, history = [] } = {}) {
  const text = String(phrase || '').trim();
  const isQuestion = text.includes('?') || QUESTION_START_RE.test(text);
  const isQuote = WRAPPED_QUOTE_RE.test(text)
    || (QUOTE_META_RE.test(text) && /(?:как\s+сказать|что\s+значит|что\s+означает|пример|переведи|цитат|фраз)/iu.test(text));
  const isNegation = NEGATION_ACTION_RE.test(text);
  const caps = inferCapabilitiesFromText(text);
  const signals = {
    isQuestion,
    isQuote,
    isNegation,
    isMultiStep: false,
    hasFiles: Boolean(hasFiles),
    forceAgent: Boolean(forceAgentMode),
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
      signals,
    };
  }

  // Явная цитата, прямое отрицание действия или вопрос-объяснение про команду («как открыть браузер?») → CHAT (0 инструментов).
  if (isQuote || (isQuestion && /^(?:как\s+(?:открыть|закрыть|свернуть|включить|выключить|сказать|перевести)|что\s+означает|почему\s+команда)/iu.test(text))) {
    return {
      route: 'CHAT',
      confidence: 0.95,
      reason: isQuote ? 'quote_or_meta' : 'how_to_question',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      signals,
    };
  }
  if (isNegation && !/(?:вместо\s+этого|лучше\s+открой|а\s+(?:открой|запусти|найди|сделай))/iu.test(text)) {
    return {
      route: 'CHAT',
      confidence: 0.94,
      reason: 'negated_action',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      signals,
    };
  }

  const recentCaps = inferRecentHistoryCapabilities(history);

  // 1) ARTIFACT: создание или контекстная правка презентации, документа, таблицы («Добавь туда фотографии»).
  if ((ARTIFACT_RE.test(text) || (recentCaps.has('documents') && ARTIFACT_FOLLOWUP_RE.test(text))) && !isNegation && !isQuestion) {
    const groups = new Set(['documents', 'files', 'web', ...caps]);
    return {
      route: 'ARTIFACT',
      confidence: 0.92,
      reason: ARTIFACT_RE.test(text) ? 'artifact_creation' : 'artifact_followup',
      capabilityGroups: [...groups],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: true,
      signals,
    };
  }

  // 1б) Контекстное открытие по порядковому номеру или ссылке из предыдущего ответа («Открой второй»).
  if (!isNegation && !isQuestion && OPEN_REFERENT_RE.test(text) && (recentCaps.has('web') || recentCaps.has('browser') || recentCaps.has('apps'))) {
    const groups = new Set(['apps', 'browser', 'web', 'memory', ...recentCaps]);
    return {
      route: 'AGENT',
      confidence: 0.86,
      reason: 'followup_open_referent',
      capabilityGroups: [...groups],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      signals,
    };
  }

  // 2) Многошаговые и смешанные задачи («Открой браузер, покажи новости и напиши другу...») или прямое агентное действие.
  const hasConjunction = /(?:,|\s+и\s+|\s+а\s+потом\s+|\s+затем\s+|\s+после\s+этого\s+)/iu.test(text);
  const actionVerbMatches = text.match(/(?:^|[\s,])(?:открой|запусти|покажи|найди|напиши|отправь|закрой|сверни|проверь|создай|сделай|установи|скачай|заполни|нажми|введи|сохрани)(?=$|[\s,])/giu) || [];
  const multiStep = hasConjunction && actionVerbMatches.length >= 2 && (NON_LOCAL_INTENT_RE.test(text) || AGENT_MULTI_OR_ACTION_RE.test(text) || caps.size >= 2);
  signals.isMultiStep = multiStep;

  if (multiStep || (AGENT_MULTI_OR_ACTION_RE.test(text) && !isNegation && !isQuestion)) {
    const groups = new Set(caps);
    if (/новост|найди|поищи|информац/iu.test(text)) groups.add('web');
    if (/браузер|сайт|ссылк/iu.test(text)) groups.add('apps');
    if (/телеграм|telegram|друг|сообщени|нажми|клик|экран/iu.test(text)) {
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
      signals,
    };
  }

  // Если приложены файлы — нужен доступ к файлам/документам/зрению.
  if (hasFiles) {
    const groups = new Set(['documents', 'files', ...caps]);
    return {
      route: 'AGENT',
      confidence: 0.85,
      reason: 'attached_files',
      capabilityGroups: [...groups],
      compactPrompt: false,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      signals,
    };
  }

  // 3) SEARCH: актуальные факты, новости, люди, города, сравнения.
  if ((SEARCH_RE.test(text) || SEARCH_PROPER_ENTITY_RE.test(text)) && !isNegation) {
    return {
      route: 'SEARCH',
      confidence: 0.9,
      reason: 'fresh_info_or_lookup',
      capabilityGroups: ['web'],
      compactPrompt: true,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
      signals,
    };
  }

  // 4) Очевидный чистый CHAT (базовые знания, код, объяснение, приветствие) без запроса свежести и инструментов.
  const needsFreshness = FRESHNESS_OVERRIDE_RE.test(text);
  const nonChatCaps = [...caps].filter((c) => c !== 'code' || /проект|репозитор|тест|git|npm|файл/iu.test(text));
  if (!needsFreshness && (PURE_CHAT_KNOWLEDGE_RE.test(text) || isNegation) && nonChatCaps.length === 0) {
    return {
      route: 'CHAT',
      confidence: 0.93,
      reason: isNegation ? 'negated_conversational' : 'pure_chat_knowledge',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: false,
      escalateToSmart: false,
      signals,
    };
  }

  // 5) Короткий разговорный/контекстный вопрос без явных компьютерных/файловых/веб-маркеров.
  if (nonChatCaps.length === 0 && !needsFreshness) {
    // Проверяем недавнюю историю: если в последнем ходу активно шла агентная работа с инструментами,
    // короткое продолжение («а теперь второй», «подробнее про этот файл») оставляем с discovery.
    const lastTurnUsedTools = Array.isArray(history)
      && history.slice(-8).some((m) => m && Array.isArray(m.tool_calls) && m.tool_calls.length > 0);
    if (lastTurnUsedTools) {
      const inherited = new Set(['memory', ...recentCaps]);
      if (/фото|картинк|изображен|иллюстрац/iu.test(text)) inherited.add('web');
      return {
        route: 'AGENT',
        confidence: 0.72,
        reason: 'followup_after_tools',
        capabilityGroups: [...inherited],
        compactPrompt: false,
        allowDynamicDiscovery: true,
        escalateToSmart: false,
        signals,
      };
    }
    return {
      route: 'CHAT',
      confidence: 0.82,
      reason: 'conversational_default',
      capabilityGroups: [],
      compactPrompt: true,
      allowDynamicDiscovery: true,
      escalateToSmart: false,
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
      signals,
    };
  }

  // 7) Прочие запросы с маркерами инструментов → AGENT с узким набором обнаруженных групп.
  return {
    route: 'AGENT',
    confidence: 0.72,
    reason: 'capability_matched',
    capabilityGroups: [...caps],
    compactPrompt: false,
    allowDynamicDiscovery: true,
    escalateToSmart: false,
    signals,
  };
}

// Опциональный компактный LLM-классификатор для пограничных запросов (confidence < 0.65).
// Не вызывается для уверенных маршрутов; строго ограничен 80 токенами, 0 инструментами и 2 с таймаутом.
async function classifyRouteWithBrain(text, { brain, signal, timeoutMs = 2000 } = {}) {
  if (!brain || typeof brain.chat !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) { clearTimeout(timer); return null; }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  try {
    const res = await brain.chat({
      tier: 'fast',
      thinking: 'low',
      maxTokens: 80,
      purpose: 'route_classify',
      signal: controller.signal,
      messages: [
        {
          role: 'system',
          content: 'Классифицируй запрос пользователя. Верни только JSON без markdown: {"route":"CHAT|SEARCH|AGENT|ARTIFACT","capabilities":["web","windows","apps","media","hands","browser","documents","files","code","terminal","mail","schedule","memory","commands","mcp"]}. Вопросы о знаниях и коде = CHAT; актуальные факты/новости/люди/места = SEARCH; создание pptx/docx/xlsx/pdf = ARTIFACT; действия на ПК/многошаговые задачи = AGENT.',
        },
        { role: 'user', content: String(text || '').slice(0, 400) },
      ],
    });
    const raw = String((res && res.content) || '').trim();
    const match = /\{[\s\S]*\}/.exec(raw);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const route = String(parsed.route || '').toUpperCase();
    if (!['CHAT', 'SEARCH', 'AGENT', 'ARTIFACT'].includes(route)) return null;
    const capabilities = Array.isArray(parsed.capabilities)
      ? parsed.capabilities.map((c) => String(c || '').toLowerCase()).filter(Boolean).slice(0, 6)
      : [];
    return { route, capabilities };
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

  // 1) Сначала проверяем FAST (только если не приложены файлы, не включён ручной Agent Mode
  //    и фраза не заблокирована предохранителями вопроса/отрицания/цитаты).
  const blockedFromFast = text.includes('?')
    || hasGuardBlock(text)
    || QUESTION_START_RE.test(text)
    || NEGATION_ACTION_RE.test(text)
    || WRAPPED_QUOTE_RE.test(text)
    || QUOTE_META_RE.test(text);
  if (!hasFiles && !forceAgentMode && text && !blockedFromFast) {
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
        signals: { isQuestion: false, isQuote: false, isNegation: false, isMultiStep: false, hasFiles: false, forceAgent: false },
      };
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
        signals: { isQuestion: false, isQuote: false, isNegation: false, isMultiStep: false, hasFiles: false, forceAgent: false },
      };
    }
  }

  // 2) Семантическая классификация маршрута CHAT / SEARCH / AGENT / ARTIFACT.
  const decision = classifyIntent(text, {
    forceAgentMode,
    hasFiles,
    history: ctx.history,
  });

  // 3) При низкой уверенности (пограничный запрос) допускается быстрый компактный LLM-классификатор.
  if (decision.confidence < 0.65 && ctx.classifierBrain) {
    const refined = await classifyRouteWithBrain(text, {
      brain: ctx.classifierBrain,
      signal: ctx.signal,
      timeoutMs: ctx.classifierTimeoutMs || 2000,
    });
    if (refined) {
      return {
        ...decision,
        route: refined.route,
        confidence: 0.78,
        reason: `llm_refined:${decision.reason}`,
        capabilityGroups: refined.capabilities.length ? refined.capabilities : decision.capabilityGroups,
        compactPrompt: refined.route === 'CHAT' || refined.route === 'SEARCH',
        localPlan: null,
        requiresApprovalHint: false,
      };
    }
  }

  return {
    ...decision,
    localPlan: null,
    requiresApprovalHint: false,
  };
}

module.exports = {
  ROUTES,
  routeTurn,
  classifyIntent,
  tryNaturalFastPlan,
  classifyRouteWithBrain,
  resolveAppStep,
  splitListTargets,
};
