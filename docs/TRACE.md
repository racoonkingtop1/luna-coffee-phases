# Карта функций: логика → код → экран → тест

Искать по ней инструментом поиска, целиком не читать. Составлена 2026-11-05 по файлам проекта; имена экспортов в таблице взяты из кода, остальное на уровне модулей. Раздел SPEC указан там, где он есть (подробный список разделов — в `docs/SPEC-etap1.md`).

| Функция | SPEC | Код (сервер) | Экран | Тест |
|---|---|---|---|---|
| Игрок, ник, профиль, код восстановления | 1 | `src/db/store.js`, `src/game/nick.js`, `src/game/recovery.js` | `public/app.js` | `test/store.test.js`, `test/api.test.js` |
| Визит, штамп, заявка, метка | 2 | `src/db/store.js`, `src/tag/sdm.js`, `src/game/day.js`, `src/game/rules.js` | `public/app.js`, `public/stand.js` | `test/api.test.js`, `test/sdm.test.js`, `test/rules.test.js` |
| Адреса экранов гостя, «Назад», возврат на экран после перезагрузки | [ROUTES.md](ROUTES.md) | — | `public/app.js` (`ROUTES`, `nav`) | `test/static.test.js` |
| Созвездия, командный счёт, рисунок | 3 | `src/db/teams.js`, `src/db/team-art.js` | `public/app.js`, `design/teamart.js` | `test/teams.test.js`, `test/team-art.test.js` |
| Награды-талоны | 4, 14.8а | `src/db/rewards.js` | `public/app.js`, `public/stand.js`, `public/cabinet.js` | `test/rewards.test.js` |
| Списание со склада при выдаче награды | 14.8г-в | `src/db/reward-usage.js` | `public/stand.js`, `public/cabinet.js` | `test/reward-usage.test.js` |
| Конец сезона, победители, значки | 14.8б | `src/db/season-end.js` | `public/cabinet.js`, `public/app.js` | `test/season-end.test.js` |
| Вход владельца, пароль, свежий пароль, журнал | 13.1 | `src/db/owner.js`, `src/db/auth.js`, `src/api/ratelimit.js` | `public/cabinet.js` | `test/owner.test.js` |
| Параметры игры, журнал штампов | 14.5 | `src/db/params.js`, `src/db/owner.js` | `public/cabinet.js` | `test/cabinet2.test.js` |
| «Обзор»: показатели, смены сегодня | 13.3 | `overview()` в `src/db/owner.js` | `public/cabinet.js` | `test/overview-late.test.js` |
| Склад: позиции, поставщики, поставки, списания | 6а, 13.4 | `src/db/stock.js` | `public/stock.js` | `test/stock.test.js`, `test/overview-late.test.js` |
| Инвентаризация, производство | 14.8г-б | `src/db/inventory.js`, `src/db/production.js` | `public/stock.js` | `test/inventory.test.js` |
| Меню, размеры, техкарты, полуфабрикаты | 6б | `src/db/recipes.js` | `public/menu.js` | `test/recipes.test.js` |
| Импорт продаж из кассы, «Названия в кассе» | 14.8г-ж | `src/db/sales-import.js`, `src/db/xlsx.js`, `writeShift` в `src/db/shifts.js`, маршруты `/shifts/import`, `/cash-names` в `src/api/server.js` | `public/import.js`, «Настройки → Справочники» в `public/settings.js` | `test/sales-import.test.js`, `test/xlsx.test.js` |
| Смена вручную, снимок себестоимости | 6г2 | `recordShift`, `reverseShift`, `listShifts` в `src/db/shifts.js` | `public/shift.js` | `test/shifts.test.js` |
| Закупка по формуле, «Заказано» | 6г3 | `src/db/purchase.js` | `public/purchase.js` | `test/purchase.test.js` |
| Отчёты: маржа, расход, расхождения | 6г4 | `src/db/reports.js` | `public/reports.js` | `test/reports.test.js` |
| «Пересчитать период» | 14.8г-е | `recalcPreview`, `recalcApply`, `recalcUndo`, `lastRecalc` в `src/db/recalc.js` | `public/reports.js` | `test/recalc.test.js` |
| «Настройки»: параметры расчёта, подписи категорий | 6д | `src/db/calc-settings.js` | `public/settings.js` | `test/settings.test.js` |
| Таблицы кабинета на телефоне (плотная карточка) | 13.2б | — | `design/admin.css` (`.tbl` в `@container`, `.stackc`) | `test/static.test.js` |
| «Стойка» без привязки: текст не повторяет заголовок | 13.2б | — | `public/stand.js` (`unbound`) | `test/static.test.js` |
| Вкладка «Сезон» у управляющего (просмотр) | 6д3 | `src/db/users.js` (белый список без изменений) | `public/cabinet.js` (`MGR_GAME`, `tabSeason`) | `test/roles.test.js` |
| Роль «управляющий», приглашения | 6д2, 14.9 | `src/db/users.js` | `public/settings.js`, `public/menu.js` | `test/roles.test.js` |
| Демо кабинета с тестовыми данными (localhost:3005) | — | `src/cli/seed-demo.js`, `src/cli/demo.js` | `public/cabinet.js` | `test/seed-demo.test.js` |
| Меню кабинета | 13.2а | — | `public/menu.js`, `design/admin.js` | `test/nav.test.js` |
| Раздача страниц и шрифтов, защитные заголовки (в том числе `import.js`) | 6, 9 | `src/api/static.js` | — | `test/static.test.js` |
| Офлайн-оболочка (кэш) | — | — | `public/sw.js` | — |
| Токены, шрифты, холст | 7 | — | `design/tokens.css`, `design/system.css`, `design/admin.css`, `design/fonts`, `design/index.html` | `test/nav.test.js` (меню) |

## Единые точки
- Маршруты: `src/api/server.js` (перечень в шапке файла). Схема базы: `src/db/schema.js`. Транзакции: `src/db/tx.js`. Числа и единицы: `src/db/num.js`.
- Запуск и окружение: `src/index.js`. Создание владельца: `src/cli/create-owner.js`.

## Известные пробелы
- Вкладка «Копии» отложена до выбора хостинга. «Импорт продаж» (CSV и XLSX) сделан без образца файла кассы: формат не зашит, допущения о столбцах, кодировке и датах проверит настоящий файл.
- `public/sw.js` и `design/` тестами покрыты частично: оболочку проверял только браузер.
| PIN бариста: ровно 6 цифр, прежние короче 6 дополняются нулями при входе | 4 | `src/db/auth.js` (`addBarista`, `baristaLogin`, `PIN_RE`), `src/db/owner.js` (`setBaristaPin`), `src/db/store.js` (`pin_legacy`) | `public/stand.js` (`pin`), `public/cabinet.js` (бариста) | `test/owner.test.js` |
| Код награды 6 знаков с дефисом (старые 4 знака находятся) | 4, 13.2 | `src/db/rewards.js` (`isRewardCodeShape`, `normalizeRewardCode`) | `public/stand.js` (`rewardCode`, `fmtCode`), `public/app.js`, `public/cabinet.js` | `test/rewards.test.js`, `test/static.test.js` |
| Центр экрана не зависит от выреза | 6 | — | `public/app.css`, `public/stand.css`, `public/cabinet.css` | `test/static.test.js` |
| Перемотка времени в общем прототипе (+10 минут / +30 минут / +сутки) | — (разработка) | `src/cli/all.js` (`/dev/shift`, `/dev/clock.js`) | `public/all.html`, `public/all.js` | `test/static.test.js` |
| Смена фазы: волны, вспышка луны, плашка с названием; подпись фазы на главной | 3 | — (сервер не менялся) | `public/app.js` (`phaseNews`, `phaseNodes`, `PHASE_NAMES`), `design/system.css` (`.moon-wrap--new`, `.phase-pill`) | `test/static.test.js` |
| Окна листом снизу, прокрутка вкладок, кнопки «Поставщиков», анимации появления в кабинете | 3 | — | `public/cabinet.js` (`tabsKeep`, `boot`), `public/cabinet.css`, `public/stock.js` (`tabSuppliers`), `design/admin.css` (`.act--wide`, `dlg-in`) | `test/static.test.js` |
| Название LunaCRM, кнопка «показать пароль» в поле | 13.1 | — | `public/cabinet.js` (`loginScreen`), `design/admin.css` (`.inunit__act`) | `test/static.test.js` |
