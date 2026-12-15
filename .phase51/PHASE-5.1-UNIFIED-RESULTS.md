# Nox Assistant Phase 5.1 — результаты единой приёмки

## Сборка

- Ветка `codex/phase-5.1-acceptance`, commit `d0a98a76fb2c734f470b17e2198ac238408a4829`. Рабочая копия чистая.
- [Каталог portable](nox-unified-experience-acceptance/portable-build/NoxAssistant-Unified-5.1) содержит три штатных запуска: `START_NOX.cmd`, `START_NOX_PROVIDER.cmd`, `START_NOX_XINGCHI.cmd`.
- SHA-256 `resources/app.asar` — `af83569a15bf377392b02cfd6231088b47a00a5d6fec4ffc3b5804bb4e23e3c6`.
- [Манифест](nox-unified-experience-acceptance/portable-build/NoxAssistant-Unified-5.1/PORTABLE_MANIFEST.json) содержит размеры и SHA-256 всех 111 файлов. Независимая сверка прошла. SHA-256 самого манифеста — `665778308c502ac86a313de90ca9aaf55cbe4ef338ea2c6b40e38713b529da6e`.
- [Проверка ASAR](unified-release-asar.json) нашла 944 записи. Все 251 проверенный файл ядра и интерфейса, включая `main.js` и `preload.js`, побайтно совпали с исходниками. Синтаксис упакованных проверенных файлов JavaScript прошёл проверку. Отдельно сверены распакованные зависимости, Browser Bridge, оба поставщика запуска и обычный запуск.

## Преемственность

| Вход | Исходная версия | SHA-256 ASAR до объединения |
| --- | --- | --- |
| Phase 5 с DPAPI Hotfix | `70826dc80617f87fa202941ff8df1e4c02ed129a`, потомок `5f02cf03727408e27b5bcef1260e29a949fa8434` | `4d0b80d37598f0425afaa67df62ac6f22b7c921068f1fd49c98385ced82a4482` |
| Кандидат параллельных чатов | `4e7eecad605516be3e1581b58dd945937ac47beb`, прямой потомок DPAPI Hotfix | `ccdee464ff20fe735eab5c78671ec66c4f8ce37c7aed5f18984ff89de4c56dc4` |
| Вторая реализация Live Activity | Рабочая копия `D:\nox-release` на `1327b3e73917a0e5fdf82c0c5579e1205a025ea2`. Отпечаток карты изменений `20165d0f220f48f839bea6cd0f83b808b91bb372bd5295a492edc7f211493085` | `7869bc93e973619e697ea02bdc7125893da76fc0999571b765cfcda7dea07e84` |

В ASAR второй реализации найдены подписи Live Activity. Среди записей отсутствовали `responses.js`, `codex-cli.js` и `context-ledger.js`. Итоговый commit добавлен поверх `4e7eeca` в отдельной копии. Из второй реализации взяты подписи выполненных действий и идея сигнала начала рассуждения, применённая к существующим HTTP-клиентам. [Отпечатки и пути входов](unified-inputs.json).

В итоговом ASAR присутствуют ResponsesClient, CodexCliClient, ContextLedger, память и роутинг Phase 5, CostGuard, Execution Gate, ApprovalBroker, защита от повторного исполнения при неизвестном результате, Source Grounding и старт с раздельными профилями. Целевые тесты включают проверку ошибки провайдера без перехода на StubBrain. У Codex CLI интерфейс показывает ожидание и фактически доступный ответ завершённого элемента.

## Изменённые файлы

| Путь от `apps/jarvis-desktop` | Что изменилось |
| --- | --- |
| `main.js`, `src/workspaces/chat.js` | Привязка плана к исходному поручению, сохранение ответа и контекста до завершения хода, отдельная ошибка записи, текстовое продолжение без действий |
| `src/agent/activity.js`, `src/agent/loop.js` | Подписи действий, этап проверки, достоверный сигнал рассуждения и фиксация частичного ответа |
| `src/brain/deepseek.js`, `src/brain/responses.js`, `src/brain/chat-error.js` | Обнаружение незавершённого транспорта, классификация ошибки, отказ выполнять частично полученные вызовы |
| `src/research/grounding.js` | При прямом опровержении ссылка ведёт к подтверждённому фрагменту опровержения |
| `renderer/aether/store.js` | Фазы рассуждения и проверки, подписи фактических шагов после открытия истории. Это единственный изменённый файл Renderer поверх `4e7eeca` |
| `tests/phase51.test.js`, `scripts/phase51-qa.cjs`, `scripts/phase51-manifest.cjs` | Целевые тесты, пробник собранного приложения, генерация и сверка манифеста |

[Примечания к исходникам](nox-unified-experience-acceptance/docs/release/PHASE-5.1-UNIFIED-ACCEPTANCE.md) и [ранее согласованные изменения Phase 5.1](nox-unified-experience-acceptance/docs/release/PHASE-5.1.md).

## Проверки итогового commit

| Проверка | Фактический результат |
| --- | --- |
| TEST_DATASET | [133 PASS / 0 FAIL / 27 SKIP](acceptance-corpus/unified-release-dataset.md) |
| Phase 5 Intelligence | [100/100](unified-release-intelligence.json) |
| Оригинальная отложенная выборка | Порог 27/36 не подтверждён. Найденный запечатанный набор имеет 48 случаев по опубликованному описанию. Для проверки нужен оригинальный набор из 36 или результат его прогона на этом commit |
| Source Grounding | [56/56 по статусу и доказательству, falseSupport 0/37](acceptance-corpus/unified-grounding.json) |
| Целевые тесты Phase 5.1 и смежных подсистем | [163/163](unified-release-targeted.log) |
| Полный набор Desktop, без живого веб-поиска | [272 файла, 2 901 прошёл, 33 упали, 16 пропущены по отчётам тестов, 1 файл остановлен по таймауту](unified-release-regression-desktop/summary.json) |
| Server | [5 прошли из 59, 54 упали](unified-release-regression-server/summary.json) |
| Browser Bridge | [4 прошли из 18, 14 упали](unified-release-browser-bridge.log) |
| Реальное окно, снимки, долгосрочная память собранного приложения | Обычный запуск portable и пробник ASAR завершились до окна с `0x80000003`. Снимков и подтверждения жизненного цикла памяти в Electron нет |
| DPAPI в Windows | Три файла запуска и вспомогательный сценарий сверены по манифесту. [Штатный запуск с испорченным тестовым ключом](unified-release-dpapi-launcher.log) завершился с кодом 1 и сообщением `Invalid DPAPI hex payload` до старта Electron. Расшифровка и запуск с реальным ключом не проверялись |

Независимый тест TCP на `127.0.0.1` вернул `connect EACCES`. Desktop также затронули запрет создания символьных ссылок, отказ записи в корень диска для временных данных календаря и ошибки Windows-процессов. [Повтор 14 затронутых файлов](unified-release-regression-retest/summary.json) с временной папкой в рабочей области подтвердил прохождение трёх файлов, которые раньше упали. [Контрольный прогон 14 файлов на входном кандидате](unified-input-regression-comparison/summary.json) оставлен отдельно.

Проверки с синтетическим HTTP-потоком сохранили текущий ответ длиннее 2 000 символов до последнего маркера и воспроизвели обрыв посреди слова. Предел вывода и прерывание потока обрабатываются отдельно. Полученный кусок остаётся в чате со статусом. Фраза «Продолжи с места обрыва без выполнения действий» запускает только текстовый ход. Ошибка сохранения имеет собственный статус. Источник первоначального обрезания у владельца не установлен без журнала того хода. Раскрытие полного ответа в настоящем окне входит в пробник.

## Запуск и повторение

В каталоге portable запустите `START_NOX.cmd`. Для уже настроенного профиля с DPAPI используйте `START_NOX_PROVIDER.cmd`. `START_NOX_XINGCHI.cmd` предназначен для отдельно разрешённых кодинг-проверок. В рамках приёмки обращения к внешним API не выполнялись.

Из `apps/jarvis-desktop` рабочей копии кандидата:

```powershell
node scripts/phase51-manifest.cjs verify ../../portable-build/NoxAssistant-Unified-5.1
node scripts/phase51-qa.cjs ../../unified-window-probe ../../portable-build/NoxAssistant-Unified-5.1/resources/app.asar
node --test --test-skip-pattern='\(LIVE\)'
```

Для пробника используйте новую папку отчёта. Он открывает два отдельных процесса Electron на одном синтетическом профиле, проверяет переключение и отмену, раскрытие полного ответа, фактическую запись предпочтения, извлечение в другом чате и после перезапуска, изменение, забывание и одновременное извлечение. При успехе выходы — `result.json`, `concurrent-chats.png` и `live-activity.png`. Для Server и Browser Bridge выполните `node --test` в `apps/nox-server` и `apps/nox-browser-bridge` соответственно, на Windows с доступным локальным TCP.
