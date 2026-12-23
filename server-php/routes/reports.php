<?php
// /api/reports* — отчёты водителей (недельные и дневные, одна логика) + аудит-лог изменений.
// Права (как в матрице README):
//   driver  — видит/создаёт/редактирует/удаляет только СВОИ отчёты;
//   manager — видит все, редактирует чужие (с записью в report_edit_logs);
//   admin   — полный доступ, редактирование чужих тоже логируется.

require_once __DIR__ . '/../lib/http.php';
require_once __DIR__ . '/../lib/UsersRepo.php';
require_once __DIR__ . '/../lib/Db.php';

const REPORT_NUMERIC_FIELDS = [
    'mileage', 'wheely_gross', 'wheely_agent_fee', 'wheely_airport_parking',
    'wheely_station_parking_cash', 'wheely_station_parking_noncash',
    'sober_driver', 'wheely_tips', 'yandex_gross', 'yandex_tips', 'zsd',
    'own_rent_gross', 'zsd_own_rent',
    'rent_station_parking_cash', 'rent_station_parking_noncash', 'rent_other_expenses_noncash',
    'hourly_rent_hours', 'compensations',
    'bonuses', 'adjustment_bonuses', 'fines', 'zsd_payout', 'card_expenses', 'fuel_card_expenses', 'total_driver_payout',
    // Аванс: сумма, автоматически рассчитываемая сервером (см. compute_advance).
    // advanceResetByAdmin — не числовое поле (булев флаг), в список не входит:
    // нормализуется отдельно и всегда перезаписывается сервером при POST/PUT.
    'advance',
];
const REPORT_TEXT_FIELDS = ['grnz', 'car', 'comment'];
// Колонки таблицы reports, отличные от имён полей API (snake_case из REPORT_*_FIELDS):
// корректировки к выплатам хранятся в camelCase-колонках схемы reports.
const REPORT_COLUMN_ALIASES = [
    'adjustment_bonuses' => 'adjustmentBonuses',
    'zsd_payout'         => 'zsdPayout',
    'card_expenses'      => 'cardExpenses',
    'fuel_card_expenses' => 'fuelCardExpenses',
    // Аванс: сумма аванса + флаг ручного обнуления администратором
    'advance_reset_by_admin' => 'advanceResetByAdmin',
];

// Глобальные настройки ставок: на клиенте они в localStorage, сервер хранит
// только индивидуальные проценты водителя (users.rate_*_pct). Фоллбэки совпадают
// с DEFAULT_SETTINGS (src/utils/settings.ts): Яндекс 35%, собственная аренда 30%.
// Важно: по Яндекс доля водителя (35%) участвует только в расчёте его заработка («база»),
// а руководителю подлежит переводу ВЕСЬ общий доход Яндекс (100%) — синхронизировано
// с src/utils/yandex.ts.
const YANDEX_MANAGER_REPAYMENT_SHARE = 1.0; // 100% общего дохода Яндекс переводится руководителю

function global_settings_map(): array
{
    return ['yandexSharePct' => 35.0, 'ownRentSharePct' => 30.0];
}

// Индивидуальные проценты водителя из БД (users) -> map ставок для report_share_percs.
function driver_rates_from_db(int $userId): array
{
    try {
        $u = Db::one('SELECT rate_yandex_pct, rate_own_rent_pct FROM users WHERE id = ?', [$userId]);
    } catch (Throwable $e) {
        return [];
    }
    if (!$u) return [];
    $out = [];
    if ($u['rate_yandex_pct'] !== null)   $out['yandexSharePct']   = (float)$u['rate_yandex_pct'];
    if ($u['rate_own_rent_pct'] !== null) $out['ownRentSharePct']  = (float)$u['rate_own_rent_pct'];
    return $out;
}

// ─── Серверный расчёт «Аванс» (advance) ──────────────────────────────────────
// Формула (синхронизирована с клиентской — src/utils/advance.ts):
//   Аванс = Итоговый заработок водителя (total_driver_payout)
//           − Сумма, подлежащая возврату руководителю (переводу):
//             Яндекс (весь общий доход, 100%) + Собственная аренда × (100% − ownRentShare%).
// Wheely в «подлежит переводу» не входит (70% удерживает сервис автоматически).
// Если разница отрицательная — аванс равен 0 (в минус не уходит).
// При advance_reset_by_admin = 1 аванс всегда 0 и авторасчёт не применяется.
function rates_pct_map(?array $rates): array
{
    $norm = [];
    if ($rates) {
        foreach ($rates as $k => $v) {
            if (is_numeric($v)) $norm[strtolower((string)$k)] = (float)$v;
        }
    }
    return $norm;
}

// Приоритет ставок: сохранённые в отчёте (rates_applied) > индивидуальные
// проценты водителя (users.rates_json) > глобальные настройки (settings).
function report_share_percs(array $report, ?array $driverRates, array $globalSettings): array
{
    $stored = null;
    if (!empty($report['rates_applied'])) {
        $decoded = is_string($report['rates_applied']) ? json_decode($report['rates_applied'], true) : $report['rates_applied'];
        if (is_array($decoded)) $stored = $decoded;
    }
    $mStored = rates_pct_map($stored);
    $mDriver = rates_pct_map($driverRates);
    $mGlobal = rates_pct_map($globalSettings);
    $pick = function (string $key, float $fallback) use ($mStored, $mDriver, $mGlobal): float {
        return $mStored[$key] ?? $mDriver[$key] ?? $mGlobal[$key] ?? $fallback;
    };
    return [
        'yandex'   => $pick('yandexsharepct', 35.0),
        'own_rent' => $pick('ownrentsharepct', 30.0),
    ];
}

function compute_advance(array $report, ?array $driverRates, array $globalSettings): float
{
    $payout = (float)($report['total_driver_payout'] ?? 0);
    $percs = report_share_percs($report, $driverRates, $globalSettings);
    // По Яндекс руководителю переводится весь общий доход (100%), независимо от доли водителя.
    $repayment = round((float)($report['yandex_gross'] ?? 0) * YANDEX_MANAGER_REPAYMENT_SHARE)
               + round((float)($report['own_rent_gross'] ?? 0) * (1 - $percs['own_rent'] / 100));
    return max(0.0, round($payout - $repayment, 2));
}

// Нормализация флага ручного обнуления аванса из тела запроса.
// Право обнулять аванс есть ТОЛЬКО у администратора: flag=true от другой роли → 403.
// Удалить обнуление (false) может только администратор; остальные роли флаг не меняют.
function advance_reset_flag(array $b, array $user): ?int
{
    $raw = $b['advanceResetByAdmin'] ?? $b['advance_reset_by_admin'] ?? null;
    if ($raw === null) return null;
    $truthy = !($raw === false || $raw === 0 || $raw === '0' || $raw === '' || $raw === 'false');
    if ($user['role'] !== 'admin') {
        if ($truthy) {
            forbidden('Обнуление аванса доступно только администратору');
        }
        // Не-админ прислал false/0 (штатный сериализованный дефолт формы) — не меняем флаг
        return null;
    }
    return $truthy ? 1 : 0;
}


// Имя колонки таблицы reports для поля API
function report_col(string $f): string
{
    return REPORT_COLUMN_ALIASES[$f] ?? $f;
}
// Период отчёта: weekly (год + ISO-неделя) или daily (год + месяц + день).
// Логика расчёта для обоих типов одна и та же — различается только задание периода.
const REPORT_PERIODS = ['weekly', 'daily'];

function report_fields(): array
{
    return array_merge(REPORT_NUMERIC_FIELDS, REPORT_TEXT_FIELDS);
}

// Нормализация входных данных отчёта
function normalize_report(array $b): array
{
    $out = [];
    foreach (REPORT_NUMERIC_FIELDS as $f) {
        $v = $b[$f] ?? 0;
        if ($v === null || $v === '') { $v = 0; }
        if (!is_numeric($v)) bad("Поле '$f' должно быть числом");
        $out[$f] = round((float)$v, 2);
    }
    foreach (REPORT_TEXT_FIELDS as $f) {
        $out[$f] = isset($b[$f]) && $b[$f] !== null ? mb_substr(trim((string)$b[$f]), 0, 500) : null;
    }
    $year = (int)($b['year'] ?? 0);
    if ($year < 2000 || $year > 2100) bad('Некорректный год');
    $out['year'] = $year;

    $period = ($b['period'] ?? 'weekly') === 'daily' ? 'daily' : 'weekly';
    if (!in_array($b['period'] ?? $period, REPORT_PERIODS, true)) bad('Некорректный тип периода');
    $out['period'] = $period;
    if ($period === 'weekly') {
        $week = (int)($b['week_number'] ?? 0);
        if ($week < 1 || $week > 53) bad('Номер недели должен быть от 1 до 53');
        $out['week_number'] = $week;
        $out['month'] = 0;
        $out['day'] = 0;
    } else {
        $month = (int)($b['month'] ?? 0);
        $day = (int)($b['day'] ?? 0);
        if ($month < 1 || $month > 12) bad('Номер месяца должен быть от 1 до 12');
        $daysInMonth = (int)date('t', mktime(0, 0, 0, $month, 1, $year));
        if ($day < 1 || $day > $daysInMonth) bad("Некорректный день месяца (в месяце $month/$year дней: $daysInMonth)");
        $out['week_number'] = 0;
        $out['month'] = $month;
        $out['day'] = $day;
    }
    return $out;
}

// Ключ уникальности периода (для проверки дублей одним запросом)
function period_key(array $data): string
{
    return $data['period'] === 'daily'
        ? "{$data['year']}-{$data['month']}-{$data['day']}"
        : "{$data['year']}-W{$data['week_number']}";
}

function period_exists(int $userId, array $data, ?int $excludeId = null): bool
{
    $tbl = reports_table();
    $sql = $data['period'] === 'daily'
        ? "SELECT id FROM $tbl WHERE user_id = ? AND period = 'daily' AND year = ? AND month = ? AND day = ?"
        : "SELECT id FROM $tbl WHERE user_id = ? AND period = 'weekly' AND year = ? AND week_number = ?";
    $params = $data['period'] === 'daily'
        ? [$userId, $data['year'], $data['month'], $data['day']]
        : [$userId, $data['year'], $data['week_number']];
    if ($excludeId !== null) { $sql .= ' AND id <> ?'; $params[] = $excludeId; }
    return Db::one($sql, $params) !== null;
}

function duplicate_error(string $period): array
{
    return ['error' => $period === 'daily' ? 'Отчёт за этот день уже существует' : 'Отчёт за эту неделю уже существует'];
}

function can_view(array $user, array $report): bool
{
    return in_array($user['role'], ['manager', 'admin'], true) || (int)$report['user_id'] === (int)$user['id'];
}

// ─── REST API /api/reports: таблица-источник и общие хелперы ────────────────

// Основная таблица отчётов — строго reports (схема database/schema.mysql.sql).
// Автоопределение weekly_reports убрано: при наличии обеих таблиц в БД оно
// выбирало weekly_reports, и INSERT/UPDATE падали с «Unknown column 'rates_applied'».
function reports_table(): string
{
    return 'reports';
}

// Принятые поля отчёта с карты API-имён (camelCase из формы) на колонки таблицы reports.
function report_body_aliases(): array
{
    return [
        'adjustmentBonuses' => 'adjustmentBonuses',
        'zsdPayout'         => 'zsdPayout',
        'cardExpenses'      => 'cardExpenses',
        // Заправка по расходной карте (справочная графа корректировок к выплатам)
        'fuelCardExpenses'  => 'fuelCardExpenses',
    ];
}

// Нормализация данных отчёта в колонки таблицы reports:
// поля API (snake_case) переименовываются в camelCase-колонки корректировок схемы reports.
function normalize_report_api(array $b): array
{
    foreach (REPORT_COLUMN_ALIASES as $field => $col) {
        if ($field !== $col && !array_key_exists($field, $b) && array_key_exists($col, $b)) {
            $b[$field] = $b[$col];
        }
    }
    $out = normalize_report($b);
    foreach (REPORT_COLUMN_ALIASES as $field => $col) {
        if ($field !== $col && array_key_exists($field, $out)) {
            $out[$col] = $out[$field];
            unset($out[$field]);
        }
    }
    return $out;
}


// Вложения отчёта (из report_attachments) -> DTO-массив для поля attachments
function report_attachments_dto(int $reportId): array
{
    try {
        $rows = Db::all(
            'SELECT id, name, mime, size, created_at FROM report_attachments WHERE report_id = ? ORDER BY created_at ASC, id ASC',
            [$reportId]
        );
    } catch (Throwable $e) {
        return [];
    }
    return array_map(fn($r) => [
        'id'       => $r['id'],
        'name'     => $r['name'],
        'mime'     => $r['mime'],
        'size'     => (int)$r['size'],
        'added_at' => $r['created_at'],
    ], $rows);
}

function attach_report_attachments(array &$report): void
{
    $report['attachments'] = report_attachments_dto((int)$report['id']);
}

// PUT /api/reports/{id}: нормализация значения поля для сравнения/записи
function report_field_value(string $f, mixed $v): mixed
{
    if (in_array($f, REPORT_TEXT_FIELDS, true)) {
        return ($v === null || $v === '') ? null : mb_substr(trim((string)$v), 0, 500);
    }
    if ($v === null || $v === '') return 0;
    if (!is_numeric($v)) bad("Поле '$f' должно быть числом");
    return round((float)$v, 2);
}

// SELECT-запрос с фильтрами списка отчётов (query: userId / year / period).
// Путь после '/api' мог не сохраниться при rewrite в IIS — тогда фильтры
// приходят в JSON-теле (резервное поле "path" обрабатывает index.php/body()).
function reports_list_query(array $user): array
{
    $get = $_GET;
    if (($user['role'] ?? '') !== 'driver') {
        $b = body(true); // кэш php://input из index.php; GET без тела => []
        if ($b !== []) {
            foreach (['userId', 'year', 'period'] as $k) {
                if (empty($get[$k]) && isset($b[$k])) $get[$k] = $b[$k];
            }
        }
    }
    return $get;
}

function route_reports(string $method, string $path): void
{
    $user = require_auth();
    $tbl = reports_table();

    // GET /api/reports?userId=&year=&period=weekly|daily — список отчётов + аудит-логи.
    // driver — только свои (фильтр по user_id), manager/admin — все.
    // К каждому отчёту прикрепляется массив attachments из report_attachments.
    if ($path === '' && $method === 'GET') {
        $q = reports_list_query($user);
        $where = [];
        $params = [];
        if ($user['role'] === 'driver') {
            $where[] = 'r.user_id = ?';
            $params[] = (int)$user['id'];
        } elseif (!empty($q['userId'])) {
            $where[] = 'r.user_id = ?';
            $params[] = (int)$q['userId'];
        }
        if (!empty($q['year'])) {
            $where[] = 'r.year = ?';
            $params[] = (int)$q['year'];
        }
        if (!empty($q['period']) && in_array($q['period'], REPORT_PERIODS, true)) {
            $where[] = 'r.period = ?';
            $params[] = $q['period'];
        }
        $sql = "SELECT r.*, u.username FROM $tbl r JOIN users u ON u.id = r.user_id";
        if ($where) $sql .= ' WHERE ' . implode(' AND ', $where);
        $sql .= ' ORDER BY r.year DESC, r.period ASC, r.week_number DESC, r.month DESC, r.day DESC';
        $reports = Db::all($sql, $params);
        foreach ($reports as &$rep) {
            attach_report_attachments($rep);
        }
        unset($rep);

        // Аудит-лог изменений (manager/admin) — по всем отчётам или по своим (driver)
        $editLogs = [];
        if ($reports) {
            $ids = array_map(fn($r) => (int)$r['id'], $reports);
            $ph = implode(',', array_fill(0, count($ids), '?'));
            try {
                $editLogs = Db::all(
                    "SELECT l.*, u.username AS changed_by FROM report_edit_logs l
                     JOIN users u ON u.id = l.changed_by_user_id
                     WHERE l.report_id IN ($ph)
                     ORDER BY l.changed_at DESC, l.id DESC",
                    $ids
                );
            } catch (Throwable $e) {
                $editLogs = []; // в старых базах лог может отсутствовать
            }
        }
        json_out(200, ['reports' => $reports, 'editLogs' => $editLogs]);
    }

    // POST /api/reports — создание (водитель — только свой; менеджер/админ — любой userId).
    // Возвращает { "report": <созданная запись из БД> }.
    if ($path === '' && $method === 'POST') {
        $b = body();
        if (($b['period'] ?? 'weekly') !== 'daily') {
            bad('Еженедельные отчёты формируются автоматически суммированием ежедневных — ручное создание недоступно');
        }
        $targetUserId = isset($b['userId']) ? (int)$b['userId'] : (int)$user['id'];
        if ($targetUserId !== (int)$user['id'] && $user['role'] === 'driver') {
            forbidden('Водитель может создавать только свои отчёты');
        }
        if (!UsersRepo::byId($targetUserId)) bad('Водитель не найден');
        // camelCase из формы (adjustmentBonuses / zsdPayout / cardExpenses) -> колонки таблицы
        foreach (report_body_aliases() as $camel => $col) {
            if (!array_key_exists($col, $b) && array_key_exists($camel, $b)) $b[$col] = $b[$camel];
        }
        $data = normalize_report_api($b);

        if (period_exists($targetUserId, $data)) json_out(409, duplicate_error($data['period']));

        // Аванс: сервер — источник правды. Флаг обнуления принимает только администратор
        // (advance_reset_flag → 403 для других ролей при true).
        $resetFlag = advance_reset_flag($b, $user) ?? 0;
        $data['advanceResetByAdmin'] = $resetFlag;
        $data['advance'] = $resetFlag === 1 ? 0.0 : compute_advance($data, driver_rates_from_db($targetUserId), global_settings_map());

        // rates_applied есть только в таблице reports — фиксируем применённые ставки
        $rates = $b['rates_applied'] ?? $b['ratesApplied'] ?? null;
        if (is_array($rates) && $rates !== []) {
            $data['rates_applied'] = json_encode($rates, JSON_UNESCAPED_UNICODE);
        } elseif ($tbl === 'reports') {
            $data['rates_applied'] = null;
        } else {
            unset($data['rates_applied']);
        }

        $cols = ['user_id', ...array_keys($data)];
        $placeholders = implode(', ', array_fill(0, count($cols), '?'));
        Db::run(
            "INSERT INTO $tbl (" . implode(', ', $cols) . ") VALUES ($placeholders)",
            array_merge([$targetUserId], array_values($data))
        );
        $id = (int)Db::pdo()->lastInsertId();
        $created = Db::one("SELECT * FROM $tbl WHERE id = ?", [$id]);
        if ($created) attach_report_attachments($created);
        json_out(201, ['report' => $created]);
    }

    if (preg_match('#^/(\d+)(/.*)?$#', $path, $m)) {
        $reportId = (int)$m[1];
        $sub = $m[2] ?? '';
        $report = Db::one("SELECT * FROM $tbl WHERE id = ?", [$reportId]);
        if (!$report) notfound('Отчёт не найден');

        // GET /api/reports/{id}/logs — аудит-лог (менеджер/админ)
        if ($sub === '/logs' && $method === 'GET') {
            require_manager($user);
            $logs = Db::all(
                'SELECT l.*, u.username AS changed_by FROM report_edit_logs l
                 JOIN users u ON u.id = l.changed_by_user_id
                 WHERE l.report_id = ? ORDER BY l.changed_at DESC, l.id DESC',
                [$reportId]
            );
            json_out(200, ['logs' => $logs]);
        }

        if ($sub === '' && $method === 'GET') {
            if (!can_view($user, $report)) forbidden();
            json_out(200, ['report' => $report]);
        }

        // PUT /api/reports/{id} — редактирование отчёта: manager/admin — любого;
        // водитель — только СВОЙ дневной отчёт (внесение изменений в собственный отчёт).
        // Изменённые поля пишутся в report_edit_logs, обновляется запись в БД;
        // ответ: { "report": <обновлённый отчёт>, "logs": <новые логи> }.
        if ($sub === '' && $method === 'PUT') {
            $isOwner = (int)$report['user_id'] === (int)$user['id'];
            if ($user['role'] === 'driver') {
                if (!$isOwner) forbidden('Водитель может редактировать только свои отчёты');
            } else {
                require_manager($user);
            }
            if (($report['period'] ?? 'weekly') !== 'daily') {
                bad('Еженедельные отчёты доступны только для чтения: измените дневные отчёты нужной недели');
            }
            $b = body();
            $cols = array_values(array_unique(array_merge(
                array_map('report_col', report_fields()),
                ['adjustmentBonuses', 'advanceResetByAdmin'] // корректировки + флаг обнуления аванса
            )));

            // Поля, принимаемые из тела запроса: колонки таблицы reports + алиасы camelCase из формы
            $incoming = [];
            foreach ($cols as $f) {
                if (array_key_exists($f, $b)) $incoming[$f] = $b[$f];
            }
            foreach (report_body_aliases() as $camel => $col) {
                if (!array_key_exists($col, $incoming) && array_key_exists($camel, $b)) {
                    $incoming[$col] = $b[$camel];
                }
            }

            // Ставки, сохранённые в отчёте (rates_applied — JSON-колонка reports):
            // нужны compute_advance, чтобы аванс авторасчитывался по тем же процентам,
        // по которым посчитан итог (приоритет: ставки отчёта > индивидуальные > глобальные).
        $storedRates = null;
        if (!empty($report['rates_applied'])) {
            $decoded = is_string($report['rates_applied']) ? json_decode($report['rates_applied'], true) : $report['rates_applied'];
            if (is_array($decoded)) $storedRates = $decoded;
        }
            $data = normalize_report_api(array_merge($report, [
                    // из тела запроса берём только известные поля (+ поля периода)
                    ...array_intersect_key($incoming, array_flip(array_merge(
                        $cols, ['year', 'week_number', 'period', 'month', 'day'],
                    ))),
                    // ставки из колонки reports.rates_applied (JSON) — для compute_advance
                    'rates_applied' => $storedRates,
                ]));
            unset($data['advanceResetByAdmin']); // булев флаг — не числовое поле (см. REPORT_NUMERIC_FIELDS)

            // Аванс (advance): сервер — источник правды, клиентское значение игнорируется.
            // Флаг ручного обнуления меняет только администратор (иначе 403 / без изменения).
            $resetReq = advance_reset_flag($b, $user);
            $resetFlag = $resetReq ?? ((int)($report['advanceResetByAdmin'] ?? $report['advance_reset_by_admin'] ?? 0) === 1 ? 1 : 0);
            $data['advanceResetByAdmin'] = $resetFlag;
            $data['advance'] = $resetFlag === 1
                ? 0.0
                : compute_advance($data, driver_rates_from_db((int)$report['user_id']), global_settings_map());

            $set = [];
            $execParams = [];
            $changes = [];
            foreach ($cols as $f) {
                $old = $report[$f] ?? null;
                $new = $data[$f] ?? null;
                $changed = $new === null ? $old !== null : (string)$new !== (string)($old ?? '');
                if ($changed) {
                    $set[] = "$f = ?";
                    $execParams[] = $new;
                    $changes[$f] = [(string)($old ?? ''), (string)($new ?? '')];
                }
            }
            // смена периода (тип / год / неделя / месяц / день) тоже возможна
            $periodChanged = (int)$report['year'] !== $data['year']
                || ($report['period'] ?? 'weekly') !== $data['period']
                || (int)($report['week_number'] ?? 0) !== $data['week_number']
                || (int)($report['month'] ?? 0) !== $data['month']
                || (int)($report['day'] ?? 0) !== $data['day'];
            if ($periodChanged) {
                if (period_exists((int)$report['user_id'], $data, $reportId)) {
                    json_out(409, duplicate_error($data['period']));
                }
                $set[] = 'period = ?';       $execParams[] = $data['period'];
                $set[] = 'year = ?';         $execParams[] = $data['year'];
                $set[] = 'week_number = ?';  $execParams[] = $data['week_number'];
                $set[] = 'month = ?';        $execParams[] = $data['month'];
                $set[] = 'day = ?';          $execParams[] = $data['day'];
                $changes['period'] = [period_key($report), period_key($data)];
            }

            // применённые ставки (колонка rates_applied есть только в таблице reports)
            $rates = $b['rates_applied'] ?? $b['ratesApplied'] ?? null;
            if ($tbl === 'reports' && is_array($rates) && $rates !== []) {
                $ratesJson = json_encode($rates, JSON_UNESCAPED_UNICODE);
                if ((string)($report['rates_applied'] ?? '') !== $ratesJson) {
                    $set[] = 'rates_applied = ?';
                    $execParams[] = $ratesJson;
                    $changes['rates_applied'] = [(string)($report['rates_applied'] ?? ''), $ratesJson];
                }
            }

            // менеджер/админ редактирует отчёт — помечаем (флаг пишется с плейсхолдером:
            // «edited_by_admin = 1» + лишний параметр ломал PDO с HY093 Invalid parameter number)
            if ($user['role'] !== 'driver' && in_array('edited_by_admin', $cols, true)) {
                $set[] = 'edited_by_admin = ?';
                $execParams[] = 1;
            }

            $newLogs = [];
            if ($set) {
                $execParams[] = $reportId;
                Db::run("UPDATE $tbl SET " . implode(', ', $set) . ' WHERE id = ?', $execParams);
            }
            foreach ($changes as $field => [$oldV, $newV]) {
                Db::run(
                    'INSERT INTO report_edit_logs (report_id, changed_by_user_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)',
                    [$reportId, (int)$user['id'], $field, $oldV, $newV]
                );
                $newLogs[] = [
                    'report_id'          => $reportId,
                    'changed_by_user_id' => (int)$user['id'],
                    'changed_by'         => $user['username'],
                    'field_name'         => $field,
                    'old_value'          => $oldV,
                    'new_value'          => $newV,
                    'changed_at'         => date('Y-m-d H:i:s'),
                ];
            }
            $updated = Db::one("SELECT * FROM $tbl WHERE id = ?", [$reportId]);
            if ($updated) attach_report_attachments($updated);
            json_out(200, ['report' => $updated, 'logs' => $newLogs]);
        }

        // DELETE /api/reports/{id} — удаление отчёта: ТОЛЬКО admin
        // (водитель может удалить свой отчёт — историческое поведение клиента).
        // Недельные отчёты — только чтение (агрегат из дневных): удаление запрещено.
        if ($sub === '' && $method === 'DELETE') {
            if (($report['period'] ?? 'weekly') !== 'daily') {
                bad('Еженедельные отчёты доступны только для чтения и формируются из дневных');
            }
            $isOwner = (int)$report['user_id'] === (int)$user['id'];
            if ($user['role'] === 'admin' || ($user['role'] === 'driver' && $isOwner)) {
                // Строки БД чистятся по ON DELETE CASCADE, файлы вложений на диске — руками
                delete_report_attachment_files($reportId);
                Db::run("DELETE FROM $tbl WHERE id = ?", [$reportId]);
                json_out(200, ['ok' => true]);
            }
            forbidden('Удаление доступно только администратору');
        }
    }

    notfound('Эндпоинт не найден');
}
