<?php
// SVdrivers PHP — HTTP-хелперы: JSON-ответы, чтение тела запроса, авторизация.

require_once __DIR__ . '/Jwt.php';
require_once __DIR__ . '/Db.php';

function json_out(int $status, array $data): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function body(bool $allowAnyMethod = false): array
{
    // Только для POST/PUT по умолчанию; GET-запросы с телом — редкость (используется в token-info)
    if (!$allowAnyMethod && !in_array($_SERVER['REQUEST_METHOD'] ?? '', ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
        return [];
    }
    // На FastCGI php://input доступен только для ОДНОГО чтения. index.php мог прочитать
    // тело ради fallback-маршрутизации — переиспользуем кэш, иначе body() вернёт пустоту.
    $raw = $GLOBALS['SVDRIVERS_RAW_BODY'] ?? null;
    if (!is_string($raw)) {
        $raw = file_get_contents('php://input');
        if (is_string($raw) && $raw !== '') {
            $GLOBALS['SVDRIVERS_RAW_BODY'] = $raw;
        }
    }
    if ($raw === false || $raw === '') return [];
    $d = json_decode($raw, true);
    if (!is_array($d)) return [];
    unset($d['path']); // служебное поле fallback-маршрутизации не является частью payload
    return $d;
}

function bad(string $msg): never        { json_out(400, ['error' => $msg]); }
function unauthorized(string $msg = 'Требуется авторизация'): never { json_out(401, ['error' => $msg]); }
function forbidden(string $msg = 'Недостаточно прав'): never         { json_out(403, ['error' => $msg]); }
function notfound(string $msg = 'Не найдено'): never                { json_out(404, ['error' => $msg]); }

// ─── Индивидуальные проценты заработка водителей ────────────────────────────
// Хранятся в таблице users в колонках rate_wheely_pct / rate_yandex_pct /
// rate_own_rent_pct / rate_hourly_rent_rub (NULL = «использовать глобальную настройку расчётов»).
const DRIVER_RATE_COLUMNS = [
    'wheelySharePct'   => 'rate_wheely_pct',
    'yandexSharePct'   => 'rate_yandex_pct',
    'ownRentSharePct'  => 'rate_own_rent_pct',
    'hourlyRentRateRub' => 'rate_hourly_rent_rub', // ₽/час — не проценты, своя граница валидации
];

// Диапазон допустимых значений по ключу ставки (проценты 1..99, рубли 0..1 000 000).
const DRIVER_RATE_RANGES = [
    'wheelySharePct'    => [1, 99],
    'yandexSharePct'    => [1, 99],
    'ownRentSharePct'   => [1, 99],
    'hourlyRentRateRub' => [0, 1_000_000],
];

// Строка пользователя -> DTO { wheelySharePct, yandexSharePct, ownRentSharePct, hourlyRentRateRub } | null
function driver_rates_of(?array $u): ?array
{
    if (!$u) return null;
    $out = [];
    foreach (DRIVER_RATE_COLUMNS as $key => $col) {
        $v = $u[$col] ?? null;
        $out[$key] = ($v === null || $v === '') ? null : round((float)$v, 2);
    }
    // Полностью пустой набор = «проценты не настроены» (расчёт по глобальным).
    return array_filter($out, fn($v) => $v !== null) !== [] ? $out : null;
}

// Payload rates -> map колонок (число 1..99 или NULL). null/[] на входе = сброс всех.
// Бросает InvalidArgumentException при некорректном значении.
function normalize_driver_rates(mixed $rates): array
{
    if ($rates === null || $rates === [] || $rates === false) {
        return array_fill_keys(array_values(DRIVER_RATE_COLUMNS), null);
    }
    if (!is_array($rates)) throw new InvalidArgumentException('rates должен быть объектом или null');
    $cols = [];
    foreach (DRIVER_RATE_COLUMNS as $key => $col) {
        if (!array_key_exists($key, $rates)) { $cols[$col] = null; continue; }
        $v = $rates[$key];
        if ($v === null || $v === '') { $cols[$col] = null; continue; }
        if (!is_numeric($v)) throw new InvalidArgumentException("Поле '$key' должно быть числом");
        $n = (float)$v;
        [$min, $max] = DRIVER_RATE_RANGES[$key];
        if ($n < $min || $n > $max) {
            throw new InvalidArgumentException("Поле '$key' должно быть от $min до $max");
        }
        $cols[$col] = round($n, 2);
    }
    return $cols;
}

// Публичное представление пользователя — password_hash НИКОГДА не отдаётся клиенту
function public_user(?array $u): ?array
{
    if (!$u) return null;
    return [
        'id'                   => (int)$u['id'],
        'username'             => $u['username'],
        'email'                => $u['email'],
        'role'                 => $u['role'],
        'must_change_password' => (bool)$u['must_change_password'],
        'created_at'           => $u['created_at'],
        'last_login_at'        => $u['last_login_at'] ?? null,
        'rates'                => driver_rates_of($u),
    ];
}

// Валидация пароля — те же правила, что в Express-версии
function validate_password(mixed $pw): ?string
{
    if (!is_string($pw) || mb_strlen($pw) < 8) return 'Пароль должен быть не короче 8 символов';
    if (!preg_match('/[A-Za-zА-Яа-яЁё]/u', $pw) || !preg_match('/\d/u', $pw)) {
        return 'Пароль должен содержать буквы и цифры';
    }
    return null;
}

// Разбор Bearer-токена; при успехе возвращает строку токена
function bearer_token(): ?string
{
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if ($h === '' && function_exists('apache_request_headers')) {
        $hdrs = apache_request_headers();
        $h = $hdrs['Authorization'] ?? $hdrs['authorization'] ?? '';
    }
    if (is_string($h) && str_starts_with($h, 'Bearer ')) return substr($h, 7);
    return null;
}

// Аутентификация по JWT + загрузка пользователя из БД. Останавливает запрос с 401 при ошибке.
function require_auth(): array
{
    $token = bearer_token();
    if (!$token) unauthorized();
    $payload = Jwt::verify($token);
    if (!$payload || !isset($payload['sub'])) unauthorized('Сессия истекла, войдите заново');
    $user = Db::one('SELECT * FROM users WHERE id = ?', [(int)$payload['sub']]);
    if (!$user) unauthorized('Пользователь не найден');
    return $user;
}

function require_admin(array $user): void
{
    if ($user['role'] !== 'admin') forbidden('Только для администратора');
}

function require_manager(array $user): void
{
    if (!in_array($user['role'], ['manager', 'admin'], true)) forbidden('Только для руководителя или администратора');
}

function new_uuid(): string
{
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
    $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}
