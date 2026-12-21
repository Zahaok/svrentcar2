<?php
// Миграция: добавление графы «Аванс» (advance) в таблицы отчётов.
//
//   weekly_reports.advance               DECIMAL(12,2) DEFAULT 0 — сумма аванса
//   weekly_reports.advance_reset_by_admin TINYINT(1) DEFAULT 0   — флаг ручного обнуления админом
//   reports.advance                      DECIMAL(12,2) DEFAULT 0
//   reports.advanceResetByAdmin          TINYINT(1) DEFAULT 0    (API-совместимая схема, camelCase)
//
// Бизнес-логика (server-php/routes/reports.php, compute_advance):
//   Аванс = Итоговый заработок водителя − Сумма, подлежащая возврату (переводу);
//   отрицательная разница -> 0; при advance_reset_by_admin=1 аванс всегда 0
//   и авторасчёт не перезаписывает значение до вмешательства администратора.
//
// Запуск: php server-php/database/migrate-add-advance.php
// Повторный запуск безопасен (существующие колонки пропускаются).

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
    ['weekly_reports', 'advance',                'DECIMAL(12,2) NOT NULL DEFAULT 0'],
    ['weekly_reports', 'advance_reset_by_admin', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['reports',        'advance',                'DECIMAL(12,2) NOT NULL DEFAULT 0'],
    ['reports',        'advanceResetByAdmin',    'TINYINT(1) NOT NULL DEFAULT 0'],
];

foreach ($targets as [$table, $column, $ddl]) {
    if (!table_exists($pdo, $table)) {
        echo "SKIP: таблица $table отсутствует.\n";
        continue;
    }
    if (has_column($pdo, $table, $column)) {
        echo "OK: $table.$column уже существует — миграция не требуется.\n";
        continue;
    }
    $pdo->exec("ALTER TABLE $table ADD COLUMN $column $ddl");
    echo "OK: добавлена колонка $table.$column $ddl.\n";
}

echo "Миграция завершена (advance / advance_reset_by_admin).\n";
