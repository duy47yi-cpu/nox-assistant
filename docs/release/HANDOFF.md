# Состояние релиза Nox Assistant

Срез от 5 декабря 2026 года (после инженерного прогона, редизайна быстрого чата и чистой Windows-сборки). Рабочая папка `D:\nox-release`. База `main` на `734f2c8` с сохранёнными правками владельца и исправлениями этого цикла — рабочее дерево не очищать.

**Текущий статус готовности: `CLOSED BETA`** (для закрытого тестирования Windows-сборки в режиме BYOK / локального сервера). Публичный платный релиз заблокирован только внешними инфраструктурными/дистрибуционными задачами **R-06** и **R-07**.

- [Карта исполнения](PROJECT_MAP.md) и [карта файлов](../../AGENTS.md).
- [Матрица функций](FEATURE_MATRIX.md) и [замеры](TEST_RESULTS.md).
- [Блокеры](RELEASE_BLOCKERS.md), [план](RELEASE_PLAN.md) и [приёмка](RELEASE_CHECKLIST.md).
- [Решения по коду и исследования конкурентов](DECISIONS.md).

## Что закрыто в этом цикле

1. **Быстрый чат переработан в стиле Claude Desktop Quick Entry** (`renderer/mini.html`, `renderer/mini.css`, `renderer/mini.js`, `main.js`): единая тёмно-синяя капсула в палитре Nox (с поддержкой всех 32 тем), живая мини-сфера `wire`, авто-высота поля ввода и окна до 680 px от верхнего якоря без системных скроллбаров и без обрезания кнопок «Разрешить / Отклонить».
2. **Исправлен баг возврата в чат из быстрого чата (`reopened: false`)** в `renderer/aether/store.js` (`quick_open_chat` принудительно вызывает `selectChat(..., { force: true })`). Оба живых прогона `quick-chat-qa.js` (обычный и `--busy`) теперь `ok: true`.
3. **Найден и закрыт P0-баг IPC на Windows** в `src/control/stop.js` (`isTrustedWindowDocument`): при запуске с маленькой буквой диска (`d:\...`) сравнение с `file:///D:/...` отклоняло все IPC-вызовы окна. Также исправлено сравнение URL в `scripts/check-packaged-startup.cjs`.
4. **Закрыт блокер приватности R-13** (`src/agent/illustrations.js`, `main.js`, `settings-view.js`): автоматическая отправка тем в `commons.wikimedia.org` выключена по умолчанию и вынесена в явный переключатель в «Настройки → Основные и доступ».
5. **Закрыт живой прогон R-03**: двухфазный перезапуск реального Electron с битым `conversation.json` сохранил исходные 36 байт в `conversation.json.damaged-*` и восстановил новую переписку после рестарта.
6. **Закрыт R-01 (чистая Windows-сборка)**: `npm run dist` (код `0`), `verify-win-package.js` (**773/773** файла ASAR без расхождений), `check-packaged-startup.cjs` (**код `0`**, старт `Nox Assistant.exe` за 2053 мс, IPC и `nox-browser-bridge` активны, `window.png` 1200×720 проверен).
   - `apps/jarvis-desktop/dist/Nox Assistant Setup 0.1.0.exe` (`139 257 391` байт, `NotSigned`), SHA-256: `00A5811189FC406A8C872645F758E9B3A29E2E7A5279F7B399C20D9CCA1F8563`.
7. **Итоговые тесты зелёные**: `jarvis-desktop` **2815/2815**, `nox-server` **59/59**, `nox-browser-bridge` **18/18**, локальный бенчмарк **48/48**, живые `startup`, `account-qa`, `plan-resume-qa` (11/11), `full-qa` (`aether` 40/40, `commands` 15/15, `connections` 12/12), `quick-chat-qa` (normal + busy).

## Где продолжить (путь к RELEASE CANDIDATE → RELEASE READY)

1. **R-07 (дистрибутив Windows)**: добавить `.ico` в `build.win.icon` (`apps/jarvis-desktop/package.json`), настроить сертификат подписи Authenticode, прогнать чистую установку `Nox Assistant Setup 0.1.0.exe`, обновление поверх прежней версии и удаление на одноразовой Windows.
2. **R-06 (публичный сервер и аккаунты)**: развернуть `apps/nox-server` за HTTPS, дописать подтверждение почты, сброс пароля, оплату и удаление аккаунта, затем собрать публичный пакет с подтверждённым адресом:
   ```powershell
   npm run dist -- '-c.extraMetadata.noxServerUrl=https://nox.example.test'
   ```
3. **R-08 / R-09**: проверить локальные веса голоса и физический микрофон на чистой Windows; с согласия владельца обновить dev-зависимости из `npm audit` и повторить сборку.

---

## Phase II — Ход реализации (Пакет C: B1–B6)

### Этап B1 (P-01): Первопричины задержек и критические исправления — ЗАВЕРШЁН
- **Исправлено**:
  - `src/brain/deepseek.js`, `apps/nox-server/models.js`: пустой `levelFields: {}` в `fast/low` больше не блокирует `reasoning: 'off'`; в `result.stats` добавлен замер `ttftMs`.
  - `src/music/intent.js`, `src/music/context.js`, `src/tools/media.js`: исправлена регулярка повелительных форм («Включи музыку», «запусти музыку», «продолжи плейлист», «возобнови музыку») с защитой от отрицаний и вопросов; добавлен быстрый SMTC-first (`probeMediaSession`, возобновление плеера на паузе через `media_control` без скрейпинга YouTube).
  - `src/shortcuts/offline.js`, `src/shortcuts/scenarios.js`: «поставь на паузу» и «пауза» при неактивной читалке вслух управляют `media_control`, не перехватываясь `read_clipboard_aloud`.
  - `src/tools/system.js`: `detectDefaultBrowserExe()` читает системный браузер Windows (`UserChoice` → `ProgId`, кэш 60 с); `OPEN_SCRIPT` быстро активирует и подтверждает уже открытые single-instance приложения без 3-секундного простоя; `probeBrowserWindow` проверяет быстрый `MainWindowTitle` до загрузки тяжёлого `UIAutomationClient`.
  - `src/tools/desktop.js`, `src/tools/windows-close.js`, `main.js`: `desktopToolsFactory` и `windowsCloseTools` переведены на тёплый `psHost.run`, защищены `Add-Type` и `return` для повторного запуска, добавлен быстрый список `keepPids` без медленного WMI и параметр `except` для «сверни/закрой всё кроме X».
  - `src/perf/metrics.js` (зарегистрирован в `AGENTS.md`): трекер критического пути `TurnTimer` и расчёт `p50/p95/p99`.
  - `tests/code-test.test.js`: добавлен ретрай `rmSync` против Windows `EPERM` под параллельной нагрузкой.
- **Замеры на машине владельца (до → после)**:
  - Дефолтный браузер: LibreWolf (ошибка) → `msedge.exe` (реальный Windows `UserChoice`), холодный `128.98 мс`, тёплый из кэша **p50 `0.09 мс` / p95 `0.11 мс` / p99 `0.11 мс`**.
  - Оконная команда `windows_minimize_all` (dry-run с `except`): холодный PS + WMI **p50 `764 мс` / p95 `780 мс` / max `893 мс`** → тёплый `psHost` без WMI **p50 `13.56 мс` / p95 `16.46 мс` / p99 `16.46 мс`** (**~56× быстрее**).
  - SMTC-проверка активного плеера (`probeMediaSession`): **p50 `6.85 мс` / p95 `76.23 мс`** (на живой машине обнаружена активная сессия).
- **Тесты**: `tests/phase2-b1.test.js` + 12 связанных наборов (`113/113` PASS, код `0`), `apps/nox-server` (`59/59` PASS, код `0`). Контрольный RC `Nox Assistant Setup 0.1.0.exe` не тронут.

### Этап B2 (P-02): Intelligence Router и Dynamic Tool Selection — ЗАВЕРШЁН
- **Добавлено и подключено**:
  - `src/router/intelligence.js` (в `AGENTS.md`): маршрутизация `FAST / CHAT / SEARCH / AGENT / ARTIFACT`, естественный разбор перефразировок/опечаток («запусти интернет», «открой мой обычный браузер», «открй браузер», «Сверни всё, кроме Telegram», «Оставь только окно Nox», «Открой Telegram и браузер», «Закрой окна, кроме Telegram» с обязательным подтверждением T2), строгие предохранители от вопросов, цитат и отрицаний, плюс компактный LLM-классификатор при низкой уверенности (`classifyRouteWithBrain`, maxTokens 80, таймаут 2 с).
  - `src/tools/discovery.js` (в `AGENTS.md`): Capability Groups + `selectToolsForRoute` + мета-инструмент `tools_discover` (T0) для догрузки групп на лету без ослабления реестра и политик доступа.
  - `src/agent/loop.js`, `main.js`: `COMPACT_CHAT_PROMPT` (~1.1 КБ) и `COMPACT_SEARCH_PROMPT`, событие `route_selected`, динамический подбор схем в `_toolSpecs()`, поддержка `tools_discover` и запись `route`/`ttftMs` в `turns.jsonl`.
- **Замеры (до → после)**:
  - Задержка классификации `routeTurn`: **p50 `3.14 мс` / p95 `20.98 мс` / p99 `20.98 мс`** (SLO ≤150 мс).
  - Схемы инструментов в чистом `CHAT`: **79 инструментов (~44 КБ) → 0 инструментов (0 байт)**; промпт **~46.4 КБ → ~1.1 КБ** (~−98% входного служебного объёма).
  - Схемы инструментов в `SEARCH`: **79 инструментов (~44 КБ) → 8 инструментов (~4.1 КБ)**.
  - Все 9 контрольных бытовых фраз и перефразировки: было **1/9 FAST**, стало **9/9 FAST** (а смешанные запросы вроде «открой браузер, покажи новости и напиши другу» корректно идут целиком в `AGENT`).
- **Тесты**: `tests/phase2-b2.test.js` + `phase2-b1.test.js` + `tool-groups.test.js` + `project-map.test.js` + `shortcuts-offline.test.js` + `quick-actions.test.js` + `music-context.test.js` (`57/57` PASS, код `0`).

### Этап B3 (P-03): Модульная поисковая инфраструктура и изолированный браузер — ЗАВЕРШЁН
- **Добавлено и подключено**:
  - `src/search/providers.js` и `src/search/engine.js` (в `AGENTS.md`): модульные провайдеры `brave` (`BRAVE_SEARCH_API_KEY`), `searxng` (`NOX_SEARXNG_URL`), `llm_native`, `google_news` (бесплатно без ключа), `wikipedia` (бесплатно без ключа), `wikimedia` (бесплатно без ключа с лицензией и автором); разделение `webSearch / newsSearch / imageSearch`, параллельный опрос, дедупликация с чередованием справочника и новостей, TTL-кэш 5 мин, per-provider backoff при 429/403/202, честный отказ `ok: false` при падении всех провайдеров и полная отмена по `AbortSignal`.
  - `src/tools/web.js`: подключение `searchEngine` в `web_search` и `web_research`, новый инструмент `web_images` (T0), извлечение `publishedAt` в `web_fetch`; сохранена полная совместимость с legacy-тестами `tests/web.test.js`.
  - `src/tools/browser.js`, `main.js`: авто-выгрузка скрытого окна `BrowserPage` по простою (`idleMs = 2 мин`), `suspendIfHidden()` / `close()` в `before-quit` и инструмент `browser_show` (`enableReveal: true`).
- **Живые замеры поиска на машине владельца (до → после)**:
  - «главные новости сегодня»: было **0 результатов за 885 мс** → стало **5 dated новостей за 171 мс** (`0.01 мс` из кэша).
  - «Кто сейчас президент Казахстана»: **5 результатов за 546 мс** (`0.01 мс` из кэша, Google News + Wikipedia, подтверждён Токаев).
  - «Челябинск население»: было **0 результатов за 3 727 мс** → стало **5 результатов за 1 393 мс** (`0.03 мс` из кэша, Wikipedia + Google News).
  - «Wi-Fi 7 standard» (EN): **5 результатов за 1 517 мс**.
  - Поиск изображений «Chelyabinsk»: **4 проверенных фото с лицензиями за 319 мс** (`0.02 мс` из кэша).
- **Тесты**: `tests/phase2-b3.test.js` + `web.test.js` + `browser.test.js` + `project-map.test.js` + `research-sources.test.js` (`64/64` PASS, код `0`).

### Этап B4 (`P-04`: Живая активность, адаптивный ответ, подбор фото и быстрый Markdown) — ВЫПОЛНЕН
- `src/agent/activity.js`: версионированный поток `ActivityEvent v1` (`seq`, `eventId`, `taskId`, маскирование секретов, терминальная защита) и строгий валидатор адаптивных блоков (`image_gallery` bento/strip/single, `fact_table`, `pros_cons`, `callout` — без произвольного HTML/JS).
- `src/agent/illustrations.js`: фильтр не-визуальных тем (код/JS/Python/квантовая физика), нормализация предложного падежа городов («о Челябинске» → `Челябинск`, «о Казани» → `Казань`), режим галереи на 3 фото и live-колбэк `onReady`.
- `src/agent/loop.js` и `src/agent/sources.js`: реальная эмиссия `activity` на каждом этапе (`accepted`, `route.selected`, `search.*`, `page.read`, `images.ready`, `tool.*`, `artifact.ready`, `task.*`) и сохранение валидированных `blocks` в `done` и истории.
- `renderer/aether/store.js`, `components/chat-view.js`, `markdown.js`, `icons.js`, `aether.css`: дедупликация `activity` по `eventId`/`seq`/`taskId`, живые находки и 2-фото полоса во время поиска, Bento-галерея (3 фото + бейдж `+N`) через CSP-безопасные `data:` миниатюры, таблицы фактов, плюсы/минусы, callout, значок маршрута и инкрементальный стриминг Markdown (`renderStreamingMarkdown`: **10.55 мс** против **44.34 мс** на 679 токенах / 40 абзацах — **4.2× быстрее**, 13 182 переиспользований блоков).
- **Тесты**: `tests/phase2-b4.test.js` + `chat-illustrations.test.js` + `project-map.test.js` + `research-sources.test.js` + все `*aether*.test.js` + `phase2-b1..b3` (`83/83` PASS, код `0`).

### Этап B5 (`P-05`: Оптимизация трея, памяти и фонового CPU) — ВЫПОЛНЕН
- `src/control/tray-lifecycle.js`: машина состояний выгрузки тяжёлого интерфейса после 25 с простоя в трее (переопределяется `NOX_TRAY_UNLOAD_MS`) с защитой от выгрузки при активном голосе, ходе или ожидающем подтверждении.
- `main.js`: ленивое создание `miniWin` (экономия ~99 МБ при старте + автовыгрузка через 30 с простоя), выгрузка `BrowserWindow` и очистка кэшей `session` при простое в трее, безопасное восстановление окна (`showWindow` / `startDictation` / повторная доставка ожидающих подтверждений), тихий старт `--hidden` / `NOX_START_HIDDEN=1`, встроенный GPU-поток (`in-process-gpu` + `force-gpu-mem-available-mb=32`), явные пункты меню трея («Свернуть в трей» / «Показать окно» / «Полностью выйти»).
- `src/tools/ps-host.js`: добавлены `closeIfIdle()`, `setIdleMs(ms)` и `isRunning()`; при уходе в трей TTL PowerShell сжимается и процесс закрывается автоматически (экономия ~83 МБ).
- `renderer/fx-canvas.js`, `renderer/orb-nox.js`, `renderer/aether/orbs-extra.js`: пауза холостых 60fps canvas-циклов при `blur` окна (0% CPU вкладки на втором мониторе при работе/играх).
- **Живые замеры на настоящем Electron (временный `NOX_DATA_DIR`)**:
  - Скрытый старт в трее: **197.9 МБ WS** (156.3 МБ Private, 2 процесса, **0.00% CPU**) против **652.5 МБ** до правок (**-69.7%**).
  - Трей после открытия и закрытия окна (после выгрузки): **290.8 МБ WS** (2 процесса, 0 окон, 0 PowerShell, **0.10% CPU**) против **652.5 МБ** до правок (**-55.4%**, пробуждение окна из трея за **221 мс**).
  - Видимое окно в простое: **413–496 МБ WS** против **652.4 МБ** до правок; при потере фокуса CPU вкладки падает с 2.77% до **0.00%**.
- **Тесты**: `tests/phase2-b5.test.js` + `orbs-extra.test.js` + `orb-life.test.js` + `project-map.test.js` (`28/28` PASS, код `0`).

### Этап B6 (`P-06`: Многошаговая оркестрация, Telegram Desktop и презентации с визуальной проверкой) — ВЫПОЛНЕН
- `src/agent/orchestrator.js` и `src/agent/loop.js`: зависимостное пакетирование `planRoundBatches` (независимые `T0`-чтения в смешанном раунде идут параллельно, действия с эффектом — последовательно с сохранением порядка в истории) + идемпотентный страж `createIdempotencyGuard` для one-shot исходящих действий.
- `src/tools/messenger.js`, `src/policy/modes.js`, `main.js`, `src/tools/discovery.js`, `renderer/shared.js`, `src/deals/deals.js`: канал `Telegram Desktop` (`messenger_contacts` с жёсткой защитой от угадывания при 0 или >1 контакте + `telegram_send_desktop`, всегда `ask` даже в `full`, `isOneShot = true`, превью получателя и текста, анти-дублирование).
- `src/tools/pptx.js` и `src/tools/documents.js`: темы (`nox`, `navy`, `light`), 8 раскладок (`list`, `agenda`, `cards`, `two_column`, `table` с нативным `<a:tbl>`, `stats`, `bars`, `image_split` с локальными PNG/JPEG), строгий валидатор `verifyPptxQuality` (границы слайда, нулевые перекрытия, оценка переполнения текста, проверка медиа, запрет VBA/OLE и внешних ссылок) и `renderPptxPreviewHtml`.
- **Визуальная проверка презентации «Современные Wi-Fi сети»**: отрендерены 4 PNG-слайда (`cover`, `stats`, `table`, `bars`) в реальном Electron 1280×720 и проверены глазами (`read_file`) — чистая иерархия, контрастная таблица и диаграммы без наложений и обрезаний.
- **Тесты**: `tests/phase2-b6.test.js` + `phase2-b4.test.js` + `pptx.test.js` + `documents.test.js` + `loop.test.js` + `modes.test.js` + `policy.test.js` + `project-map.test.js` (`82/82` PASS, код `0`).

### Финальный независимый QA-аудит и полная регрессия Phase II — ЗАВЕРШЕНЫ
- **Независимое read-only QA/Security-ревью** выявило 3 P0, 5 P1 и 6 P2 дефектов; все 14 исправлены и закрыты регрессионными тестами в `tests/phase2-acceptance.test.js`:
  - **P0-1 (`src/tools/messenger.js`)**: добавлена обязательная проверка `GetForegroundWindow() == $p.MainWindowHandle` и верификация заголовка открытого чата через Windows UI Automation (`Test-TgChatMatch`) до вставки текста и нажатия Enter, добавлен процесс `Kotatogram`; `verify()` больше не штампует `confirmed` без `chatVerified === true` (возвращает честный `unknown`).
  - **P0-2 (`src/tools/discovery.js`)**: `capabilityOf()` теперь принимает объект инструмента и по `tool.source === 'mcp'` гарантированно относит все MCP-инструменты к группе `mcp` (устранены коллизии префиксов и потеря MCP-серверов); в группы добавлены `list_reminders`, `cancel_reminder`, `deals_hanging`, `skills_list` и `pc_shutdown`.
  - **P0-3 (`src/router/intelligence.js`, `src/shortcuts/scenarios.js`)**: предохранители вопросов, цитат/кавычек и отрицаний (`"закрой все окна"`, `«выключи экран»`, `"я ухожу"`, `«босс идёт»`, `не надо, закрой окна и выключи звук`) применяются ДО вызова `resolveLocalTurnAsync` и в `passesProseGuardrails`.
  - **P1-1 (`main.js`, `renderer/aether/store.js`)**: клик по уведомлению о подтверждении вызывает `showWindow()` (поднимая выгруженное окно); повторная доставка при пробуждении окна оборачивает записи в `{ type: 'approval_request', ...pending }`, а `store.loadInitial()` дополнительно подтягивает `listApprovals`.
  - **P1-2 (`renderer/aether/store.js`)**: добавлен ограниченный набор `closedRunIds` и защита привязки `activeTurn.runId`, чтобы поздние `activity`/`text`/`done`-события завершённого или прерванного хода не портили новый ход.
  - **P1-3 (`src/tools/documents.js`)**: `imagePath` в PPTX теперь жёстко ограничен рабочей папкой через `lstatSync` (отказ на симлинки) + `realpathSync` даже в `full` (`unrestricted`) режиме, с проверкой лимита `<= 2 МБ` ДО вызова `fs.readFileSync`.
  - **P1-4 (`src/tools/profiles.js`, `main.js`, `src/commands/store.js`, `renderer/aether/store.js`, `renderer/aether/components/chat-view.js`, `src/policy/taint.js`)**: `telegram_send_desktop` добавлен во все списки исключений автономии, команд, сохранения команд и `taint` (в дополнение к безусловному `ask` в `modes.js`).
  - **P1-5 (`main.js`)**: скрытое окно, поднятое из трея ради голосовой диктовки, повторно взводит `trayLifecycle.notifyHidden()` в `ensureMainWindow({ show: false })` и `stopDictation()`.
  - **P2-1..P2-6 (`src/agent/loop.js`, `src/agent/orchestrator.js`, `src/search/engine.js`, `src/search/providers.js`, `renderer/shared.js`, `src/tools/terminal.js`, `src/memory/secrets.js`, `src/tools/browser.js`, `src/tools/system.js`)**: исправлен одиночный `nox-block` (`typeof replyText === 'string'`), убраны утечки имён поисковых провайдеров/env-переменных и хоста `do-ai.run`, `BRAVE_*` исключён из окружения терминала, расширена маскировка URL userinfo/query-секретов/ключей в `maskSecretText`, исправлен `currentTitle()` для закладок `BrowserPage`, MCP send-инструменты добавлены в `createIdempotencyGuard`, убрана утечка `abort`-слушателя в `runPowerShell`, и `tools_discover` заблокирован в `_resolveTool` при `allowDynamicDiscovery === false`.
- **Итоговый полный прогон всех тестов (изолированный временный `NOX_DATA_DIR`)**:
  - `apps/jarvis-desktop` (`node --test`): **2 854 / 2 854 PASS** (0 падений, 0 пропусков, 58 сьютов, код `0`).
  - `apps/nox-server` (`node --test`): **59 / 59 PASS** (код `0`).
  - `apps/nox-browser-bridge` (`node --test`): **18 / 18 PASS** (код `0`).
  - **Всего по репозиторию**: **2 931 / 2 931 PASS (код `0`)**.
- **Контрольная точка сохранена**: `apps/jarvis-desktop/dist/Nox Assistant Setup 0.1.0.exe` (`139 257 391` байт) не перезаписывалась; `git commit`, `git push`, смена версии и пересборка установщика не выполнялись — ждём отдельного решения владельца.

---

## Phase III — Живая продуктовая валидация и новый компосер — ЗАВЕРШЕНЫ

- **Новый компосер (по референсу владельца)** (`renderer/aether/icons.js`, `renderer/aether/components/composer.js`, `renderer/aether/calm.css`): тёмная стеклянная капсула с морозным инеем по краям (`.ae-composer-frost`), `+` и `✦ Быстрая кратко ⌄` слева, `🛡 Агент`, контрастная круглая кнопка голоса с волной и круглая кнопка отправки/красного стопа справа; совместимо со всеми 32 темами и a11y (`model-pick-layout`, `aether-a11y`, `agent-save-ui`, `themes`).
- **Живой прогон через реальный Electron и настроенную LLM** (35 основных и незнакомых ходов + перепроверка фиксов в изолированном временном `NOX_DATA_DIR`, без чтения `.env` и реальной `data/`):
  - `CHAT` (13 ходов): классификация p50 `16 мс`, TTFT p50 **`433 мс`** (`379–846 мс` для чистого чата), полный ответ p50 **`1.61 с`**.
  - `SEARCH` (после фиксов): «Кто сейчас президент Казахстана?» — `12.2 с`, `web_research`, 3 источника (`akorda.kz` от 3–5.12.2026); «Расскажи мне о Челябинске» — `14.4 с`, живая 2-фото полоса на `1.8 с` и 3-фото Bento-галерея с лицензией `CC0`.
  - `ARTIFACT`: «Создай презентацию про Wi-Fi» — `14.9 с`, 11 проверенных слайдов (`Wi-Fi.pptx`).
  - Живой стоп (`#sendBtn.is-stop`) и немедленный следующий ход (`17 * 23` → `391` за `434 мс`) работают без залипания и без хвостов старого хода.
- **8 реальных багов, найденных и закрытых в ходе живого прогона**:
  1. `renderer/aether/store.js`: `task.completed` закрывал `runId` до `done` и отбрасывал фото/источники/финализацию хода.
  2. `src/agent/activity.js`: `safeStr` маскировал 64-символьные SHA-256 `id` миниатюр как секреты (заменено на строгий `safeThumbId`).
  3. `src/agent/illustrations.js`: `licenseUrl()` отбрасывал `/deed.en`, а `matchImage` не сопоставлял русские фото с английскими описаниями на Wikimedia Commons; таймаут галереи поднят до `4.5 с`.
  4. `src/router/intelligence.js`: `SEARCH_RE` был регистрозависим и не ловил «Расскажи мне о Челябинске» / «Расскажи кратко о Казани»; окно `lastTurnUsedTools` расширено до 8 сообщений.
  5. `src/memory/secrets.js`: публичные URL Википедии давали ложное срабатывание детектора секретов на `web_fetch`.
  6. `main.js`: `COMPACT_SEARCH_PROMPT` усилен явным требованием вызывать поиск до ответа на актуальные вопросы.
  7. `src/agent/loop.js`: `compactOld()` сохраняет компактные топ-5 `{ title, url }` и `path` для контекстной непрерывности («открой второй»).
  8. `src/agent/loop.js` + `src/tools/discovery.js`: `clarify` добавлен в маршруты, открытый вопрос без 2+ кнопок больше не падает с `неизвестный инструмент: clarify`.
- **Soak-тест стабильности и A/B-оценка `--in-process-gpu`**:
  - `in-process`: 6/6 циклов выгрузки/пробуждения PASS, wake p50 `318 мс`, трей WS `377–392 МБ` (Private `388–413 МБ`), rAF `178.7 fps` (max `11.1 мс`).
  - `separate`: 4/4 циклов PASS, wake p50 `327 мс`, трей WS `427–443 МБ` (**Private `337–382 МБ`**), rAF **`180.0 fps`** (max **`5.7 мс`**) + полная изоляция GPU-песочницы Chromium. Рекомендовано вернуть отдельный GPU-процесс по умолчанию после согласования владельца.
- **Итоговые автоматические тесты после всех правок Phase III**: `apps/jarvis-desktop` **2 854 / 2 854 PASS** (код `0`), `apps/nox-server` **59 / 59 PASS** (код `0`), `apps/nox-browser-bridge` **18 / 18 PASS** (код `0`) — всего **2 931 / 2 931 PASS (код `0`)**. Контрольная точка `Nox Assistant Setup 0.1.0.exe` сохранена без изменений.

---

## Phase IV — Финальная полировка и готовность к закрытой бете — ЗАВЕРШЕНА

- **Отдельный GPU-процесс по умолчанию** (`main.js`): `in-process-gpu` включается только при явном `NOX_GPU_PROCESS=in-process`. Подтверждено живым Electron (`app.getAppMetrics()` → `Browser, GPU, Utility, Tab`, 179.9 fps, 0 пропущенных кадров из 270).
- **Чистый трей без фоновых PowerShell** (`src/tools/ps-host.js`, `main.js`): добавлен `closeWhenIdle` для закрытия хоста сразу по завершении текущего скрипта; `scanNow`/`refreshAppsIfStale`/`ensureInventoryScanned` и `watch.sources.apps` переведены на единый `psHost.run` и не поднимают PowerShell, когда окно выгружено в трей. В трее подтверждено **0 фоновых `powershell.exe`** от Nox (единственный `powershell.exe` в дереве при замере — сам измерительный вызов `sampleProcessTree`), 3/3 циклов выгрузки/пробуждения PASS (wake `351–409 мс`, без роста памяти).
- **Узкий безопасный whitelist `FAST`-команд в режиме `auto`** (`src/policy/modes.js`, `src/commands/runner.js`, `main.js`): только для прямых локальных `FAST`-ходов владельца (`localFast: true`, без taint, не из модели/агента/фона) и только `media_control`, `volume_set`, `screen_brightness`, `windows_minimize_all` и безопасный `app_open` (без `powershell`/`cmd`/`regedit`/скриптов/метасимволов/флагов). Опасные и существенные действия (`windows_close_all`, `app_close`, `app_install`, `pc_shutdown`, `shell_run`, `terminal_exec`, `telegram_send_desktop`, `mail_send`, `browser_pay`, удаление файлов) и любые команды в режиме `ask` по-прежнему требуют подтверждения или запрещены.
- **Adaptive Research Budget (`QUICK` / `STANDARD` / `DEEP`)** (`src/tools/web.js`, `src/search/engine.js`, `main.js`): автоматическая классификация сложности запроса, ранний возврат после набора содержательных источников (`earlyReturn`), `earlyReturnMs` в `SearchEngine`, быстрый честный отказ на HTTP `403`/`429`/`503` и CAPTCHA-заглушках без попыток обхода. Живой замер: «Найди три хороших игровых монитора 27 дюймов 144 Гц» ускорился с **61.1 с → 35.7 с (−41.6%)**, «Расскажи о Челябинске» с **14.4 с → 4.8 с (3.0× быстрее)**.
- **Визуальная полировка UI и диалога** (`renderer/aether/components/chat-view.js`, `approval-card.js`, `store.js`, `calm.css`, `main.js`):
  - Тройное наложение статусов объединено в один спокойный индикатор (`✓ Поиск завершён · N этапов · X с ⌄`) с вложенным спойлером `Подробности`; кнопка копирования скрыта, пока ответ пуст; `messenger_contacts`, `web_images`, `tools_discover` исключены из «Сохранить как команду».
  - Карточка подтверждения показывает человекочитаемую сводку (`Оставить открытым: Telegram`, `Получатель / Сообщение`, `Программа`, `Файл`), а сырой JSON/технические аргументы убраны в свёрнутый `<details>Подробности</details>`.
- **Аудит контекстной преемственности (все 7 фраз владельца)** (`src/router/intelligence.js`): исправлена маршрутизация «Сделай из этого презентацию» (`ARTIFACT`), «Добавь туда фотографии» (`ARTIFACT` после документа), «Открой второй» (`AGENT` с `apps`/`browser`/`web`) и наследование групп инструментов для «Сравни их», «Продолжи», «А что насчёт первого?». Ограничения и план будущей подсистемы **Nox Context Thread** зафиксированы в `docs/release/POST_RELEASE_BACKLOG.md`.
- **Release Security Gate & First-Time User Audit**: проверены на пустом `NOX_DATA_DIR` и покрыты новым набором `tests/phase4-readiness.test.js` (8/8 PASS). Живое сообщение в Telegram «Избранное» не отправлялось — ждёт подтверждения конкретного текста от владельца.
- **Итоговый полный прогон всех тестов**: `apps/jarvis-desktop` **2 862 / 2 862 PASS** (`58 suites`, `114.2 с`, код `0`), `apps/nox-server` **59 / 59 PASS** (код `0`), `apps/nox-browser-bridge` **18 / 18 PASS** (код `0`) — всего **2 939 / 2 939 PASS (код `0`)**. Контрольная точка `Nox Assistant Setup 0.1.0.exe` (`139 257 391` байт) не перезаписывалась.
- **Вердикт**: **GO для закрытой беты (Windows BYOK / локальный сервер)**; **NO-GO для публичного платного релиза** до закрытия R-06 и R-07.
