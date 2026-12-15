<?php
// Миграция: приводит каноническую таблицу отчётов reports к колонкам,
// которые использует API /api/reports (server-php/routes/reports.php).
//
//   reports.edited_by_admin                 TINYINT(1) NOT NULL DEFAULT 0
//       — флаг «отчёт изменён менеджером/админом» (пишется в PUT /api/reports/{id});
//   reports.rent_station_parking_noncash    DECIMAL(12,2) NOT NULL DEFAULT 0
//       — устаревшая колонка аренды (парковка вокзал — безналичные), присутствует
//         в списке полей формы/PUT, поэтому должна существовать в схеме reports.
//
// Запуск: php server-php/database/migrate-reports-table-columns.php
// Повторный запуск безопасен (существующие колонки пропускаются).

require_once __DIR__ . '/../lib/Db.php';

if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Только CLI\n"); }

$columns = [
    ['name' => 'edited_by_admin',              'ddl' => "TINYINT(1) NOT NULL DEFAULT 0 AFTER day"],
    ['name' => 'rent_station_parking_noncash', 'ddl' => "DECIMAL(12,2) NOT NULL DEFAULT 0"],
];

$pdo = Db::pdo();
foreach ($columns as $c) {
    $name = $c['name'];
    $exists = $pdo->query(
        "SELECT COUNT(*) FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reports' AND COLUMN_NAME = '$name'"
    )->fetchColumn();
    if ((int)$exists > 0) {
        echo "OK: колонка reports.$name уже существует — пропуск.\n";
        continue;
    }
    $pdo->exec("ALTER TABLE reports ADD COLUMN $name {$c['ddl']}");
    echo "OK: добавлена колонка reports.$name.\n";
}
echo "Migrate done (reports table columns).\n";
