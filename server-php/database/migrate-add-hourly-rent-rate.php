<?php
// Миграция: добавление колонки users.rate_hourly_rent_rub — индивидуальная
// ставка почасовой аренды (₽/час) для водителей (страница «Пользователи»).
// Идемпотентен: если колонка уже есть — ничего не делает.
// Запуск: php server-php/database/migrate-add-hourly-rent-rate.php

require_once __DIR__ . '/../lib/Db.php';

if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Только CLI\n"); }

$pdo = Db::pdo();

$row = $pdo->query(
    "SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME   = 'users'
       AND COLUMN_NAME  = 'rate_hourly_rent_rub'"
)->fetch(PDO::FETCH_ASSOC);

if ((int)($row['c'] ?? 0) > 0) {
    echo "OK: колонка users.rate_hourly_rent_rub уже существует — миграция не требуется.\n";
    exit(0);
}

$after = $pdo->query(
    "SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME   = 'users'
       AND COLUMN_NAME  = 'rate_own_rent_pct'"
)->fetch(PDO::FETCH_ASSOC);

$sql = ((int)($after['c'] ?? 0) > 0)
    ? "ALTER TABLE users ADD COLUMN rate_hourly_rent_rub DECIMAL(10,2) NULL DEFAULT NULL AFTER rate_own_rent_pct"
    : "ALTER TABLE users ADD COLUMN rate_hourly_rent_rub DECIMAL(10,2) NULL DEFAULT NULL";

$pdo->exec($sql);
echo "OK: добавлена колонка users.rate_hourly_rent_rub DECIMAL(10,2) NULL.\n";
