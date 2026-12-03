<?php
// /api/reports/{id}/attachments* — вложения к отчётам (чеки, фото, документы, таблицы, архивы).
// Файлы хранятся НА СЕРВЕРЕ: метаданные — в таблице report_attachments (MySQL),
// содержимое — на диске в SVDRIVERS_DATA_DIR/attachments/<report_id>/<attachment_id>.
// В localStorage / записи отчётов base64-данные больше не попадают.
//
// Права (совпадают с логикой отчётов):
//   список/просмотр — владелец отчёта, менеджер, админ;
//   добавление/удаление — владелец отчёта, менеджер, админ;
//   удаление чужого вложения рядовым водителем — 403.

require_once __DIR__ . '/../lib/http.php';
require_once __DIR__ . '/../lib/Db.php';

const ATTACHMENT_MAX_BYTES = 1048576;        // 1 МБ на файл
const ATTACHMENT_MAX_PER_REPORT = 10;        // максимум вложений в одном отчёте

// Распространённые форматы: изображения / документы / таблицы / архивы
const ATTACHMENT_ALLOWED_EXTENSIONS = [
    'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'svg', 'tif', 'tiff',
    'pdf', 'doc', 'docx', 'txt', 'rtf', 'odt',
    'xls', 'xlsx', 'csv', 'ods',
    'zip', 'rar', '7z', 'gz',
];

const ATTACHMENT_ALLOWED_MIMES = [
    // изображения
    'image/jpeg', 'image/pjpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp',
    'image/heic', 'image/heif', 'image/svg+xml', 'image/tiff', 'image/x-ms-bmp',
    // документы
    'application/pdf', 'application/msword', 'application/xml', 'text/xml',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text',
    'text/plain', 'application/rtf', 'text/rtf',
    // таблицы
    'application/vnd.ms-excel', 'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.oasis.opendocument.spreadsheet',
    // архивы
    'application/zip', 'application/x-zip-compressed', 'application/x-rar-compressed',
    'application/vnd.rar', 'application/x-7z-compressed', 'application/gzip', 'application/x-gzip',
    // octet-stream допускается для файлов, где браузер не распознал MIME (расширение всё равно проверяется)
    'application/octet-stream',
];

function attachments_dir(int $reportId): string
{
    return rtrim($GLOBALS['SVDRIVERS_DATA_DIR'], '\\/') . '/attachments/' . $reportId;
}

function attachment_file_path(int $reportId, string $attId): string
{
    return attachments_dir($reportId) . '/' . $attId;
}

// Метаданные строки БД -> DTO клиента (без содержимого файла)
function attachment_dto(array $r): array
{
    return [
        'id'       => $r['id'],
        'name'     => $r['name'],
        'mime'     => $r['mime'],
        'size'     => (int)$r['size'],
        'added_at' => $r['created_at'],
    ];
}

// Проверка прав на операцию с вложениями отчёта
function assert_can_manage_attachments(array $user, array $report): void
{
    if (in_array($user['role'], ['manager', 'admin'], true)) return;
    if ((int)$report['user_id'] === (int)$user['id']) return;
    forbidden('Вложения доступны только владельцу отчёта, руководителю или администратору');
}

// main() вызывается из index.php с путём после '/reports/{id}'.
// Путь вида: '/12/attachments', '/12/attachments/<uuid>', '/12/attachments/<uuid>/download'
function route_report_attachments(string $method, string $path): void
{
    if (!preg_match('#^/(\d+)/attachments(/.*)?$#', $path, $m)) {
        notfound('Эндпоинт не найден');
    }
    $reportId = (int)$m[1];
    $sub      = rtrim($m[2] ?? '', '/');

    $user = require_auth();
    $report = Db::one('SELECT * FROM weekly_reports WHERE id = ?', [$reportId]);
    if (!$report) notfound('Отчёт не найден');
    assert_can_manage_attachments($user, $report);

    // GET /api/reports/{id}/attachments — список вложений (метаданные, без содержимого)
    if ($sub === '' && $method === 'GET') {
        $rows = Db::all(
            'SELECT id, name, mime, size, created_at FROM report_attachments
             WHERE report_id = ? ORDER BY created_at ASC, id ASC',
            [$reportId]
        );
        json_out(200, ['attachments' => array_map('attachment_dto', $rows)]);
    }

    // POST /api/reports/{id}/attachments — загрузка одного файла
    // body: { name, mime, data: "<base64 содержимого>" }
    if ($sub === '' && $method === 'POST') {
        $b = body();
        $name = mb_substr(trim((string)($b['name'] ?? '')), 0, 255);
        if ($name === '') bad('Не указано имя файла');
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        if (!in_array($ext, ATTACHMENT_ALLOWED_EXTENSIONS, true)) {
            bad('Файл «' . $name . '» недопустимого формата. Разрешены: изображения (jpg, png, gif, webp…), '
                . 'документы (pdf, doc(x), txt, rtf, odt), таблицы (xls(x), csv, ods), архивы (zip, rar, 7z, gz)');
        }
        $mime = (string)($b['mime'] ?? '');
        if ($mime !== '' && !in_array(strtolower($mime), ATTACHMENT_ALLOWED_MIMES, true)) {
            bad('Недопустимый тип файла: ' . $mime);
        }
        if ($mime === '') $mime = 'application/octet-stream';

        $raw = $b['data'] ?? '';
        // допускаем и «чистый» base64, и data URL (старые клиенты)
        if (is_string($raw) && preg_match('#^data:[^;]+;base64,#', $raw)) {
            $raw = substr($raw, strpos($raw, ',') + 1);
        }
        if (!is_string($raw) || $raw === '') bad('Пустое содержимое файла');
        if (strlen($raw) > intdiv(ATTACHMENT_MAX_BYTES, 3) * 4 + 512) {
            bad('Файл «' . $name . '» слишком большой (максимум 1 МБ). Изображения должны быть сжаты на клиенте.');
        }
        $bytes = base64_decode($raw, true);
        if ($bytes === false) bad('Содержимое файла повреждено (ошибка base64)');
        if (strlen($bytes) > ATTACHMENT_MAX_BYTES) {
            bad('Файл «' . $name . '» слишком большой: ' . strlen($bytes) . ' байт (максимум 1 МБ)');
        }

        $count = (int)(Db::one('SELECT COUNT(*) AS c FROM report_attachments WHERE report_id = ?', [$reportId])['c'] ?? 0);
        if ($count >= ATTACHMENT_MAX_PER_REPORT) {
            bad('Максимум ' . ATTACHMENT_MAX_PER_REPORT . ' вложений на отчёт');
        }

        $attId = new_uuid();
        $dir = attachments_dir($reportId);
        if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
            json_out(500, ['error' => 'Не удалось создать каталог для хранения вложений (' . $dir . ')']);
        }
        if (file_put_contents(attachment_file_path($reportId, $attId), $bytes) === false) {
            json_out(500, ['error' => 'Не удалось записать файл вложения на диск']);
        }

        Db::run(
            'INSERT INTO report_attachments (id, report_id, name, mime, size) VALUES (?, ?, ?, ?, ?)',
            [$attId, $reportId, $name, $mime, strlen($bytes)]
        );

        $row = Db::one('SELECT id, name, mime, size, created_at FROM report_attachments WHERE id = ?', [$attId]);
        json_out(201, ['attachment' => attachment_dto($row)]);
    }

    // DELETE /api/reports/{id}/attachments/{attId} — удаление вложения
    if ($sub !== '' && $method === 'DELETE') {
        $attId = substr($sub, 1);
        if (!preg_match('#^[0-9a-fA-F-]{36}$#', $attId)) notfound('Вложение не найдено');
        $row = Db::one('SELECT * FROM report_attachments WHERE id = ? AND report_id = ?', [$attId, $reportId]);
        if (!$row) notfound('Вложение не найдено');
        @unlink(attachment_file_path($reportId, $attId));
        Db::run('DELETE FROM report_attachments WHERE id = ? AND report_id = ?', [$attId, $reportId]);
        json_out(200, ['ok' => true]);
    }

    // GET /api/reports/{id}/attachments/{attId}/download — содержимое файла
    if ($sub !== '' && $method === 'GET') {
        if (!preg_match('#^/([0-9a-fA-F-]{36})/download$#', $sub, $mm)) notfound('Вложение не найдено');
        $attId = $mm[1];
        $row = Db::one('SELECT * FROM report_attachments WHERE id = ? AND report_id = ?', [$attId, $reportId]);
        if (!$row) notfound('Вложение не найдено');
        $file = attachment_file_path($reportId, $attId);
        if (!is_file($file)) notfound('Файл вложения отсутствует на сервере');

        http_response_code(200);
        header('Content-Type: ' . ($row['mime'] ?: 'application/octet-stream'));
        header('Content-Length: ' . (string)filesize($file));
        // ASCII fallback + UTF-8 имя (RFC 5987)
        $ascii = preg_replace('/[^A-Za-z0-9._-]/', '_', (string)$row['name']) ?: 'file';
        header('Content-Disposition: attachment; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode((string)$row['name']));
        header('X-Content-Type-Options: nosniff');
        readfile($file);
        exit;
    }

    notfound('Эндпоинт не найден');
}

// Каскадная очистка файловых вложений при удалении отчёта через API
// (внешний ключ ON DELETE CASCADE чистит строки БД, но файлы на диске — нет).
function delete_report_attachment_files(int $reportId): void
{
    $dir = attachments_dir($reportId);
    if (!is_dir($dir)) return;
    foreach (scandir($dir) ?: [] as $f) {
        if ($f === '.' || $f === '..') continue;
        @unlink("$dir/$f");
    }
    @rmdir($dir);
}
