<?php
// Миграция: добавление колонок «Заправка по расходной карте» — СПРАВОЧНОЙ графы
// блока «Корректировки к выплатам» (сумма НЕ вычитается из общего заработка/выплаты):
//   weekly_reports.fuel_card_expenses  (основная таблица, snake_case)
//   reports.fuelCardExpenses           (таблица-алиас API-совместимой схемы)
// Идемпотентен: существующие колонки пропускаются.
// Запуск: php server-php/database/migrate-add-fuel-card-expenses.php

require_once __DIR__ . '/../lib/Db.php';

if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Только CLI\n"); }

$pdo = Db::pdo();

function has_column(PDO $pdo, string $table, string $column): bool
{
    $st = $pdo->prepare(
        "SELECT COUNT(*) AS c FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?"
    );
    $st->execute([$table, $column]);
    return (int)($st->fetch(PDO::FETCH_ASSOC)['c'] ?? 0) > 0;
}

function table_exists(PDO $pdo, string $table): bool
{
    $st = $pdo->prepare("SELECT COUNT(*) AS c FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?");
    $st->execute([$table]);
    return (int)($st->fetch(PDO::FETCH_ASSOC)['c'] ?? 0) > 0;
}

$targets = [
    ['weekly_reports', 'fuel_card_expenses', 'AFTER card_expenses'],
    ['reports',        'fuelCardExpenses',   'AFTER cardExpenses'],
];

foreach ($targets as [$table, $column, $after]) {
    if (!table_exists($pdo, $table)) {
        echo "SKIP: таблица $table отсутствует.\n";
        continue;
    }
    if (has_column($pdo, $table, $column)) {
        echo "OK: $table.$column уже существует — миграция не требуется.\n";
        continue;
    }
    $sql = has_column($pdo, $table, $after === 'AFTER card_expenses' ? 'card_expenses' : 'cardExpenses')
        ? "ALTER TABLE $table ADD COLUMN $column DECIMAL(12,2) NOT NULL DEFAULT 0 $after"
        : "ALTER TABLE $table ADD COLUMN $column DECIMAL(12,2) NOT NULL DEFAULT 0";
    $pdo->exec($sql);
    echo "OK: добавлена колонка $table.$column DECIMAL(12,2) NOT NULL DEFAULT 0.\n";
}

echo "Миграция завершена.\n";
