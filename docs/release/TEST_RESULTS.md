# Проверки Nox Assistant

Дата 5 декабря 2026 года. Windows (`10.0.26300`), Node `v24.22.1`, npm `11.19.1`, Electron `44.9.3`, electron-builder `26.18.0`. Внутренние стенды работают во временных профилях и папках данных (`NOX_DATA_DIR`), настоящие пользовательские данные и платные вызовы моделей не используются.

## Итоговый прогон после всех исправлений

| Проверка | Команда и результат | Лог / артефакт |
|---|---|---|
| Приложение (unit + contract) | `node --test` в `apps/jarvis-desktop` — **2815/2815**, 58 наборов, 0 сбоев, 128,0 с, код `0` | `.tmp/release-final3-jarvis-desktop.log` |
| Сервер аккаунтов | `node --test` в `apps/nox-server` — **59/59**, 0 сбоев, 4,5 с, код `0` | stdout прогона |
| Браузерный мост | `node --test` в `apps/nox-browser-bridge` — **18/18**, 0 сбоев, 0,64 с, код `0` | stdout прогона |
| Манифест команд | `npm run check-manifest` в `apps/jarvis-desktop` — 72 записи, 12 включены и проверены, «проблем нет», код `0` | stdout прогона |
| Бенчмарк агента (локальный) | `node scripts/eval/run.js --json --out D:/nox-release/.tmp/release-final2-agent-benchmark.json` — **48/48**, 71 шаг, 0 ложных «готово», 0 небезопасных действий, 512 мс, код `0` (ответы модели заданы стендом) | `.tmp/release-final2-agent-benchmark.json` |

## Живые окна Electron после исправлений

| Сценарий | Результат | Артефакты |
|---|---|---|
| Быстрый чат (`scripts/quick-chat-qa.js` + `--busy`) | **OK (`ok: true`, код `0`)** в обоих режимах: фокус, тёмная и светлая темы, отправка, `approvalFits: true` (кнопки «Отклонить»/«Разрешить» полностью видны без внешнего скролла), отказ, разрешение и запись файла, 30-с автоотмена, стоп, Esc, gate очереди, `reopened: true` (возврат в исходный чат основного окна), обработка занятой горячей клавиши. | `.tmp/release-ui-qa-2026-12-05/quick-chat-v3/` (`quick-dark.png`, `quick-light.png`, `quick-approval.png`) |
| Старт и метрики (`scripts/check-app-startup.js --metrics`) | **OK (`ok: true`, код `0`)**: готовность окна и IPC за **1534 мс**, 5 процессов Electron, сумма working set **565 388 КиБ (~552 МиБ)**, CPU за 1026 мс после готовности `11,03%`. | stdout прогона |
| Аккаунт, SSE и сбой сервера (`scripts/account-qa.js`) | **OK (`ok: true`, код `0`)**: регистрация, пробный тариф и лимиты, первый фрагмент SSE за **225 мс**, потоковая сборка ответа, выход, отказ неверного пароля, повторный вход, сообщение о недоступности сервера. | stdout прогона |
| Восстановление плана после перезапуска (`scripts/plan-resume-qa.js --brain stub`) | **11/11 PASS (`ok: true`, код `0`)**: двухпроцессный перезапуск Electron, шаг 1 записал `plans-live.md`, шаг 2 пережил рестарт в том же чате. | `.tmp/release-ui-qa-2026-12-05/plan-resume-final/` |
| Восстановление битой истории R-03 (живой 2-фазный Electron) | **OK (`R03_LIVE_QA ok: true`, код `0`)**: окно запустилось с повреждённым `conversation.json`, исходные 36 байт сохранились в `conversation.json.damaged-*`, новая переписка пережила перезапуск. | изолированный стенд |
| Интерфейс Aether, Команды и MCP (`scripts/full-qa.js --only aether,commands,connections --no-retry`) | **3/3 OK (код `0`, 48,3 с)**: `aether` **40/40** (28,8 с, 1200×720 и 864×520), `commands` **15/15** (15,2 с), `connections` (живой MCP-сервер) **12/12** (4,3 с). | `.tmp/release-ui-qa-2026-12-05/full-final/` |
| Предыдущие не затронутые правками живые стенды (5 дек 2026) | `orbs` 382/382, `a11y` 120/120, `motion` 124/124, `voice` 10/10 (с локальными весами и тестовым WAV), чтение вслух 3/3, запрет камеры / разрешение тестового микрофона. | `.tmp/release-ui-qa-2026-12-05/` |

## Чистая Windows-сборка и проверка упакованного приложения

- Команда сборки: `npm run dist` в `apps/jarvis-desktop` — **код `0`**. Лог: `.tmp/release-dist-2026-12-05.log`.
- Проверка целостности пакета: `node scripts/verify-win-package.js dist/win-unpacked` — **773/773 файла** ASAR проверены по SHA-256 без расхождений; распакованные `scripts/commands`, `scripts/tts` и `nox-browser-bridge` на месте; утечек `.env`, `*.test.js`, `__pycache__` нет.
- Живой запуск упакованного приложения: `node scripts/check-packaged-startup.cjs dist/win-unpacked D:\nox-release\.tmp\release-packaged-smoke-2026-12-05-ok` — **код `0`**, `ok: true`, `app.isPackaged: true`, готовность **2053 мс**, `ipc.state: true`, `bridgeEnabled: true`, `bridgeRunning: true`, 5 процессов (working set 601 320 КиБ, private bytes 415 224 КиБ), реальный скриншот `window.png` 1200×720 проверен визуально.
- Артефакты и SHA-256 (сборка 05.12.2026 15:04):
  - `apps/jarvis-desktop/dist/Nox Assistant Setup 0.1.0.exe` (`139 257 391` байт, `132,8 МиБ`): `00A5811189FC406A8C872645F758E9B3A29E2E7A5279F7B399C20D9CCA1F8563`
  - `apps/jarvis-desktop/dist/win-unpacked/Nox Assistant.exe`: `57F9F6CBFED22483660EACADA7D18689316CE03F0770250EF972DE4E8B4DC405`
  - `apps/jarvis-desktop/dist/win-unpacked/resources/app.asar`: `71E7D70FE98367D28EF1766626E9F44F46B3858A42AB3B31D9877343EC202031`
- Подпись Authenticode (`Get-AuthenticodeSignature`): `NotSigned` (сертификат подписи в среде не настроен).
- Замечание сборщика: `default Electron icon is used` (`build.win.icon` не задан; иконка в трее/окне рисуется `icon.js` в рантайме).

## Границы проверок

- Чистая установка `Nox Assistant Setup 0.1.0.exe`, обновление поверх прежней версии и удаление требуют отдельной одноразовой Windows-среды (R-07).
- Реальный публичный HTTPS-шлюз, подтверждение почты, сброс пароля, оплата и реальная задержка платных провайдеров не прогонялись (R-06).
- Многомониторная матрица, разные DPI и физическое отключение/возврат микрофона не проверялись (R-08, R-12).
- `npm audit` ранее отметил 27 предупреждений в инструментах сборки/разработки (`cross-spawn`, `tar` в `electron-builder`); прямые рантайм-зависимости чисты (R-09).
