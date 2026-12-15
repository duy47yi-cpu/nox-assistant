'use strict';

// Динамический выбор и обнаружение инструментов по группам возможностей (Capability Groups).
// Позволяет отправлять модели минимальный набор схем под маршрут (0 для чистого CHAT, 5–7 для SEARCH,
// 8–20 для AGENT/ARTIFACT) и безопасно догружать нужные группы на лету через tools_discover,
// не ослабляя реестр, политики разрешений и проверки результата.

const CAPABILITY_GROUPS = [
  {
    id: 'web',
    label: 'Поиск в интернете, новости, Википедия и чтение страниц',
    match: /^(web_|weather_now$|currency_rate$)/,
    keywords: /(?:найд|поищ|погугл|информац|новост|актуальн|сейчас|сегодня|свеж|текущ\S*\s+(?:график|расписан|курс|тариф|верси|цен|состав|статус)|действующ\S*\s+(?:график|расписан|тариф)|кто\s+сейчас|президент|курс\s+|погод|википед|источник|проверь\s+факт|сравн\S*\s+(?:топ|лучш|\d+|цен|магазин|модел|телефон|ноутбук|тариф|сервис|вариант|их)|рейтинг|топ-?\d|цена|цены|сколько\s+стоит|сайт|ссылк|https?:\/\/)/i,
  },
  {
    id: 'windows',
    label: 'Управление окнами Windows (список, фокус, сворачивание, раскладка, закрытие)',
    match: /^(windows_|window_|organize_workspace$|restore_workspace$|monitor_off$)/,
    keywords: /(?:окн|окош(?:ек|к[аиоу])|сверн|разверн|закрой|закрыт|оставь\s+только|расклад|расстав|переключ\S*\s+окн|рядом|слева|справа|монитор|экран\s+выключ)/i,
  },
  {
    id: 'apps',
    label: 'Запуск, закрытие, поиск и установка программ, открытие ссылок в браузере',
    match: /^(app_|apps_|url_open$|volume_|screen_brightness$|wait$|pc_shutdown$)/,
    keywords: /(?:открой|открыть|запусти|запустить|включи|программ|приложени|браузер|интернет|телеграм|telegram|блокнот|калькулятор|установ|winget|громкост|звук|яркост|сайт|ссылк|выключи\s+(?:пк|компьютер)|перезагруз)/i,
  },
  {
    id: 'media',
    label: 'Музыка, YouTube, системный плеер (SMTC), чтение вслух и речь',
    match: /^(media_control$|youtube_play$|speak$|read_clipboard_aloud$)/,
    keywords: /(?:музык|песн|трек|плейлист|ютуб|youtube|спотифай|spotify|пауз|плеер|вслух|прочитай|озвуч|следующий\s+трек)/i,
  },
  {
    id: 'hands',
    label: 'Наблюдение за экраном, Telegram Desktop и взаимодействие с интерфейсом программ (UI Automation, мышь, клавиатура)',
    match: /^(desktop_|ui_|mouse_|screen_|wait_for$|messenger_|telegram_send_desktop$)/,
    keywords: /(?:экран|скрин|посмотри|нажм|клик|щ[её]лк|введи|ввод|напечата|напиши\s+(?:мо[её]му\s+|моему\s+)?друг|напиши\s+в\s+|отправь\s+(?:сообщени|в\s+телеграм)|телеграм|telegram|кнопк|меню|поле\b|прокрут|выбери|перетащ)/i,
  },
  {
    id: 'browser',
    label: 'Внутренний изолированный браузер Nox (открытие динамических страниц, чтение, клики, вкладки)',
    match: /^browser_/,
    keywords: /(?:внутренн\S*\s+браузер|интерактивн\S*\s+страниц|зайди\s+на|войди\s+на|логин|аккаунт|форм[ауы]\b|корзин|закаж|оплат|вкладк|сайт|страниц)/i,
  },
  {
    id: 'documents',
    label: 'Создание, чтение и открытие документов, презентаций, таблиц и PDF',
    match: /^(document_|presentation_open$|image_look$|image_read_text$)/,
    keywords: /(?:презентац|слайд|pptx|документ|docx|word|ворд|таблиц|excel|xlsx|csv|pdf|пдф|пэдээф|отч[её]т|справк|договор|резюме|картинк|фото|скрин|ocr|распознай\s+текст)/i,
  },
  {
    id: 'files',
    label: 'Файлы и заметки рабочей и подключённых папок',
    match: /^(workspace_|clipboard_)/,
    keywords: /(?:файл|папк|заметк|рабоч\S+\s+папк|inbox|входящ|отч[её]т|буфер\s+обмен|скопир|сохран|прочитай\s+файл)/i,
  },
  {
    id: 'code',
    label: 'Анализ проектов, правка кода и запуск тестов',
    match: /^(project_|code_|agents_parallel$)/,
    keywords: /(?:проект|репозитор|код|сборк|собери|тест|git|npm|node|скрипт|исходник|баг|ошибк|рефактор|параллельн)/i,
  },
  {
    id: 'terminal',
    label: 'Терминал, системная диагностика, процессы, диски и ОЗУ',
    match: /^(terminal_|os_|fs_|shell_run$|disk_|ram_)/,
    keywords: /(?:терминал|консол|powershell|cmd|bash|shell|процесс|(?<![a-zа-яё])порт(?:ы|а|ом|е|у)?(?![a-zа-яё])|сервер|цпу|cpu|озу|ram|диск|место\s+на\s+диск|систем|характеристик|желез|завис|grep|glob)/i,
  },
  {
    id: 'mail',
    label: 'Почта Gmail (чтение входящих, черновики, отправка писем)',
    match: /^mail_/,
    keywords: /(?:почт|письм|емейл|email|gmail|mail|\S+@\S+)/i,
  },
  {
    id: 'schedule',
    label: 'Напоминания, таймеры, календарь и цели',
    match: /^(remind_|list_reminders$|cancel_reminder$|calendar_|goal_|study)/,
    keywords: /(?:напомн|таймер|будильник|календар|встреч|расписани|цел[ьи]|уч[её]б|экзамен|контрольн|тренировк\S*\s+задач)/i,
  },
  {
    id: 'memory',
    label: 'Память о предпочтениях, контактах и заметках владельца',
    match: /^(remember$|memory_|recall|forget|plan_|turn_stop$|clarify$|deal_|deals_hanging$|skill_|skills_list$)/,
    keywords: /(?:запомн|память|вспомн|забудь|друг|контакт|план|продолжай|что\s+повисло|дела\b|навык)/i,
  },
  {
    id: 'commands',
    label: 'Пользовательские команды, сценарии и миссии по расписанию',
    match: /^(command_|mission_|long_task_|task_|library_)/,
    keywords: /(?:команд|сценари|горяч\S*\s+клавиш|хоткей|макрос|мисси|в\s+фоне|фонов|кажд\S+\s+(?:день|утро|вечер|час|недел)|регулярн)/i,
  },
  {
    id: 'mcp',
    label: 'Внешние подключения (MCP-серверы)',
    match: /^mcp_/,
    keywords: /(?:mcp|подключени|notion|github|linear|slack|discord|jira|figma|сервер)/i,
  },
];

const GROUP_IDS = new Set(CAPABILITY_GROUPS.map((g) => g.id));

const TOOLS_DISCOVER_NAME = 'tools_discover';

function capabilityOf(toolOrName) {
  if (toolOrName && typeof toolOrName === 'object') {
    if (toolOrName.source === 'mcp') return 'mcp';
    toolOrName = toolOrName.name;
  }
  const name = String(toolOrName || '');
  if (!name) return null;
  for (const g of CAPABILITY_GROUPS) {
    if (g.match.test(name)) return g.id;
  }
  return 'misc';
}

function inferCapabilitiesFromText(text) {
  const raw = String(text || '');
  const found = new Set();
  if (!raw.trim()) return found;
  for (const g of CAPABILITY_GROUPS) {
    if (g.keywords.test(raw)) found.add(g.id);
  }
  return found;
}

function inferCapabilitiesFromHistory(history, tailCount = 12) {
  const found = new Set();
  const tail = (Array.isArray(history) ? history : []).slice(-tailCount);
  for (const msg of tail) {
    if (!msg) continue;
    for (const call of Array.isArray(msg.tool_calls) ? msg.tool_calls : []) {
      const name = String((call.function && call.function.name) || call.name || '');
      const cap = capabilityOf(name);
      if (cap && cap !== 'misc') found.add(cap);
    }
  }
  return found;
}

// Мета-инструмент обнаружения возможностей (T0, только чтение каталога доступных в реестре инструментов).
function createDiscoverTool(getAllTools, onUnlock) {
  return {
    name: TOOLS_DISCOVER_NAME,
    description: 'Открыть дополнительные группы инструментов в текущем ходе, если задача усложнилась. Группы: web, windows, apps, media, hands, browser, documents, files, code, terminal, mail, schedule, memory, commands, mcp.',
    risk: 'T0',
    parameters: {
      type: 'object',
      properties: {
        capabilities: {
          type: 'array',
          items: { type: 'string', enum: CAPABILITY_GROUPS.map((g) => g.id) },
          maxItems: 6,
        },
        query: { type: 'string', maxLength: 120 },
      },
    },
    async run(args = {}) {
      const all = typeof getAllTools === 'function' ? getAllTools() : [];
      const requested = new Set();
      if (Array.isArray(args.capabilities)) {
        for (const c of args.capabilities) {
          const id = String(c || '').trim().toLowerCase();
          if (GROUP_IDS.has(id)) requested.add(id);
        }
      }
      if (typeof args.query === 'string' && args.query.trim()) {
        for (const id of inferCapabilitiesFromText(args.query)) requested.add(id);
        const q = args.query.trim().toLowerCase();
        for (const tool of all) {
          const hay = `${tool.name} ${tool.description || ''}`.toLowerCase();
          if (hay.includes(q)) {
            const cap = capabilityOf(tool);
            if (cap && GROUP_IDS.has(cap)) requested.add(cap);
          }
        }
      }
      if (!requested.size) {
        return {
          ok: true,
          quiet: true,
          summary: 'доступные группы: ' + CAPABILITY_GROUPS.map((g) => `${g.id} (${g.label})`).join('; '),
          data: { groups: CAPABILITY_GROUPS.map((g) => ({ id: g.id, label: g.label })) },
        };
      }
      if (typeof onUnlock === 'function') onUnlock([...requested]);
      const unlockedTools = all
        .filter((t) => requested.has(capabilityOf(t)))
        .map((t) => ({ name: t.name, risk: t.risk || 'T0', description: String(t.description || '').slice(0, 140) }));
      return {
        ok: true,
        quiet: true,
        summary: `открыты группы [${[...requested].join(', ')}]: доступно инструментов ${unlockedTools.length}`,
        data: { capabilities: [...requested], tools: unlockedTools },
      };
    },
  };
}

// Минимальный выбор инструментов для конкретного маршрута.
// CHAT (высокая уверенность) → 0 инструментов.
// SEARCH → только web (+ discover).
// ARTIFACT → web + documents + files (+ discover).
// AGENT → только запрошенные и недавно использованные группы (+ discover).
function selectToolsForRoute(allTools, {
  route = 'AGENT',
  capabilityGroups = [],
  history = [],
  unlockedGroups = null,
  includeDiscover = true,
  discoverTool = null,
  forceAll = false,
} = {}) {
  const list = Array.isArray(allTools) ? allTools : [];
  if (forceAll) return list;

  const unlocked = unlockedGroups instanceof Set
    ? unlockedGroups
    : new Set(Array.isArray(unlockedGroups) ? unlockedGroups : []);

  if (route === 'CHAT' && unlocked.size === 0) {
    return includeDiscover && discoverTool ? [discoverTool] : [];
  }

  const allowed = new Set(Array.isArray(capabilityGroups) ? capabilityGroups : []);
  for (const id of unlocked) allowed.add(id);
  for (const id of inferCapabilitiesFromHistory(history, 10)) allowed.add(id);

  // Для SEARCH/ARTIFACT/AGENT всегда гарантируем базовый минимальный набор маршрута.
  if (route === 'SEARCH') {
    allowed.add('web');
  } else if (route === 'ARTIFACT') {
    allowed.add('documents');
    allowed.add('files');
    allowed.add('web');
  } else if (route === 'AGENT' && allowed.size === 0) {
    // Незнакомая агентная задача без явных ключевых слов — даём безопасное компактное ядро + discovery.
    allowed.add('web');
    allowed.add('apps');
    allowed.add('windows');
    allowed.add('files');
    allowed.add('memory');
  }

  // План, честная остановка и уточнение нужны во всех инструментальных маршрутах.
  const includePlanTools = route === 'AGENT' || route === 'ARTIFACT';
  const includeClarify = route === 'AGENT' || route === 'ARTIFACT' || route === 'SEARCH';
  const picked = [];
  const seen = new Set();
  for (const tool of list) {
    if (!tool || !tool.name || seen.has(tool.name)) continue;
    if (tool.name === TOOLS_DISCOVER_NAME) continue;
    const cap = capabilityOf(tool);
    const isPlan = /^(plan_|turn_stop$)/.test(tool.name);
    if (tool.name === 'clarify' && includeClarify) {
      seen.add(tool.name);
      picked.push(tool);
      continue;
    }
    if (isPlan && !includePlanTools && !allowed.has('memory')) continue;
    if (allowed.has(cap) || (cap === 'mcp' && allowed.has('mcp'))) {
      seen.add(tool.name);
      picked.push(tool);
    }
  }
  if (includeDiscover && discoverTool && !seen.has(discoverTool.name)) {
    picked.push(discoverTool);
  }
  return picked;
}

module.exports = {
  CAPABILITY_GROUPS,
  GROUP_IDS,
  TOOLS_DISCOVER_NAME,
  capabilityOf,
  inferCapabilitiesFromText,
  inferCapabilitiesFromHistory,
  createDiscoverTool,
  selectToolsForRoute,
};
