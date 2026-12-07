<?php
// Миграция: новые графы отчётов (идемпотентна — существующие колонки пропускает).
//   weekly_reports.wheely_station_parking_cash     — Парковка вокзал — наличные (−) [Wheely]:
//                                                    НЕ вычитается из общего заработка по Wheely
//   weekly_reports.wheely_station_parking_noncash  — Парковка вокзал — безналичные (−) [Wheely]:
//                                                    НЕ вычитается из заработка Wheely,
//                                                    автоподтягивается в «Расходы по расходной карте»
//   weekly_reports.rent_station_parking_cash       — Почасовая аренда: Парковка вокзал — наличные (−) → «Компенсации (+)»
//   weekly_reports.rent_station_parking_noncash    — (устарело) Аренда: Парковка вокзал — безналичные (−)
//   weekly_reports.rent_other_expenses_noncash     — Аренда: Прочие расходы — безналичные (−)
//   weekly_reports.card_expenses                   — Корректировки: Расходы по расходной карте (−)
// Старая устаревшая графа wheely_airport_parking сохраняется (в расчёте не участвует);
// при переносе её сумма попадает в безналиную парковку вокзала на стороне клиента (migrateReport).
// Запуск: php server-php/database/migrate-add-station-parking-card-expenses.php

require_once __DIR__ . '/../lib/Db.php';

if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Только CLI\n"); }

$pdo = Db::pdo();

$columns = [
    'wheely_station_parking_cash'    => "AFTER wheely_airport_parking",
    'wheely_station_parking_noncash' => "AFTER wheely_station_parking_cash",
    'rent_station_parking_cash'       => "AFTER zsd_own_rent",
    'rent_station_parking_noncash'   => "AFTER rent_station_parking_cash",
    'rent_other_expenses_noncash'    => "AFTER rent_station_parking_noncash",
    'card_expenses'                  => "AFTER zsd_payout",
];

foreach ($columns as $name => $after) {
    $row = $pdo->query(
        "SELECT COUNT(*) AS c FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME   = 'weekly_reports'
           AND COLUMN_NAME  = " . $pdo->quote($name)
    )->fetch(PDO::FETCH_ASSOC);

    if ((int)($row['c'] ?? 0) > 0) {
        echo "OK: колонка weekly_reports.$name уже существует — пропуск.\n";
        continue;
    }

    // AFTER <другой_новой_колонки> может ещё не существовать — добавляем без привязки.
    $hasAfter = false;
    if (preg_match('/AFTER (\w+)/', $after, $m)) {
        $chk = $pdo->query(
            "SELECT COUNT(*) AS c FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME   = 'weekly_reports'
               AND COLUMN_NAME  = " . $pdo->quote($m[1])
        )->fetch(PDO::FETCH_ASSOC);
        $hasAfter = (int)($chk['c'] ?? 0) > 0;
    }

    $sql = "ALTER TABLE weekly_reports ADD COLUMN $name DECIMAL(12,2) NOT NULL DEFAULT 0"
        . ($hasAfter ? " $after" : "");
    $pdo->exec($sql);
    echo "OK: добавлена колонка weekly_reports.$name DECIMAL(12,2) NOT NULL DEFAULT 0.\n";
}

echo "Migrate done (station parking / card expenses).\n";
