-- ============================================================
-- SVdrivers — эталонная схема MySQL 8 (единственный поддерживаемый движок БД)
-- Импорт: mysql -u root -p < schema.mysql.sql
--  (или выполните в phpMyAdmin / MySQL Workbench,
--   либо: php server-php/database/migrate.php)
-- Пароли — только bcrypt-хэши ($2y$), plaintext не хранится нигде.
-- ============================================================

CREATE DATABASE IF NOT EXISTS svdrivers
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
USE svdrivers;

-- Пользователи
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(191) NOT NULL,
  email VARCHAR(191) NOT NULL UNIQUE,            -- utf8mb4_unicode_ci регистронезависим (аналог COLLATE NOCASE)
  password_hash VARCHAR(255) NOT NULL,           -- password_hash() / bcrypt
  role ENUM('driver','manager','admin') NOT NULL DEFAULT 'driver',
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  -- Индивидуальные проценты заработка водителя (задаёт администратор).
  -- NULL = «использовать глобальную настройку расчётов» (страница «Настройки»).
  rate_wheely_pct   DECIMAL(5,2) NULL DEFAULT NULL,  -- % от чистого заработка Wheely
  rate_yandex_pct   DECIMAL(5,2) NULL DEFAULT NULL,  -- % от общего дохода Яндекс
  rate_own_rent_pct DECIMAL(5,2) NULL DEFAULT NULL,  -- % от дохода по личной аренде
  rate_hourly_rent_rub DECIMAL(10,2) NULL DEFAULT NULL, -- индивидуальная ставка ₽/час (почасовая аренда)
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at TIMESTAMP NULL DEFAULT NULL,
  INDEX idx_users_role (role)
) ENGINE=InnoDB;

-- Одноразовые токены активации/сброса (хранится sha256(pepper+token), сырые токены — никогда)
CREATE TABLE IF NOT EXISTS auth_tokens (
  token CHAR(64) PRIMARY KEY,
  user_id INT NOT NULL,
  kind ENUM('registration','reset') NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP NULL DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_tokens_user (user_id)
) ENGINE=InnoDB;

-- Отчёты водителей: недельные и дневные (одна таблица, одна логика расчёта).
-- ВНИМАНИЕ: устаревшая таблица — сервер PHP работает строго с таблицей reports
-- (см. server-php/routes/reports.php: reports_table() === 'reports').
-- Оставлена только для чтения исторических данных предыдущих развёртываний;
-- новые записи сюда не пишутся.
CREATE TABLE IF NOT EXISTS weekly_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  year SMALLINT NOT NULL,
  week_number TINYINT NOT NULL,
  period ENUM('weekly','daily') NOT NULL DEFAULT 'weekly',
  month TINYINT NOT NULL DEFAULT 0,
  day TINYINT NOT NULL DEFAULT 0,
  grnz VARCHAR(32) NULL,
  mileage DECIMAL(12,2) NOT NULL DEFAULT 0,
  car VARCHAR(191) NULL,
  wheely_gross DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_agent_fee DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_airport_parking DECIMAL(12,2) NOT NULL DEFAULT 0, -- [устарело] не участвует в расчёте (см. парковка вокзал)
  wheely_station_parking_cash DECIMAL(12,2) NOT NULL DEFAULT 0,     -- Парковка вокзал — наличные (−): НЕ вычитается из заработка Wheely
  wheely_station_parking_noncash DECIMAL(12,2) NOT NULL DEFAULT 0,  -- Парковка вокзал — безналичные (−): НЕ вычитается из Wheely, входит в «Расходы по расходной карте»
  sober_driver DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_tips DECIMAL(12,2) NOT NULL DEFAULT 0,
  yandex_gross DECIMAL(12,2) NOT NULL DEFAULT 0,
  yandex_tips DECIMAL(12,2) NOT NULL DEFAULT 0,
  zsd DECIMAL(12,2) NOT NULL DEFAULT 0,
  own_rent_gross DECIMAL(12,2) NOT NULL DEFAULT 0,
  zsd_own_rent DECIMAL(12,2) NOT NULL DEFAULT 0,
  rent_station_parking_cash DECIMAL(12,2) NOT NULL DEFAULT 0, -- Почасовая аренда: Парковка вокзал — наличные (−), автоподтягивается в «Компенсации (+)», из выплаты НЕ вычитается
  rent_station_parking_noncash DECIMAL(12,2) NOT NULL DEFAULT 0, -- (устарело, оставлено для совместимости) Аренда: Парковка вокзал — безналичные (−)
  rent_other_expenses_noncash DECIMAL(12,2) NOT NULL DEFAULT 0,  -- Аренда: Прочие расходы — безналичные (−), автоподтягиваются в расходы по расходной карте
  hourly_rent_hours DECIMAL(8,2) NOT NULL DEFAULT 0,
  compensations DECIMAL(12,2) NOT NULL DEFAULT 0,
  bonuses DECIMAL(12,2) NOT NULL DEFAULT 0,
  adjustment_bonuses DECIMAL(12,2) NOT NULL DEFAULT 0,
  fines DECIMAL(12,2) NOT NULL DEFAULT 0,
  zsd_payout DECIMAL(12,2) NOT NULL DEFAULT 0,
  card_expenses DECIMAL(12,2) NOT NULL DEFAULT 0, -- Расходы по расходной карте (−): автоподтяжка безналичных расходов, можно переопределить вручную
  fuel_card_expenses DECIMAL(12,2) NOT NULL DEFAULT 0, -- Заправка по расходной карте: СПРАВОЧНАЯ графа корректировок к выплатам (из заработка/выплаты НЕ вычитается)
  advance DECIMAL(12,2) NOT NULL DEFAULT 0, -- Аванс = итоговый заработок − сумма к возврату (авторасчёт сервера; при advance_reset_by_admin=1 всегда 0)
  advance_reset_by_admin TINYINT(1) NOT NULL DEFAULT 0, -- флаг ручного обнуления аванса администратором (0 — авторасчёт)
  total_driver_payout DECIMAL(12,2) NOT NULL DEFAULT 0,
  comment TEXT NULL,
  edited_by_admin TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_user_year_week (user_id, period, year, week_number, month, day),
  CONSTRAINT fk_reports_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_reports_user_year (user_id, year),
  INDEX idx_reports_year_week (year, week_number),
  INDEX idx_reports_period (period, year, month, day)
) ENGINE=InnoDB;

-- Аудит-лог изменений отчётов менеджером/админом
CREATE TABLE IF NOT EXISTS report_edit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  report_id INT NOT NULL,
  changed_by_user_id INT NOT NULL,
  field_name VARCHAR(64) NOT NULL,
  old_value TEXT,
  new_value TEXT,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_logs_report FOREIGN KEY (report_id) REFERENCES weekly_reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_logs_user FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_logs_report (report_id),
  INDEX idx_logs_changed_at (changed_at)
) ENGINE=InnoDB;

-- Вложения к отчётам (чеки, фото, документы, таблицы, архивы).
-- Метаданные — здесь; содержимое файлов — на диске сервера:
--   <SVDRIVERS_DATA_DIR>/attachments/<report_id>/<id>  (лимит 1 МБ на файл, см. routes/attachments.php)
CREATE TABLE IF NOT EXISTS report_attachments (
  id CHAR(36) PRIMARY KEY,                        -- UUID v4 (генерирует сервер)
  report_id INT NOT NULL,
  name VARCHAR(255) NOT NULL,                     -- исходное имя файла
  mime VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
  size INT NOT NULL,                              -- размер сохранённых байтов
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_attachments_report FOREIGN KEY (report_id) REFERENCES weekly_reports(id) ON DELETE CASCADE,
  INDEX idx_attachments_report (report_id)
) ENGINE=InnoDB;

-- Отчёты (REST API /api/reports): КАНОНИЧЕСКАЯ таблица отчётов со всеми полями
-- отчётной формы. Сервер PHP работает строго с этой таблицей
-- (reports_table() возвращает 'reports'; устаревшая weekly_reports не используется).
CREATE TABLE IF NOT EXISTS reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  period ENUM('weekly','daily') NOT NULL DEFAULT 'weekly',
  year SMALLINT NOT NULL,
  week_number TINYINT NOT NULL DEFAULT 0,
  month TINYINT NOT NULL DEFAULT 0,
  day TINYINT NOT NULL DEFAULT 0,
  -- служебные поля (совместимость колонок с PUT /api/reports/{id})
  edited_by_admin TINYINT(1) NOT NULL DEFAULT 0,
  rent_station_parking_noncash DECIMAL(12,2) NOT NULL DEFAULT 0, -- (устарело, оставлено для совместимости)
  wheely_gross DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_agent_fee DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_airport_parking DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_station_parking_cash DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_station_parking_noncash DECIMAL(12,2) NOT NULL DEFAULT 0,
  rent_station_parking_cash DECIMAL(12,2) NOT NULL DEFAULT 0,
  rent_other_expenses_noncash DECIMAL(12,2) NOT NULL DEFAULT 0,
  sober_driver DECIMAL(12,2) NOT NULL DEFAULT 0,
  wheely_tips DECIMAL(12,2) NOT NULL DEFAULT 0,
  yandex_gross DECIMAL(12,2) NOT NULL DEFAULT 0,
  yandex_tips DECIMAL(12,2) NOT NULL DEFAULT 0,
  zsd DECIMAL(12,2) NOT NULL DEFAULT 0,
  own_rent_gross DECIMAL(12,2) NOT NULL DEFAULT 0,
  zsd_own_rent DECIMAL(12,2) NOT NULL DEFAULT 0,
  hourly_rent_hours DECIMAL(8,2) NOT NULL DEFAULT 0,
  compensations DECIMAL(12,2) NOT NULL DEFAULT 0,
  bonuses DECIMAL(12,2) NOT NULL DEFAULT 0,
  adjustmentBonuses DECIMAL(12,2) NOT NULL DEFAULT 0,   -- корректирующие бонусы (adjustment_bonuses в weekly_reports)
  fines DECIMAL(12,2) NOT NULL DEFAULT 0,
  zsdPayout DECIMAL(12,2) NOT NULL DEFAULT 0,           -- ЗСД к выплате (zsd_payout в weekly_reports)
  cardExpenses DECIMAL(12,2) NOT NULL DEFAULT 0,        -- расходы по расходной карте (card_expenses)
  fuelCardExpenses DECIMAL(12,2) NOT NULL DEFAULT 0,    -- заправка по расходной карте, справочно (fuel_card_expenses)
  advance DECIMAL(12,2) NOT NULL DEFAULT 0,             -- аванс (авторасчёт сервера), см. weekly_reports.advance
  advanceResetByAdmin TINYINT(1) NOT NULL DEFAULT 0,    -- флаг ручного обнуления аванса администратором
  grnz VARCHAR(32) NULL,
  mileage DECIMAL(12,2) NOT NULL DEFAULT 0,
  car VARCHAR(191) NULL,
  comment TEXT NULL,
  total_driver_payout DECIMAL(12,2) NOT NULL DEFAULT 0,
  rates_applied JSON NULL,                              -- проценты/ставки, применённые при расчёте
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_reports_user_period (user_id, period, year, week_number, month, day),
  CONSTRAINT fk_api_reports_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_reports_user_year (user_id, year),
  INDEX idx_reports_year_week (year, week_number),
  INDEX idx_api_reports_period (period, year, month, day)
) ENGINE=InnoDB;

-- Аудит-лог изменений отчётов API-таблицы reports (в основной схеме аудит ведётся
-- в таблице report_edit_logs с FK на weekly_reports; здесь — зеркало для reports)
CREATE TABLE IF NOT EXISTS report_edit_logs_api (
  id INT AUTO_INCREMENT PRIMARY KEY,
  report_id INT NOT NULL,
  changed_by_user_id INT NOT NULL,
  field_name VARCHAR(64) NOT NULL,
  old_value TEXT,
  new_value TEXT,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_apilogs_report FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_apilogs_user FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_api_logs_report (report_id),
  INDEX idx_api_logs_changed_at (changed_at)
) ENGINE=InnoDB;

-- Демо-аккаунты создаются сидом: php server-php/database/seed.php
-- (пароли: Admin2026! / Manager2026! / Driver2026!)

-- ============================================================
-- АПГРЕЙД существующей базы (деплой до появления дневных отчётов):
-- выполните один раз поверх уже созданной схемы, если колонки ещё не добавлены.
-- (CREATE TABLE IF NOT EXISTS выше новые колонки в существующую таблицу НЕ добавит.)
--   ALTER TABLE weekly_reports
--     ADD COLUMN period ENUM('weekly','daily') NOT NULL DEFAULT 'weekly' AFTER week_number,
--     ADD COLUMN month TINYINT NOT NULL DEFAULT 0 AFTER period,
--     ADD COLUMN day   TINYINT NOT NULL DEFAULT 0 AFTER month;
--   ALTER TABLE weekly_reports DROP INDEX uniq_user_year_week,
--     ADD UNIQUE KEY uniq_user_year_week (user_id, period, year, week_number, month, day);
--
-- АПГРЕЙД: индивидуальные проценты заработка водителей (страница «Пользователи»):
--   ALTER TABLE users
--     ADD COLUMN rate_wheely_pct   DECIMAL(5,2) NULL DEFAULT NULL AFTER must_change_password,
--     ADD COLUMN rate_yandex_pct   DECIMAL(5,2) NULL DEFAULT NULL AFTER rate_wheely_pct,
--     ADD COLUMN rate_own_rent_pct DECIMAL(5,2) NULL DEFAULT NULL AFTER rate_yandex_pct,
--     ADD COLUMN rate_hourly_rent_rub DECIMAL(10,2) NULL DEFAULT NULL AFTER rate_own_rent_pct;
--
-- АПГРЕЙД: заправка по расходной карте (справочная графа корректировок к выплатам).
-- Выполняется скриптом: php server-php/database/migrate-add-fuel-card-expenses.php
-- (идемпотентен; для новых баз колонки уже есть в CREATE TABLE выше)
-- ============================================================

-- ============================================================
-- МИГРАЦИЯ: индивидуальная ставка почасовой аренды (₽/час) для водителей
-- выполняется скриптом: php server-php/database/migrate-add-hourly-rent-rate.php
-- (идемпотентен; для новых баз колонка уже есть в CREATE TABLE users выше)
-- ============================================================
