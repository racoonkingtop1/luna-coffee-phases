# Числа проекта (единственное место)

Снято 2026-11-05 по выводу команд ниже. Другие документы числа не дублируют.

| Показатель | Значение | Как получить |
|---|---|---|
| Тесты | 231 из 231 прошли, 0 упали | `node --no-warnings --test` |
| Файлы тестов | 25 | `ls test` |
| Строк кода и тестов (`src`, `public`, `test`) | около 14 200 | `wc -l src/*/*.js public/*.js test/*.js` |
| Файлов под git | 97 | `git ls-files \| wc -l` |
| Коммитов | 57 до этого набора документов | `git log --oneline \| wc -l` |
| Первый коммит | 2026-11-01 | `git log --reverse --format=%ad --date=short \| head -1` |
| Таблиц в базе | 46 | `grep -o "CREATE TABLE IF NOT EXISTS [a-z_]*" src/db/schema.js` |
| Строк с маршрутами `/api/…` в `src/api/server.js` | более 100 | `grep -o "'/api/[a-z/:_-]*'" src/api/server.js \| sort -u \| wc -l` |
| Внешних пакетов | 0 | `package.json` без `dependencies` |
| Версия Node | 22 и новее | `package.json`, `engines` |

Обновление: выполнить команды, поправить цифры, дату «Снято». Больше ничего менять не нужно.
