'use strict';

// Детерминированная политика: решение зависит только от режима, риска и аргументов.
// Вердикты: 'allow' | 'ask' | 'deny'. Владелец решил не отказывать, а спрашивать; 'deny' остаётся как возможность.
//
// Решение владельца (01.11.2026, уточнено 08.11.2026):
// - оплата на странице в «Полном доступе»: прямая просьба и отдельное согласие на текущий заказ;
// - в «Полном доступе» удаление, установка и выключение выполняются по прямой повелительной просьбе владельца
//   в его сообщении этого хода («установи», «удали», «выключи»), без вопроса, какой бы ни была команда;
// - в «Полном доступе» отправка сообщения (почта, мессенджер, ответ в окне) по прямой просьбе владельца
//   («отправь», «напиши», «ответь») идёт без вопроса, даже если в этом ходе читали страницы или файлы;
// - секрет (пароль, ключ) в исходящем всё равно спрашивается: это защита от утечки, а не от владельца;
// - в «Полном доступе» жёсткие запреты на почту, банк и мессенджеры не действуют: иначе отправка невозможна.
//
// Честная оговорка: гарантия «удаление спросит» касается инструментов удаления.
// Команда в PowerShell или клик в чужом окне удалить могут и обходят её, поэтому команды в фоне закрыты целиком
// (см. src/tools/profiles.js), а в чате «Полный доступ» команду на удаление выполняет без вопроса.

const path = require('path');
const { saidByOwner } = require('../tools/memory');
const { looksSecretEgress } = require('../memory/store');
const { isEgress, isHandsAction } = require('./taint');
const { isBlockedHost } = require('../tools/web');

const RISKS = new Set(['T0', 'T1', 'T2', 'T3']);
// Инструменты, которые могут обратиться за пределы песочницы: их вызовы всегда подтверждаются.
const UNBOUNDED_TOOLS = new Set(['shell_run', 'library_run', 'terminal_exec', 'terminal_start', 'terminal_write']);
// Инструменты, запускающие произвольную команду оболочки: все проверки оплаты/установки/выключения/удаления общие.
const SHELL_COMMAND_TOOLS = new Set(['shell_run', 'terminal_exec', 'terminal_start']);
// Необратимо или за пределами владельца: каждый вызов — отдельное согласие, без «на сессию».
// Нажатие и ввод в браузере тоже: номер элемента на другой странице значит другое.
const ONE_SHOT_TOOLS = /(^|_)(send|publish|delete|remove|post|upload|push)(_|$)|^browser_(click|type|tab_read|pay)$|^os_kill$/i;

// Признак оплаты — слово в названии инструмента: у инструментов из внешних сервисов
// другого признака нет. В команде PowerShell те же слова опаснее: 'subscribe' и 'order' там обычные слова
// (Subscribe-Object, Sort-Object), поэтому в команде берём только однозначные.
const PAY_TOOL_NAME = /(^|_)(charge|checkout|subscribe|order|pay|payment|transfer|purchase|buy)(_|$)/i;
const PAY_SHELL = /\b(checkout|payment|transfer|purchase|charge)\b|stripe|paypal|оплат/i;
// Git checkout — смена ветки/файлов, а не платёж. Исключение применяем только
// к отдельной простой команде, без конвейеров, подстановок и других команд.
const PLAIN_GIT_CHECKOUT = /^\s*git(?:\.exe)?\s+(?:-C\s+(?:"[^";|&`$<>\r\n]*"|'[^';|&`$<>\r\n]*'|[^\s;|&`$<>\r\n]+)\s+)?checkout(?:\s+[^;|&`$<>\r\n]+)?\s*$/i;
// Кнопка оплаты в окне: ловим по названию элемента, а не по вводимому тексту — в тексте письма слово «оплата» обычное.
// «Оформить заказ» и похожие формы добавляем только парой слов: одно «оформить» или «заказ» встречается
// и в безопасных кнопках («Оформить», «Заказать звонок»), поэтому по отдельности их не ловим.
const PAY_ELEMENT = /(оплат|купить|покупк|подписк|оформить\s+(?:заказ|покупк)|подтверд\S*\s+заказ|checkout|\bpay\b|\bbuy\b|\bsubscribe\b|\btransfer\b|\bplace\s+(?:the\s+)?order\b|\bcomplete\s+(?:the\s+)?(?:order|purchase)\b)/i;
// Сайт оплаты: отдельный адрес — верный признак платежа (включая криптобиржи и шлюзы из Adamdesgns screen-guard).
const PAY_BROWSER_HOST = /stripe|paypal|klarna|checkout|qiwi|yoomoney|coinbase|binance|kraken|venmo|cash\.app|wise\.com|revolut/i;
// Менеджеры паролей и хранилища ключей: любое обращение к их окнам требует подтверждения владельца.
const CREDENTIAL_WINDOW_RE = /bitwarden|1password|keepass|lastpass|dashlane|enpass|credential\s*manager|диспетчер\s*учетных\s*данных|связка\s*ключей/i;
// Удаление: прямой запрос владельца в полном доступе обрабатывается отдельно.
const DELETE_TOOL_NAME = /(^|_)(delete|remove|trash|erase|purge|wipe|unlink)(_|$)/i;

// Имя из внешнего сервиса бывает в camelCase или через дефис и точку: делим на слова через «_»,
// чтобы ни префикс сервера, ни запись не прятали слово оплаты, удаления или отправки.
const toolWords = (name) => String(name || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_');

// Внешние инструменты обычно требуют разрешения в настройках; прямая просьба отправить письмо
// конкретному адресу дополнительно обрабатывается в decide. ownerAllowed проверяет белый список.
const EXTERNAL_SOURCES = new Set(['mcp', 'mail']);
// Виды памяти, которые читаются всегда и не протухают (src/tools/memory.js).
const PINNED_MEMORY_KINDS = new Set(['profile', 'agreement']);
// Локальные записи, меняющие долговременное состояние: после чтения вкладки браузера спрашиваются в любом режиме.
const BROWSER_TAINT_WRITES = new Set([
  'remember', 'workspace_write', 'workspace_move', 'workspace_copy', 'workspace_mkdir', 'workspace_restore',
  'deal_add', 'deal_update', 'command_create', 'goal_create', 'mission_create', 'task_create', 'task_submit',
  'snippet_add', 'fs_edit', 'terminal_exec', 'terminal_start', 'terminal_write', 'os_kill',
]);

function isOneShot(name, args) {
  return ONE_SHOT_TOOLS.test(toolWords(name)) || dangerousDeletion(name, args);
}

const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

// Относительный путь считается от рабочей папки. Сравнение по префиксу с разделителем,
// чтобы 'D:\\ws2' не попадал в 'D:\\ws'.
// У переноса и копии два пути (from и to): проверяются оба, иначе в авто путь назначения вне папки пройдёт.
function insideWorkspace(args, workspace) {
  if (!args || typeof workspace !== 'string' || workspace === '') return false;
  const keys = args.from !== undefined || args.to !== undefined ? ['from', 'to'] : ['path'];
  const root = fold(path.resolve(workspace));
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return keys.every((k) => {
    if (typeof args[k] !== 'string' || args[k] === '') return false;
    const target = fold(path.resolve(root, args[k]));
    return target === root || target.startsWith(prefix);
  });
}

// Ключ одобрения «на сессию»: имя инструмента и его аргументы. Изменились аргументы — ключ другой,
// и нужно новое подтверждение.
function allowKey(name, args) {
  return `${String(name)}|${JSON.stringify(sortKeys(args || {}))}`;
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((acc, k) => { acc[k] = sortKeys(value[k]); return acc; }, {});
  }
  return value;
}

// sessionAllow — Set или массив ключей allowKey, одобренных «на сессию».
function inSession(sessionAllow, name, args) {
  if (!sessionAllow || !name) return false;
  const key = allowKey(name, args);
  return typeof sessionAllow.has === 'function' ? sessionAllow.has(key) : sessionAllow.includes(key);
}

// Чувствительные действия: удаление файлов, отправка сообщений, оплаты и переводы. В «Полном доступе» не спрашиваем;
// в остальных режимах спрашиваем (а не отказываем).
const HARD_TOOL_NAME = /(^|_)(delete|remove|send|pay|payment|transfer|purchase|buy)(_|$)/i;
const HARD_SHELL = /Remove-Item|\bdel\b|\berase\b|\brmdir\b|\brd\b|Send-MailMessage|sendmail|smtp|checkout|payment/i;
const HARD_WINDOW = /telegram|ayugram|whatsapp|discord|viber|gmail|outlook|почта|mail\.ru|сбер|тинькофф|tinkoff|альфа-банк|банк|bank|wallet|кошел|paypal|оплат|bitwarden|1password|keepass|lastpass|dashlane|enpass|credential\s*manager|диспетчер\s*учетных\s*данных/i;
const HARD_UI = new Set(['mouse_click', 'mouse_scroll', 'desktop_click', 'windows_focus', 'ui_focus', 'ui_type', 'ui_keys', 'ui_click', 'ui_set_toggle']);
const READ_UI = new Set(['ui_elements', 'ui_wait']);

// Браузер: у вызова только номер элемента, поэтому адрес сверяется с открытой страницей.
const HARD_BROWSER = new Set(['browser_click', 'browser_type']);
const HARD_BROWSER_HOST = /mail|outlook|proton|bank|sber|tinkoff|tbank|alfa|vtb|paypal|wallet|qiwi|yoomoney|telegram|whatsapp|discord/i;
let browserHost = () => '';
function setBrowserHost(source) {
  browserHost = source;
}

// Заголовок переднего окна для снимков экрана (src/tools/screen.js). Нужен, чтобы решить вопрос по снимку до его отправки.
let screenWindow = () => '';
function setScreenWindowSource(fn) {
  screenWindow = typeof fn === 'function' ? fn : () => '';
}

// Сцена рабочего стола: позволяет определить элемент под координатами mouse_click или по id для desktop_click.
let sceneSource = () => null;
function setSceneSource(source) {
  sceneSource = typeof source === 'function' ? source : () => null;
}

function resolveSceneTarget(name, args) {
  if (!args || typeof args !== 'object') return null;
  const scene = args._scene && Array.isArray(args._scene.elements) ? args._scene : (typeof sceneSource === 'function' ? sceneSource() : null);
  if (!scene || !Array.isArray(scene.elements)) return null;
  if (args.id !== undefined && args.id !== null) {
    const targetId = String(args.id);
    const byId = scene.elements.find((el) => el && el.id !== undefined && el.id !== null && String(el.id) === targetId);
    if (byId) return { name: String(byId.name || ''), element: byId, scene };
  }
  const x = Number(args.x);
  const y = Number(args.y);
  if ((name === 'mouse_click' || (args.name === undefined && args.id === undefined)) && Number.isFinite(x) && Number.isFinite(y)) {
    let best = null;
    let bestArea = Infinity;
    for (const el of scene.elements) {
      const box = el && (el.bounds || el.rect);
      if (!box || typeof box !== 'object') continue;
      const bx = Number(box.x ?? box.left);
      const by = Number(box.y ?? box.top);
      const bw = Number(box.w ?? box.width);
      const bh = Number(box.h ?? box.height);
      if (!Number.isFinite(bx) || !Number.isFinite(by) || !(bw > 0) || !(bh > 0)) continue;
      if (x >= bx && x < bx + bw && y >= by && y < by + bh) {
        const area = bw * bh;
        if (area <= bestArea) {
          best = el;
          bestArea = area;
        }
      }
    }
    if (best) return { name: String(best.name || ''), element: best, scene };
  }
  return null;
}

function hostOf(url) {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return String(url || ''); // не адрес: пусть проверяется как есть, чтобы не пройти молча
  }
}

// Признак оплаты проверяется по аргументам, оболочке и наблюдаемому элементу окна.
function matchesUiElement(name, args, pattern, { skipType = false } = {}) {
  const n = String(name || '');
  if (!HARD_UI.has(n) || (skipType && n === 'ui_type') || !args) return false;
  if (typeof args.name === 'string' && pattern.test(args.name)) return true;
  const hit = resolveSceneTarget(n, args);
  return Boolean(hit && hit.name && pattern.test(hit.name));
}

// Снимок всего экрана при открытом менеджере паролей: в кадр попадает его содержимое, поэтому спрашиваем
// в любом режиме, включая «Полный доступ» (правило владельца об секрете в исходящем).
// Снимок одного названного окна не спрашиваем: это осознанный выбор, меньше лишнего.
function isSecretScreen({ name, args } = {}) {
  if (String(name || '') !== 'screen_look') return false;
  if (args && typeof args.window === 'string' && args.window.trim()) return false;
  return CREDENTIAL_WINDOW_RE.test(String(screenWindow() || ''));
}

function isPayment({ name, args } = {}) {
  const n = String(name || '');
  if (PAY_TOOL_NAME.test(toolWords(n))) return true;
  if (SHELL_COMMAND_TOOLS.has(n)) {
    const command = String((args && args.command) || '');
    if (!PLAIN_GIT_CHECKOUT.test(command) && PAY_SHELL.test(command)) return true;
  }
  // Название элемента окна: кнопка «Оплатить» или элемент сцены по координатам/id.
  if (matchesUiElement(n, args, PAY_ELEMENT)) return true;
  if (HARD_BROWSER.has(n) && PAY_BROWSER_HOST.test(String(browserHost()))) return true;
  // Открытие платёжной страницы — тоже шаг к оплате: смотрим адрес из аргументов, а не только текущую вкладку.
  if (n === 'browser_open' && PAY_BROWSER_HOST.test(hostOf(args && args.url))) return true;
  if (n === 'url_open' && PAY_BROWSER_HOST.test(hostOf(args && args.url))) return true;
  return false;
}


// Удаление и перезапись в чужом окне: кнопка по имени или окно подтверждения замены файла.
// Кнопка «Да» в окне без такого заголовка так не распознаётся — это честный предел проверки по тексту.
const DELETE_ELEMENT = /удал|корзин|перезапис|заменить|\bdelete\b|\bremove\b|\breplace\b|overwrite|\btrash\b/i;
const REPLACE_WINDOW = /подтвер\S*\s+сохранен|подтвер\S*\s+замен|confirm save|replace or skip|замена или пропуск/i;

// Признак удаления: инструмент удаляет что-то без возможности отмены.
function isDeletion({ name, args } = {}) {
  if (DELETE_TOOL_NAME.test(toolWords(name))) return true;
  const n = String(name || '');
  if (!HARD_UI.has(n) || !args) return false;
  if (matchesUiElement(n, args, DELETE_ELEMENT) || REPLACE_WINDOW.test(String(args.window || ''))) return true;
  // Сохранение редактируемого файла — запись; решение о ней принимает режим доступа.
  return false;
}

// Установка программ и пакетов: прямой запрос владельца в полном доступе обрабатывается отдельно.
const INSTALL_TOOL_NAME = /(^|_)(install|uninstall|setup)(_|$)/i;
const INSTALL_SHELL = /\b(winget|choco|scoop)\s+(install|upgrade|uninstall)\b|msiexec|Install-(Package|Module)|Add-AppxPackage|\bnpm\s+(i|install)\s+-g\b|\bpip3?\s+install\b/i;

// Драйверы и обновления Windows — изменение системы: команды и кнопки установки тоже спрашиваются.
const SYSTEM_CHANGE_SHELL = /\bpnputil\b[^\n]*\/(add-driver|install|delete-driver|scan-devices|restart-device|remove-device|disable-device|enable-device)|\bdevcon\b[^\n]*\b(update|install|remove|rescan|enable|disable|restart)\b|\b(Install|Update|Enable|Disable)-\w*(Driver|WindowsUpdate|PnpDevice)\b|\bInstall-\w+|\bwusa\b|UsoClient\b[^\n]*\b(StartInstall|ScanInstallWait|RestartDevice|StartDownload)\b|\bDISM\b[^\n]*\/(add-driver|add-package|remove-driver)/i;
const INSTALL_ELEMENT = /установ|обновить драйвер|скачать и|перезагрузить сейчас|\binstall\b|update driver|restart now|download and/i;

function isInstall({ name, args } = {}) {
  if (INSTALL_TOOL_NAME.test(toolWords(name))) return true;
  const n = String(name || '');
  if (SHELL_COMMAND_TOOLS.has(n)) return INSTALL_SHELL.test(String((args && args.command) || '')) || SYSTEM_CHANGE_SHELL.test(String((args && args.command) || ''));
  return matchesUiElement(n, args, INSTALL_ELEMENT, { skipType: true });
}

// Выключение, перезагрузка, выход из системы: инструмент, команда или кнопка.
const POWER_SHELL = /\b(Restart|Stop)-Computer\b|\bshutdown(\.exe)?\b[^\n]*(\/|-)(r|s|p|g|h|l|f)\b|Win32Shutdown|\.(Reboot|Shutdown)\s*\(|\bwmic\b[^\n]*\bos\b[^\n]*\b(reboot|shutdown)\b|ExitWindowsEx|\blogoff(\.exe)?\b/i;
const POWER_ELEMENT = /перезагруз|завершение работы|выключение|выключить компьютер|выход из системы|выйти из системы|\brestart\b|shut ?down|sign out/i;
// Удаление командой PowerShell (инструменты удаления по имени и так спрашивают всегда, см. isDeletion).
const SHELL_DELETE = /Remove-Item|\b(del|erase|rmdir|rd|rm|ri)\b\s|\[System\.IO\.(File|Directory)\]::Delete|Clear-RecycleBin|\.Delete\s*\(/i;
const STORAGE_ERASE = /\b(?:format(?:\.com)?\s+[a-z]:|(?:Clear|Initialize)-Disk\b|(?:Remove|Format)-Partition\b|Format-Volume\b|Remove-Volume\b|diskpart\b[\s\S]*\bclean\b)/i;
const SYSTEM_TARGET = /(?:^|[\s'"(=])(?:[a-z]:[\\/](?:(?:windows(?:\.old)?|program files(?: \(x86\))?|programdata|boot|system volume information)(?=[\\/\s'"),]|$)|(?=[\s'"),]|$))|\$(?:env:)?(?:windir|systemroot|systemdrive|programfiles))(?:[^\r\n]*)/i;

function dangerousDeletion(name, args = {}) {
  if (SHELL_COMMAND_TOOLS.has(name)) {
    const command = String(args?.command || '');
    return STORAGE_ERASE.test(command) || (isShellDeletion({ name, args }) && SYSTEM_TARGET.test(command));
  }
  return isDeletion({ name, args }) && SYSTEM_TARGET.test(String(args?.path || ''));
}

function isPowerOff({ name, args } = {}) {
  const n = String(name || '');
  if (n === 'pc_shutdown') return true;
  if (SHELL_COMMAND_TOOLS.has(n)) return POWER_SHELL.test(String((args && args.command) || ''));
  return matchesUiElement(n, args, POWER_ELEMENT, { skipType: true });
}

function isShellDeletion({ name, args } = {}) {
  return SHELL_COMMAND_TOOLS.has(String(name || '')) && SHELL_DELETE.test(`${String((args && args.command) || '')} `);
}

// Shift+Delete в проводнике удаляет мимо корзины. Клавиши ui_keys идут строкой через пробел: "tab shift+delete".
// Цель клавиш в вызове не названа, поэтому её проверяем только по прямой просьбе удалить в ходе.
function isShiftDelete({ name, args } = {}) {
  if (String(name || '') !== 'ui_keys' || !args || typeof args.keys !== 'string') return false;
  return args.keys.toLowerCase().split(/\s+/).includes('shift+delete');
}

// Прямая просьба владельца: только повелительное слово действия в его сообщении этого хода.
// Существительные («перезагрузка», «удаление», «установка») командой не считаются:
// «сколько длится перезагрузка» или «обсуди удаление файла» — не просьба выполнить действие.
// Английские delete/remove/install/restart оставлены только для явных команд (см. ownerAsked).
const OWNER_WORDS = {
  power: ['перезагрузи', 'перезагрузите', 'перезагрузить', 'выключи', 'выключите', 'выключить', 'restart', 'reboot', 'shutdown'],
  delete: ['удали', 'удалите', 'удалить', 'сотри', 'сотрите', 'стереть', 'delete', 'remove'],
  install: ['установи', 'установите', 'установить', 'install'],
  pay: ['оплати', 'оплатите', 'оплатить', 'купи', 'купите', 'купить', 'pay', 'buy'],
  open: ['открой', 'откройте', 'открыть', 'открывай', 'перейди', 'перейдите', 'зайди', 'зайдите', 'open'],
};
// Вежливые слова, которые могут стоять перед повелительным глаголом в начале предложения или клаузы.
const OWNER_LEAD_WORDS = new Set(['пожалуйста', 'please', 'ну', 'давай', 'теперь', 'джарвис', 'нокс', 'nox']);
// Вопрос, обсуждение, цитата или пересылка чужой команды — не просьба выполнить действие.
const OWNER_TALK = /(?:^|[^\p{L}\p{N}])(?:что\s+такое|сколько|почему|зачем|можно\s+ли|как\s+мне|объясн[\p{L}\p{N}]*|расскаж[\p{L}\p{N}]*|покаж[\p{L}\p{N}]*|подскаж[\p{L}\p{N}]*|обсуд[\p{L}\p{N}]*|обсуж[\p{L}\p{N}]*|провер[\p{L}\p{N}]*|напиш[\p{L}\p{N}]*|перешл[\p{L}\p{N}]*|цитат[\p{L}\p{N}]*|инструкц[\p{L}\p{N}]*|пример[\p{L}\p{N}]*|how\s+to|what\s+is|what's|explain|discuss|tell\s+me|show\s+me)(?:$|[^\p{L}\p{N}])/iu;
// Текст в кавычках — цитата, а не команда. Вырезаем её перед проверкой начала фразы,
// чтобы «удали "D:/docs/a.txt"» оставалось командой, а «"перезагрузи компьютер"» — нет.
const OWNER_QUOTED = /«[^»]*»|“[^”]*”|"[^"]*"|'[^']*'|`[^`]*`/g;

// Повелительный глагол стоит первым словом предложения/клаузы (впереди допустимы вежливые слова).
function ownerImperative(kind, ownerText) {
  const words = OWNER_WORDS[kind];
  if (!words) return false;
  const bare = String(ownerText || '').toLowerCase().replace(/ё/g, 'е').replace(OWNER_QUOTED, ' ');
  return bare.split(/[.!?;\n]+/).some((clause) => {
    const tokens = clause.match(/[\p{L}\p{N}]+/gu) || [];
    let i = 0;
    while (i < tokens.length && OWNER_LEAD_WORDS.has(tokens[i])) i += 1;
    return i < tokens.length && words.includes(tokens[i]);
  });
}

function ownerAsked(kind, ownerText) {
  const text = String(ownerText || '');
  // Вопрос — не просьба: «Удали файл?» спрашиваем.
  if (text.includes('?')) return false;
  // Условные и отрицательные поручения нельзя считать безусловным разрешением по одному глаголу.
  if (/(?:^|[^\p{L}\p{N}])(не|нельзя|запрещаю|спроси|подтверждения|разрешения|согласия|если|когда|потом|позже|сначала|после)(?:$|[^\p{L}\p{N}])/iu.test(text)) return false;
  // Обсуждение, вопрос, цитата или пересылка чужой команды — не просьба выполнить действие сейчас.
  if (OWNER_TALK.test(text)) return false;
  return ownerImperative(kind, text);
}

function ownerAskedNavigation(name, args, ownerText, navigationSource) {
  if (name !== 'url_open' && name !== 'browser_open') return false;
  const text = String(ownerText || '');
  const links = /https?:\/\/[^\s<>"'«»`]+/gi;
  const intent = text.replace(links, ' ');
  if (intent.includes('?') || /(?:^|[^\p{L}])(?:не|нельзя|если|когда|спроси|not|never|if)(?:$|[^\p{L}])/iu.test(intent)) return false;
  const openLast = /^\s*(?:[\p{L}\p{N}.-]+[\s,]+){1,5}(?:открой|откройте|открывай)[.!\s]*$/iu;
  const showPage = /^\s*(?:джарвис[\s,]+|нокс[\s,]+)?покажи(?:те)?\s+(?:мне\s+)?(?:сайт|страницу)(?=\s|$)/iu;
  if (!ownerImperative('open', intent) && !openLast.test(intent) && !showPage.test(intent)) return false;
  try {
    const url = new URL(args?.url);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false;
    const named = (text.match(links) || []).some((link) => {
      try { return new URL(link.replace(/[),.!]+$/, '')).href === url.href; } catch { return false; }
    });
    if (named) return true;
    if (url.protocol !== 'https:' || url.port || url.search || url.hash || isBlockedHost(url.hostname)
        || HARD_BROWSER_HOST.test(url.hostname)) return false;
    if (navigationSource === true) return true;
    if (url.pathname !== '/') return false;
    const mention = intent.toLowerCase().match(/[\p{L}\p{N}]+(?:[.-][\p{L}\p{N}]+)*/gu) || [];
    const host = url.hostname.replace(/^www\./, '');
    const services = [
      ['youtube.com', ['youtube', 'ютуб', 'ютюб']],
      ['spotify.com', ['spotify', 'спотифай']],
      ['claude.ai', ['claude', 'клод']],
    ];
    return mention.includes(host) || services.some(([domain, names]) =>
      (host === domain || host.endsWith(`.${domain}`)) && names.some((word) => mention.includes(word)));
  } catch {
    return false;
  }
}

function ownerAskedShell(name, args, ownerText, workspace) {
  if (!SHELL_COMMAND_TOOLS.has(name) || typeof args?.command !== 'string') return false;
  if (args.shell && args.shell !== 'powershell') return false;
  if (args.cwd && (typeof args.cwd !== 'string' || typeof workspace !== 'string' || !path.isAbsolute(workspace)
      || fold(path.resolve(workspace, args.cwd)) !== fold(path.resolve(workspace)))) return false;
  const match = /^\s*(?:(?:джарвис|нокс)[,\s]+)?(?:выполни(?:те)?|запусти(?:те)?|run|execute)\s+(?:(?:команду|command)\s+)?([\s\S]+?)\s*$/iu.exec(String(ownerText || ''));
  const command = match?.[1].replace(/^`([\s\S]+)`$/, '$1');
  return Boolean(command) && command === args.command.trim();
}

// Прямая просьба отправить сообщение: повелительный глагол отправки первым словом клаузы. Вопрос и отрицание — нет.
// «Обсуждать» отправку («что такое отправка») здесь не отсекаем: это не действие, а слово в начале поручения.
const OWNER_SEND_WORDS = ['отправь', 'отправьте', 'отправить', 'отправляй', 'пошли', 'пошлите', 'send', 'напиши', 'напишите', 'написать', 'ответь', 'ответьте', 'ответить', 'reply'];
function ownerAskedSend(ownerText) {
  const text = String(ownerText || '');
  if (text.includes('?')) return false;
  if (/(?:^|[^\p{L}\p{N}])(не|нельзя|запрещаю|спроси|подтверждения|разрешения|согласия|если|когда|потом|позже|сначала|после)(?:$|[^\p{L}\p{N}])/iu.test(text)) return false;
  const bare = text.toLowerCase().replace(/ё/g, 'е');
  return bare.split(/[.!?;\n]+/).some((clause) => {
    const tokens = clause.match(/[\p{L}\p{N}]+/gu) || [];
    let i = 0;
    while (i < tokens.length && OWNER_LEAD_WORDS.has(tokens[i])) i += 1;
    return i < tokens.length && OWNER_SEND_WORDS.includes(tokens[i]);
  });
}

// Письмо уходит без вопроса только если владелец назвал адресата сам и это тот же адрес, что в письме.
function mailRecipientMatches(ownerText, args) {
  const to = typeof args?.to === 'string' ? args.to.trim().toLowerCase() : '';
  const named = String(ownerText || '').match(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu) || [];
  return Boolean(to) && named.length === 1 && named[0].toLowerCase() === to;
}

// Пакет из команды установки: winget install --id VideoLAN.VLC или pip install python-pptx → имя пакета.
function installPackageOf(command) {
  const m = /\b(?:install|add|i)\s+(?:-{1,2}[\w-]+\s+)*([\w.+@-]+)/i.exec(String(command || ''));
  return m ? m[1] : null;
}

// Инструменты, которыми уходит сообщение: почта и ввод или клик в окне мессенджера, почты, браузера.
const MESSAGE_TOOLS = new Set(['mail_send', 'telegram_send_desktop', 'ui_type', 'ui_keys', 'ui_click', 'desktop_type', 'desktop_click', 'browser_type', 'browser_click', 'mouse_click']);
function isMessageTool(name) {
  return MESSAGE_TOOLS.has(String(name || '')) || /(^|_)(send|message|reply)(_|$)/i.test(toolWords(name));
}

// Пока нет проверенной связи между фразой и найденным объектом, учитываем только
// явно указанную полную цель. Совпадение части пути или wildcard не подходит.
function ownerNamedTarget(ownerText, target) {
  if (typeof target !== 'string' || !target.trim() || /[*?]/.test(target)) return false;
  const text = String(ownerText || '').toLocaleLowerCase();
  const value = target.trim().toLocaleLowerCase();
  let from = 0;
  while (true) {
    const index = text.indexOf(value, from);
    if (index < 0) return false;
    const pathChar = /[\p{L}\p{N}_./\\:-]/u;
    if ((!index || !pathChar.test(text[index - 1])) && (index + value.length === text.length || !pathChar.test(text[index + value.length]))) return true;
    from = index + 1;
  }
}

// Относительный путь владельца отсчитывается от рабочей папки, в которой
// запускается shell_run. Не сокращаем вложенный путь до одного имени файла.
function ownerNamedWorkspaceTarget(ownerText, target, workspace) {
  if (ownerNamedTarget(ownerText, target)) return true;
  if (typeof target !== 'string' || /[*?]/.test(target) || !path.isAbsolute(target)
      || typeof workspace !== 'string' || !path.isAbsolute(workspace)) return false;
  const relative = path.relative(workspace, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
  return ownerNamedTarget(String(ownerText || '').replace(/\\/g, '/'), relative.replace(/\\/g, '/'));
}

// Разрешаем сопоставить с просьбой только простое удаление одного явно названного
// пути. Составные команды и выражения PowerShell остаются на подтверждении.
function ownerNamedShellDelete(ownerText, command, workspace) {
  if (typeof command !== 'string') return false;
  if (ownerNamedTarget(ownerText, command)) return true;
  const match = /^\s*Remove-Item\s+(?:-(?:LiteralPath|Path)\s+)?(?:'([^']+)'|"([^"]+)"|([^\s'";|&`$(){}]+))(?:\s+-(?:Force|Recurse))*\s*$/i.exec(command);
  if (!match) return false;
  const target = match[1] || match[2] || match[3];
  if (/[*?`$;|&(){}\[\]]/.test(target)) return false;
  return ownerNamedWorkspaceTarget(ownerText, target, workspace);
}

// Имя должно относиться к просьбе установить, а не к другому действию в той же фразе.
function ownerAskedInstallTarget(ownerText, target) {
  if (typeof target !== 'string' || !target.trim()) return false;
  const clean = (s) => String(s).toLocaleLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}.+_-]+/gu, ' ').trim();
  const value = clean(target);
  if (!value) return false;
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expression = new RegExp(`(?:^| )(?:установи|установите|установить|install) +(?:(?:мне|пожалуйста|программу|приложение|браузер|пакет|please|the|app|package) +)*${escaped}(?= |$|\\.(?: |$))`, 'u');
  return expression.test(clean(ownerText || ''));
}

// Исключение для прямой просьбы отправить одному явно указанному адресату.
// Не выводим адрес из письма, страницы или из неоднозначного поручения.
function ownerAskedMail(ownerText, args) {
  const text = String(ownerText || '');
  const target = typeof args?.to === 'string' ? args.to.trim().toLowerCase() : '';
  if (/(?:^|[^\p{L}\p{N}])(?:не|нельзя|запрещаю|если|когда|спроси|подтверждения|согласия)(?:$|[^\p{L}\p{N}])/iu.test(text)) return false;
  if (!/(?:^|[^\p{L}\p{N}])(?:отправь|отправьте|отправить|пошли|пошлите|send)(?:$|[^\p{L}\p{N}])/iu.test(text)) return false;
  const addresses = text.match(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu) || [];
  return addresses.length === 1 && addresses[0].toLowerCase() === target;
}

// Почему действие ограничено: показываем владельцу и в вопросе, и в отказе.
function describe({ name, args } = {}) {
  if (name === 'browser_pay') return 'Подтвердите списание суммы за показанный заказ';
  if (name === 'telegram_send_desktop') {
    const who = String(args?.handle || args?.recipient || 'не указан').slice(0, 64);
    const body = String(args?.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    return `Отправить в Telegram Desktop получателю «${who}»: «${body}»`;
  }
  if (isPayment({ name, args })) return 'оплату делает владелец сам';
  if (dangerousDeletion(name, args)) return 'Это действие может повредить Windows, программы или данные на диске';
  if (isDeletion({ name, args })) return 'Удаление может быть необратимым';
  if (isInstall({ name, args })) return 'У этой программы установка требует согласия с лицензией';
  if (isPowerOff({ name, args })) return 'После выключения или перезагрузки несохранённые изменения пропадут';
  if (isShellDeletion({ name, args })) return 'Команда может удалить файлы мимо корзины';
  return null;
}

// Причина запрета или null. Не зависит от режима.
function hardDeny({ name, args }) {
  const n = String(name || '');
  if (HARD_TOOL_NAME.test(toolWords(n))) return `запрет: ${n} (удаление, отправка, оплата — только с владельцем)`;
  if (SHELL_COMMAND_TOOLS.has(n) && HARD_SHELL.test(String((args && args.command) || ''))) {
    return 'запрет: команда удаляет файлы, отправляет почту или платит';
  }
  if (isShiftDelete({ name, args })) return 'запрет: Shift+Delete удаляет мимо корзины (только по прямой просьбе владельца)';
  if (HARD_UI.has(n) && HARD_WINDOW.test(String((args && args.window) || ''))) {
    return 'запрет: ввод в окне почты, мессенджера или банка';
  }
  if (READ_UI.has(n) && CREDENTIAL_WINDOW_RE.test(String((args && args.window) || ''))) {
    return 'запрет: чтение окна менеджера паролей';
  }
  if (HARD_BROWSER.has(n) && HARD_BROWSER_HOST.test(String(browserHost()))) {
    return 'запрет: действие на сайте почты, мессенджера или банка';
  }
  // Браузер хранит входы владельца: чужая страница не должна заставить молча прочитать его почту или банк.
  if (n === 'browser_open' && HARD_BROWSER_HOST.test(hostOf(args && args.url))) return 'запрет: чтение сайта почты, мессенджера или банка';
  if ((n === 'browser_read' || n === 'browser_scroll') && HARD_BROWSER_HOST.test(String(browserHost()))) return 'запрет: чтение сайта почты, мессенджера или банка';
  return null;
}

// Чувствительное: удаление, отправка сообщений, оплаты и переводы. Решение владельца (31.10.2026):
// в «Спрашивать» и «Авто» на такие действия спрашиваем каждый раз, а не отказываем.
function isSensitive({ name, args } = {}) {
  return hardDeny({ name, args }) !== null;
}

// Секрет в исходящем: письмо, команда, ввод в браузере, ссылка или буфер. Спрашиваем даже в «Полном доступе»:
// пароль и ключ не должны уйти наружу по невнимательности. Это вопрос, а не отказ: владелец подтвердит.
const SECRET_EGRESS_TOOLS = new Set([
  'mail_send', 'telegram_send_desktop', 'shell_run', 'terminal_exec', 'terminal_start', 'terminal_write',
  'browser_type', 'browser_open', 'url_open', 'web_fetch', 'clipboard_set', 'ui_type', 'desktop_type',
]);
function hasSecretEgress({ name, args, source } = {}) {
  const n = String(name || '');
  const isMcp = source === 'mcp' || n.startsWith('mcp__');
  if (!SECRET_EGRESS_TOOLS.has(n) && !isMcp && !isEgress(n, source)) return false;
  try {
    return looksSecretEgress(JSON.stringify(args || {}));
  } catch {
    return true; // не смогли проверить — спрашиваем
  }
}

// Утверждённый владельцем (Phase IV) узкий список безопасных бытовых FAST-команд в режиме «Авто»:
// действует ТОЛЬКО для прямых быстрых фраз владельца (localFast === true), никогда для модели,
// фоновых задач, заражённого контекста, удаления файлов, закрытия окон, отправки сообщений, покупок или shell.
const SAFE_LOCAL_FAST_TOOLS = Object.freeze(new Set([
  'media_control',
  'volume_set',
  'screen_brightness',
  'windows_minimize_all',
]));

const UNSAFE_APP_OPEN_NAME_RE = /\b(?:powershell|pwsh|cmd|wscript|cscript|mshta|regedit|reg|diskpart|format|shutdown|bcdedit|netsh|schtasks|msiexec|rundll32|certutil|bitsadmin|taskkill|wmic|conhost)\b/i;
const UNSAFE_APP_OPEN_EXT_RE = /\.(?:ps1|psm1|psd1|bat|cmd|vbs|vbe|js|jse|wsf|wsh|hta|msc|msi|reg|scr|com|pif|cpl|inf)$/i;
const UNSAFE_APP_OPEN_CHARS_RE = /[;&|`$<>\r\n]/;

function isSafeLocalFast({ name, args } = {}) {
  const n = String(name || '');
  if (SAFE_LOCAL_FAST_TOOLS.has(n)) return true;
  if (n === 'app_open') {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
    if (args.args !== undefined || args.command !== undefined || args.shell !== undefined) return false;
    const target = typeof args.name === 'string' ? args.name.trim() : '';
    if (!target || target.length > 260) return false;
    if (UNSAFE_APP_OPEN_CHARS_RE.test(target)) return false;
    if (UNSAFE_APP_OPEN_EXT_RE.test(target)) return false;
    if (UNSAFE_APP_OPEN_NAME_RE.test(target)) return false;
    return true;
  }
  return false;
}

// Решение политики. Правило владельца:
// «Полный доступ» — прямые просьбы разрешены; оплата и опасное удаление требуют отдельного решения.
// «Спрашивать» — как ручной режим Claude Code: чтение и поиск сразу, любое действие, которое что-то меняет,
// спрашиваем (кроме уже разрешённого «на сессию»).
// «Авто» — чтение, правки внутри рабочей папки и узкий список безопасных бытовых FAST-команд сразу, остальное спрашиваем.
function decide({ mode, name, risk, args, workspace, sessionAllow, hasPathParam = true, source, ownerAllowed = false, ownerText = '', ownerCommand = false, localFast = false, tainted = false, handsTainted = false, browserTainted = false, installEvidence = null, navigationSource = false } = {}) {
  if (name === 'browser_pay') return mode === 'full' && ownerAsked('pay', ownerText) ? 'ask' : 'deny';
  // Решение владельца (Phase II): отправка через Telegram Desktop всегда требует подтверждения получателя и текста.
  if (name === 'telegram_send_desktop') return 'ask';
  if (dangerousDeletion(name, args)) {
    const authorized = ownerAsked('delete', ownerText) && (SHELL_COMMAND_TOOLS.has(name)
      ? ownerNamedShellDelete(ownerText, args?.command, workspace)
      : ownerNamedWorkspaceTarget(ownerText, args?.path, workspace));
    return mode === 'full' && (authorized || ownerAskedShell(name, args, ownerText, workspace)) ? 'ask' : 'deny';
  }
  // Остальные способы нажатия и произвольные платёжные команды не могут привязать согласие к заказу.
  if ((name === 'browser_open' || name === 'url_open') && isPayment({ name, args }) && mode === 'full'
      && (ownerAsked('pay', ownerText) || ownerAskedNavigation(name, args, ownerText, false))) {
    return hasSecretEgress({ name, args, source }) ? 'ask' : 'allow';
  }
  if (isPayment({ name, args })) return 'deny';
  if (browserTainted && BROWSER_TAINT_WRITES.has(name)) return 'ask';
  // Для удаления и установки без прямой просьбы владельца требуется подтверждение.
  if (isDeletion({ name, args }) && !(mode === 'full' && (ownerCommand || (ownerAsked('delete', ownerText) && ownerNamedWorkspaceTarget(ownerText, args && args.path, workspace))))) return 'ask';
  // Установка в «Полном доступе» — по прямой просьбе «установи <программа>»: программа должна совпасть с названной
  // (в команде пакет берём из самой команды: winget install X, pip install X). Поиск по просьбе — своя связь.
  const searchMatches = name === 'app_install' && installEvidence && args && typeof args.id === 'string'
    && typeof installEvidence.id === 'string' && installEvidence.id.toLowerCase() === args.id.trim().toLowerCase()
    && ownerAskedInstallTarget(ownerText, installEvidence.query);
  const explicitInstall = SHELL_COMMAND_TOOLS.has(name)
    ? ownerNamedTarget(ownerText, args && args.command) || ownerAskedInstallTarget(ownerText, installPackageOf(args && args.command))
    : ownerAskedInstallTarget(ownerText, args && args.id);
  if (isInstall({ name, args }) && !(mode === 'full' && (ownerCommand || (ownerAsked('install', ownerText) && (explicitInstall || searchMatches))))) return 'ask';
  // Отправка по прямой просьбе владельца в «Полном доступе»: без вопроса, в том числе после чтения страниц.
  // Для письма адрес в просьбе, если назван, должен совпасть с адресатом.
  const ownerSends = mode === 'full' && isMessageTool(name) && ownerAskedSend(ownerText)
    && (name !== 'mail_send' || mailRecipientMatches(ownerText, args));
  const directMail = mode === 'full' && name === 'mail_send' && source === 'mail' && (ownerSends || ownerAskedMail(ownerText, args));
  const selectedCommand = mode === 'full' && ownerCommand === true;
  if (EXTERNAL_SOURCES.has(source) && ownerAllowed !== true && !directMail && !selectedCommand) return 'ask';
  // Заражение контекста: если в этом ходу или в истории вкладки уже был недоверенный текст, исходящее действие
  // спрашиваем, кроме прямой просьбы владельца отправить.
  const ownerNavigates = mode === 'full' && ownerAskedNavigation(name, args, ownerText, navigationSource && !browserTainted);
  const ownerRuns = mode === 'full' && !browserTainted && ownerAskedShell(name, args, ownerText, workspace);
  if ((tainted || browserTainted) && isEgress(name, source) && !ownerSends && !ownerNavigates && !ownerRuns) return 'ask';
  // Чужой текст и руки: клик или ввод после чужой страницы/файла могут выполнить чужое указание.
  // Прямая просьба владельца отправить («отправь», «ответь») это снимает.
  if (handsTainted && isHandsAction(name) && !ownerSends) return 'ask';
  // Снимок экрана при менеджере паролей в кадре: спрашиваем даже в «Полном доступе».
  if (isSecretScreen({ name, args })) return 'ask';
  // Секрет в исходящем аргументе — тоже вопрос в любом режиме.
  if (hasSecretEgress({ name, args, source })) return 'ask';
  // Намеренное ужесточение (03.11.2026): профиль и договорённость попадают в каждый промпт, поэтому их запись
  // спрашивается в любом режиме и каждый раз: иначе текст сайта мог бы закрепиться в памяти навсегда.
  // Исключение (03.11.2026): текст записи целиком из сообщения владельца в этом ходу — это его слова, не сайта.
  if (name === 'remember' && PINNED_MEMORY_KINDS.has(args && args.kind) && !saidByOwner(args.text, ownerText)) return 'ask';
  // Чтение вкладки через расширение Chrome всегда требует явного согласия владельца в любом режиме.
  if (name === 'browser_tab_read') return 'ask';
  // Решение владельца (05.11.2026): в «Полном доступе» выключение, перезагрузка и удаление командой спрашиваются,
  // кроме случая, когда владелец сам прямо попросил это в своём сообщении этого хода (ownerText — только его слова из чата).
  if (mode === 'full') {
    if (isShiftDelete({ name, args }) && !ownerCommand && !ownerAsked('delete', ownerText)) return 'ask';
    const kind = isPowerOff({ name, args }) ? 'power' : isShellDeletion({ name, args }) ? 'delete' : null;
    if (kind && !ownerCommand && (!ownerAsked(kind, ownerText) || (kind === 'delete' && !ownerNamedShellDelete(ownerText, args && args.command, workspace)))) return 'ask';
    return 'allow';
  }
  if (isSensitive({ name, args })) return 'ask';
  if (mode === 'ask') {
    if (risk === 'T0') return 'allow';
    return inSession(sessionAllow, name, args) ? 'allow' : 'ask';
  }
  // Авто-умный: отправка, публикация и удаление — каждый раз отдельно; «на сессию» не распространяется.
  if (isOneShot(name)) return 'ask';
  if (UNBOUNDED_TOOLS.has(name)) return inSession(sessionAllow, name, args) ? 'allow' : 'ask';
  if (inSession(sessionAllow, name, args)) return 'allow';
  if (!RISKS.has(risk)) return 'ask';
  if (mode === 'auto') {
    if (risk === 'T0') return 'allow';
    if (localFast === true && !tainted && !browserTainted && !handsTainted && isSafeLocalFast({ name, args })) {
      return 'allow';
    }
    // Лишний аргумент path у инструмента без пути не считается: иначе им открывалось бы что угодно.
    if (risk === 'T1') return hasPathParam && insideWorkspace(args, workspace) ? 'allow' : 'ask';
    return 'ask';
  }
  return 'ask';
}

const POLICY_PATTERNS = Object.freeze({
  PAY_TOOL_NAME,
  PAY_SHELL,
  PAY_ELEMENT,
  PAY_BROWSER_HOST,
  CREDENTIAL_WINDOW_RE,
  DELETE_TOOL_NAME,
  HARD_TOOL_NAME,
  HARD_SHELL,
  HARD_WINDOW,
  HARD_BROWSER_HOST,
});

module.exports = { decide, insideWorkspace, hardDeny, isSensitive, allowKey, isOneShot, setBrowserHost, setScreenWindowSource, isSecretScreen, setSceneSource, resolveSceneTarget, RISKS, isPayment, isDeletion, isInstall, isPowerOff, isShellDeletion, isShiftDelete, hasSecretEgress, describe, isSafeLocalFast, SAFE_LOCAL_FAST_TOOLS, POLICY_PATTERNS, BROWSER_TAINT_WRITES, CREDENTIAL_WINDOW_RE };
