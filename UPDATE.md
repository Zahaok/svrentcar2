# Инструкция по обновлению SVdrivers на веб-сервере (IIS + PHP + MySQL)

Документ описывает **плановое обновление** уже развёрнутого сайта. Первичная установка — в `DEPLOY-IIS.md`.

Обновление состоит из трёх частей:

1. Сборка и замена фронтенда (`dist\`).
2. Замена кода PHP-бэкенда (`server-php\`), кроме `config\local-config.php`.
3. Применение миграции БД (в т.ч. новые колонки индивидуальных процентов водителей).

---

## 0. Что нового в этой версии

- **Индивидуальные проценты заработка водителей** (роль «Администратор», страница «Пользователи»):
  - у каждого водителя можно задать свои %: Wheely, Яндекс, личная аренда;
  - все расчёты (сводки, отчёты, аналитика) ведутся от настроенных процентов конкретного водителя;
  - если индивидуальные значения **не заданы**, используются глобальные настройки по умолчанию (страница «Настройки»).
- На сервере добавлены:
  - колонки `users.rate_wheely_pct`, `users.rate_yandex_pct`, `users.rate_own_rent_pct` (см. раздел 4);
  - эндпоинты `GET /api/driver-rates` и `POST /api/users/{id}/rates` (сохранение ставок админом).

Код фронта использует эти ставки через API; при недоступности серверных значений корректно работает от локальных настроек.

---

## 1. Подготовка и резервная копия (обязательно)

Перед любыми действиями сделайте бэкап:

```bat
:: 1. Бэкап базы данных
mysqldump -u svdrivers -p svdrivers > C:\backup\svdrivers_%DATE:~-4%%DATE:~3,2%%DATE:~0,2%.sql

:: 2. Бэкап конфигурации и текущего кода бэкенда
copy C:\inetpub\svdrivers-web\server-php\config\local-config.php C:\backup\local-config.php.bak
xcopy C:\inetpub\svdrivers-web\server-php C:\backup\server-php.bak /E /I /Y
```

> ⚠️ В `local-config.php` содержатся `JWT_SECRET` и `TOKEN_PEPPER`. **Не теряйте и не меняйте их при обновлении** — иначе будут сброшены все активные сессии и ссылки сброса пароля.

Остановку сайта выполнять не обязательно, но на время миграции БД желательна (иначе редкие POST-запросы могут упасть на 500 в момент ALTER TABLE):

```bat
appcmd stop site /site.name:"SVdrivers"
```

---

## 2. Обновление фронтенда

На машине разработки (или прямо на сервере, если есть Node.js 18+ и исходники новой версии):

```bat
cd C:\path\to\SVdrivers
git pull                      :: или распакуйте архив новой версии в чистую папку
npm ci
npm run build:iis
```

> ⚠️ Используйте именно `npm run build:iis` (не `npm run build -- --config ...`) — см. примечание в `DEPLOY-IIS.md`, раздел 3.

Скопируйте результат в веб-корень:

```bat
:: старую статику можно предварительно сохранить: xcopy C:\inetpub\svdrivers-web\assets C:\backup\assets.bak /E /I /Y
xcopy C:\path\to\SVdrivers\dist C:\inetpub\svdrivers-web /E /I /Y
icacls C:\inetpub\svdrivers-web /grant IIS_IUSRS:(OI)(CI)RX /T
```

Если сайт размещён в виртуальном каталоге (например `http://host/SVdrivers/`), убедитесь, что в скопированном `dist\index.html` осталась строка `window.SVDRIVERS_API_BASE = '/SVdrivers/api';` (при копировании поверх она обычно уже проставлена — проверьте, что новый index.html не затёр её; если затёр — добавьте вручную перед `</head>`).

---

## 3. Обновление PHP-бэкенда

Скопируйте **только код** бэкенда, не перезаписывая конфиг на сервере:

```bat
xcopy C:\path\to\SVdrivers\server-php C:\inetpub\svdrivers-web\server-php /E /I /Y /EXCLUDE:C:\backup\exclude.txt
```

Файл `exclude.txt` (одна строка):

```
\config\local-config
```

То есть на сервере должны обновиться: `index.php`, `routes\*`, `lib\*`, `database\*`, `config\config.php`, а `config\local-config.php` — остаться нетронутым.

Права на запись нужны только каталогу data (outbox):

```bat
icacls C:\inetpub\svdrivers-web\server-php\data /grant IIS_IUSRS:(OI)(CI)M /T
```

### Новые файлы/изменения в бэкенде этой версии

| Файл | Изменение |
|---|---|
| `database/schema.mysql.sql` | колонки `rate_*_pct` в `users` + блок апгрейда в конце файла |
| `routes/users.php` | роуты `GET /driver-rates`, `POST /users/{id}/rates`, сохранение `rates` через `POST /users/update` |
| `lib/UsersRepo.php` | метод `updateRates()` |
| `index.php`, `lib/http.php` | без обязательных изменений (обновите целиком на всякий случай) |

---

## 4. Миграция базы данных (ключевой шаг)

В новой версии к таблице `users` добавлены четыре колонки. **`migrate.php` их НЕ добавит** на существующей базе (`CREATE TABLE IF NOT EXISTS` не меняет готовую таблицу) — нужно выполнить ALTER один раз вручную.

Откройте `cmd` и выполните (`mysql -u root -p` или через phpMyAdmin → вкладка SQL):

```sql
USE svdrivers;

ALTER TABLE users
  ADD COLUMN rate_wheely_pct   DECIMAL(5,2) NULL DEFAULT NULL AFTER must_change_password,
  ADD COLUMN rate_yandex_pct   DECIMAL(5,2) NULL DEFAULT NULL AFTER rate_wheely_pct,
  ADD COLUMN rate_own_rent_pct DECIMAL(5,2) NULL DEFAULT NULL AFTER rate_yandex_pct,
  ADD COLUMN rate_hourly_rent_rub DECIMAL(10,2) NULL DEFAULT NULL AFTER rate_own_rent_pct;
```

Если три процентные колонки уже добавлялись ранее — выполните только четвёртую:

```sql
ALTER TABLE users
  ADD COLUMN rate_hourly_rent_rub DECIMAL(10,2) NULL DEFAULT NULL AFTER rate_own_rent_pct;
```

или идемпотентным скриптом (можно запускать повторно):

```bat
C:\php\php.exe C:\inetpub\svdrivers-web\server-php\database\migrate-add-hourly-rent-rate.php
```

Проверка:

```sql
SHOW COLUMNS FROM users LIKE 'rate_%';
-- должны быть видны три колонки decimal(5,2) и rate_hourly_rent_rub decimal(10,2), Null = YES
```

**Данные мигрировать не нужно:** у всех существующих водителей колонки останутся `NULL`, что означает «использовать глобальные настройки по умолчанию». Поведение расчётов для текущих пользователей после ALTER не меняется. Значения появятся только когда админ явно сохранит индивидуальные проценты на странице «Пользователи».

Если база создаётся заново — просто выполните обычную миграцию, ALTER не требуется:

```bat
C:\php\php.exe C:\inetpub\svdrivers-web\server-php\database\migrate.php
C:\php\php.exe C:\inetpub\svdrivers-web\server-php\database\seed.php   :: только при первой установке
```

---

## 5. Перезапуск и проверка

```bat
iisreset
:: или точечно: appcmd recycle apppool /apppool.name:"SVdrivers"
```

Чек-лист проверки (браузер с Ctrl+F5, чтобы не мешал кэш):

1. `http://localhost:8080/api/health` → `{"ok":true,"service":"svdrivers-api-php"}`.
2. Вход под админом → страница **«Пользователи»**: у водителей отображаются проценты (по умолчанию — глобальные значения из «Настроек»).
3. Изменить процент одному водителю → сохранить → перечитать страницу → значение сохранилось (проверка `POST /api/users/{id}/rates` и колонок БД).
4. Отчёт/сводка этого водителя пересчитывается от нового %, у остальных — без изменений.
5. `GET /api/driver-rates` (под админом) возвращает карту `user_id -> {wheelySharePct, yandexSharePct, ownRentSharePct}`.
6. F5 на внутреннем роуте не даёт 404 (SPA-fallback), вход обычного пользователя работает как раньше.

---

## 6. Откат, если что-то пошло не так

```bat
:: 1. Вернуть код
xcopy C:\backup\server-php.bak C:\inetpub\svdrivers-web\server-php /E /I /Y
copy  C:\backup\local-config.php.bak C:\inetpub\svdrivers-web\server-php\config\local-config.php

:: 2. Колонки БД можно оставить — старый код их игнорирует.
::    При необходимости удалить:
::    ALTER TABLE users DROP COLUMN rate_wheely_pct, DROP COLUMN rate_yandex_pct, DROP COLUMN rate_own_rent_pct;
::    Либо восстановить дамп:
mysql -u root -p svdrivers < C:\backup\svdrivers_<дата>.sql

:: 3. Перезапуск
iisreset
```

---

## 7. Частые проблемы при обновлении

| Симптом | Причина / решение |
|---|---|
| 500 при открытии страницы «Пользователи» | Не выполнен ALTER из раздела 4 — в БД нет колонок `rate_*_pct`. Выполните его и обновите страницу |
| Проценты не сохраняются | Проверьте, что скопирован новый `server-php\routes\users.php` и `lib\UsersRepo.php`; в ответе `POST /api/users/{id}/rates` смотрите JSON-ошибку во вкладке Network |
| Сбросились все сессии / «недействительный токен» | Затёрли `local-config.php` (изменились `JWT_SECRET`/`TOKEN_PEPPER`). Верните бэкап конфига |
| Старый интерфейс после обновления | Кэш браузера — Ctrl+F5; убедитесь, что `dist` скопирован в веб-корень, а не в подпапку |
| 404 на `/api/driver-rates` | На сервере старый `index.php`/`routes` — повторите раздел 3 |
