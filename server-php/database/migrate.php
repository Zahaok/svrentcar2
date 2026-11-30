<?php
// Применение схемы MySQL (database/schema.mysql.sql) к текущей БД (config: SVDRIVERS_DB_*).
// Запуск: php server-php/database/migrate.php

require_once __DIR__ . '/../lib/Db.php';

if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Только CLI\n"); }

$sql = file_get_contents(__DIR__ . '/schema.mysql.sql');
if ($sql === false) exit("Не найден schema.mysql.sql\n");

// Отбрасываем комментарии и разбиваем на инструкции
$lines = preg_split('/\r\n|\r|\n/', $sql);
$clean = [];
foreach ($lines as $l) {
    $t = ltrim($l);
    if (str_starts_with($t, '--')) continue;
    $clean[] = $l;
}
$stmts = array_filter(array_map('trim', explode(';', implode("\n", $clean))));

$pdo = Db::pdo();
foreach ($stmts as $s) {
    if (preg_match('/^\s*(CREATE DATABASE|USE)\b/i', $s)) continue; // подключаемся к готовой БД из конфига
    $pdo->exec($s);
    echo "OK: " . substr(preg_replace('/\s+/', ' ', $s), 0, 60) . "...\n";
}
echo "Migrate done.\n";
