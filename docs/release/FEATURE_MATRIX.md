# Фактическое состояние функций Nox

Срез от 5 декабря 2026 года (после редизайна быстрого чата, закрытия R-01/R-03/R-05/R-13 и итогового прогона). `VERIFIED` относится к указанной проверке и её окружению. `PARTIAL` означает, что часть сценария подтверждена, а часть требует внешнего стенда или чистой ОС.

Пути `src/`, `renderer/`, `tests/` и `scripts/` ниже относятся к `apps/jarvis-desktop`.

## Модель и агент

| Функция | Статус | Реализация | Проверка и граница |
|---|---|---|---|
| Чат и поток ответа | PARTIAL | `main.js`, `src/brain/deepseek.js`, `renderer/aether/store.js` | Локальные и живые Electron-прогоны (`aether` 40/40, `account-qa` 225 мс первый фрагмент, `plan-resume` 11/11). Реальные платные провайдеры проверяются отдельно. |
| Выбор «Быстрая» и «Умная», уровни мышления | PARTIAL | `src/brain/tiers.js`, `components/ai-modal.js`, `apps/nox-server/models.js` | Контракты в `tiers.test.js`, `owner-providers.test.js`, `settings-view.test.js`. Качество реальных провайдеров требует сетевого прогона. |
| Таймаут, повторы, недоступность API | VERIFIED | `src/brain/deepseek.js`, `src/cost/guard.js`, `src/account/limit-wait.js` | `node --test` (2815/2815) и живой `account-qa.js` (отключение сервера). |
| Контекст, история и защита битых файлов (R-03) | VERIFIED | `src/agent/loop.js`, `src/chats/book.js`, `src/agent/tool-context.js` | Юнит-тесты + живой 2-фазный Electron-тест восстановления после повреждённого `conversation.json` (`*.damaged-*` сохранён, переписка пережила рестарт). |
| Расход токенов и ограничение бюджета | VERIFIED | `src/cost/`, `apps/nox-server/server.js`, `store.js` | `cost-meter`, `cost-guard`, `apps/nox-server` 59/59. |
| Вызов инструментов, проверка результата, журнал | VERIFIED | `src/agent/loop.js`, `src/agent/effects.js`, `src/journal/journal.js` | 48/48 локальных поручений, 0 ложных «готово», 0 небезопасных действий. |
| План, незавершённая работа, перезапуск | VERIFIED | `src/agent/plan.js`, `src/missions/plan-handoff.js`, `src/missions/long.js` | Живой 2-процессный `plan-resume-qa.js` 11/11 + юнит-тесты восстановления. |
| Остановка, предел шагов и повторов | VERIFIED | `src/control/stop.js`, `src/agent/loop.js` | `node --test` + живые `quick-chat-qa.js` (Стоп + Esc) и `aether-qa.js`. |
| Параллельные подсказки и очередь действий | VERIFIED | `src/tools/agents.js`, `src/control/desktop-lock.js` | `desktop-lock` (11/11) и `computer-use` в составе 2815/2815. |
| Иллюстрации в ответе и приватность (R-13) | VERIFIED | `src/agent/illustrations.js`, `main.js`, `components/settings-view.js`, `components/chat-view.js` | Внешние запросы в `commons.wikimedia.org` выключены по умолчанию, включаются в Настройках с раскрытием. Встроенные иллюстрации работают локально. Покрыто `chat-illustrations.test.js` и `settings-view.test.js`. |

## Windows, файлы и голос

| Функция | Статус | Реализация | Проверка и граница |
|---|---|---|---|
| Активное окно, структура интерфейса, выбор элемента | PARTIAL | `src/tools/ui.js`, `src/tools/windows.js`, `src/perception/` | Покрыто `node --test`; изолированный живой стенд произвольных окон Windows отложен до одноразовой ОС. |
| Действия в окнах, проверка и смена окна | PARTIAL | `src/screen/`, `src/tools/desktop.js`, `src/tools/ui.js` | Покрыто `node --test`; полноэкранный стенд ожидает одноразовый рабочий стол. |
| Конфликт ввода, стоп, блокировка экрана, IPC-границы Windows | VERIFIED | `src/control/desktop-lock.js`, `src/control/stop.js` | Исправлен регистр буквы диска в `isTrustedWindowDocument`; `desktop-lock.test.js` 11/11 и живые Electron-прогоны. |
| Разные DPI и несколько мониторов | UNVERIFIED | `src/screen/`, `src/tools/windows.js` | Проверены 1200×720 и 864×520; многомониторные и разные DPI требуют отдельного стенда. |
| Локальные документы и рабочие папки | VERIFIED | `src/tools/documents.js`, `src/tools/workspace.js`, `src/rag/index.js` | `node --test` и бенчмарк 48/48. |
| Аудиовход, статус записи, выбор микрофона | PARTIAL | `preload.js`, `src/voice/input.js`, `src/voice/modes.js`, `settings-view.js` | Живой Electron разрешает тестовый аудиопоток, камеру отклоняет; физическое отключение микрофона не проверялось. |
| Локальная русская речь, активность и обращение | PARTIAL | `src/voice/stt.js`, `src/voice/input.js`, `scripts/tts/gigaam-worker.py` | 10/10 с локальными весами и тестовым WAV; чистая установка весов не проверена. |
| Озвучка и чтение вслух | VERIFIED | `src/voice/output.js`, `src/voice/tts.js`, `src/voice/reader.js` | Тишина по умолчанию; пауза/продолжение/стоп проверены. |
| Перебить ответ голосом, диктовка в другом окне | PARTIAL | `main.js`, `src/voice/field-dictation.js`, `renderer/dictate.html` | Юнит-тесты пройдены; реальная задержка диалога и ввод в чужое приложение требуют отдельного сеанса. |

## Память, экраны, быстрый чат и выпуск

| Функция | Статус | Реализация | Проверка и граница |
|---|---|---|---|
| Долговременная память, поиск, факты и источники | VERIFIED | `src/memory/store.js`, `src/memory/learn.js`, `src/tools/memory.js` | `node --test` (2815/2815) и бенчмарк 48/48. |
| Редактирование и удаление памяти | PARTIAL | `main.js` (`memory:*`), `components/settings-view.js` | Юнит-тесты пройдены; отдельный живой E2E редактирования+рестарта полезен в бета-прогоне. |
| Главная, столы, чат, история, сфера | VERIFIED | `components/personal-view.js`, `components/chat-view.js`, `components/history-drawer.js`, `orb-library.js` | Живой `full-qa` (`aether` 40/40) на 1200×720 и 864×520 + скриншот упакованного `Nox Assistant.exe`. |
| Быстрый чат (Quick Entry) | VERIFIED | `renderer/mini.html`, `renderer/mini.css`, `renderer/mini.js`, `main.js`, `renderer/aether/store.js` | Переделан в единую капсулу в стиле Claude Quick Entry в палитре Nox. `quick-chat-qa.js` (обычный + `--busy`) **OK** (`approvalFits: true`, `reopened: true`), скриншоты тёмной, светлой тем и подтверждения проверены визуально. |
| Команды и запуски | VERIFIED | `components/commands-view.js`, `src/commands/`, `renderer/cmd-steps.js` | Живой `commands` 15/15 + `check-manifest` (0 проблем). |
| Подключения MCP и браузерный мост | VERIFIED | `components/mcp-view.js`, `src/mcp/`, `apps/nox-browser-bridge/` | Живой `connections` 12/12 + `nox-browser-bridge` 18/18 + запуск моста внутри упакованного приложения (`bridgeRunning: true`). |
| Настройки, доступность и движение | VERIFIED | `components/settings-view.js`, `renderer/themes.css`, `src/appearance/motion.js` | `settings-view.test.js` 13/13 (включая R-13), `a11y` 120/120, `motion` 124/124. |
| Аккаунт, пробный тариф, лимиты | PARTIAL | `components/account-panel.js`, `src/account/session.js`, `apps/nox-server/` | `apps/nox-server` 59/59 и живой `account-qa.js` 8/8 на локальном сервере. Публичный HTTPS-шлюз не развёрнут. |
| Оплата тарифа, почта восстановления, удаление аккаунта | MISSING | `apps/nox-server/server.js` | Блокер публичного платного запуска (R-06). |
| Упакованное Windows-приложение и NSIS-сборка | PARTIAL | `apps/jarvis-desktop/package.json`, `scripts/verify-win-package.js`, `scripts/check-packaged-startup.cjs` | Чистая сборка 773/773 ASAR + живой старт `Nox Assistant.exe` (2053 мс) подтверждены. Остаются подпись, иконка `.ico`, автообновление и тест чистой установки на одноразовой Windows (R-07). |
| Подписанное автообновление | MISSING | `apps/jarvis-desktop/package.json` | Нет клиента автообновления и отката; отложено до этапа RC/публичного релиза (R-07). |
| Новые движки STT/CV и отдельный Mission Control | DEFERRED | [Решения](DECISIONS.md) | Осознанно отложены после первого выпуска. |
