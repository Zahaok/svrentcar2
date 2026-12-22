<?php
// Миграция: новые числовые колонки отчётов (суммы в рублях) —
//   weekly_reports.wheely_station_parking_cash     — парковка вокзал Wheely, наличные (− из заработка, +Н автоподтягивается в компенсации)
//   weekly_reports.wheely_station_parking_noncash  — парковка вокзал Wheely, безналичные (− из заработка)
//   weekly_reports.other_expenses_cash             — прочие расходы (почасовая аренда), наличные (+Н автоподтягиваются в компенсации)
//   weekly_reports.other_expenses_noncash          — прочие расходы (почасовая аренда), безналичные
//   weekly_reports.adjustment_expenses             — «Прочие расходы (+)» в корректировках к выплатам (прибавляются к выплате)
// Идемпотентен: если колонка уже есть — пропускается (проверка information_schema).
// Запуск: php server-php/database/migrate-add-report-expense-fields.php

require_once __DIR__ . '/../lib/Db.php';

if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Только CLI\n"); }

$pdo = Db::pdo();

// Колонка => тип и позиция (AFTER существующей колонки, если она на месте)
$columns = [
    'wheely_station_parking_cash'    => ['after' => 'wheely_airport_parking'],
    'wheely_station_parking_noncash' => ['after' => 'wheely_station_parking_cash'],
    'other_expenses_cash'            => ['after' => 'hourly_rent_hours'],
    'other_expenses_noncash'         => ['after' => 'other_expenses_cash'],
    'adjustment_expenses'            => ['after' => 'adjustment_bonuses'],
];

function column_exists(PDO $pdo, string $table, string $column): bool
{
    $st = $pdo->prepare(
        "SELECT COUNT(*) AS c FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME   = ?
           AND COLUMN_NAME  = ?"
    );
    $st->execute([$table, $column]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return (int)($row['c'] ?? 0) > 0;
}

$table = 'weekly_reports';
$added = 0;
$skipped = 0;

foreach ($columns as $column => $opts) {
    if (column_exists($pdo, $table, $column)) {
        echo "SKIP: колонка {$table}.{$column} уже существует.\n";
        $skipped++;
        continue;
    }
    // AFTER указываем только если опорная колонка действительно есть (иначе — в конец таблицы)
    $after = ($opts['after'] !== null && column_exists($pdo, $table, $opts['after']))
        ? " AFTER {$opts['after']}"
        : '';
    $sql = "ALTER TABLE {$table} ADD COLUMN {$column} DECIMAL(12,2) NOT NULL DEFAULT 0{$after}";
    $pdo->exec($sql);
    echo "OK: добавлена колонка {$table}.{$column} DECIMAL(12,2) NOT NULL DEFAULT 0.\n";
    $added++;
}

echo "Готово: добавлено {$added}, пропущено {$skipped}.\n";
