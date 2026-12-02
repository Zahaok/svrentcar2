<?php
// Миграция: таблица report_attachments — вложения к отчётам, хранимые НА СЕРВЕРЕ
// (метаданные в MySQL, файлы на диске в data/attachments/<report_id>/<uuid>).
// Идемпотентна: если таблица уже есть — ничего не делает.
// Запуск: php server-php/database/migrate-add-report-attachments.php

require_once __DIR__ . '/../lib/Db.php';

if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Только CLI\n"); }

$pdo = Db::pdo();

$row = $pdo->query(
    "SELECT COUNT(*) AS c FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'report_attachments'"
)->fetch(PDO::FETCH_ASSOC);

if ((int)($row['c'] ?? 0) > 0) {
    echo "OK: таблица report_attachments уже существует — миграция не требуется.\n";
    exit(0);
}

$pdo->exec("
CREATE TABLE report_attachments (
  id CHAR(36) PRIMARY KEY,
  report_id INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  mime VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
  size INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_attachments_report FOREIGN KEY (report_id) REFERENCES weekly_reports(id) ON DELETE CASCADE,
  INDEX idx_attachments_report (report_id)
) ENGINE=InnoDB");

echo "OK: создана таблица report_attachments.\n";
echo "Не забудьте выдать веб-процессу права на запись в каталог data/attachments (создаётся автоматически).\n";
