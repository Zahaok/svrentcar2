// Клиент REST API SVdrivers (PHP + MySQL бэкенд server-php/).
// В dev-режиме запросы проксируются Vite на PHP dev-сервер http://localhost:4000
// (php -S localhost:4000 server-php/dev-router.php, см. vite.config.js),
// в прод-режиме статика и API раздаются с одного сайта IIS — правило ^api/(.*)
// в web.config переписывает их на /server-php/index.php.
export const TOKEN_KEY = 'sv_session_token';

// Базовый путь API относительно КОРНЯ сайта. По умолчанию '/api' — как в DEPLOY-IIS.md.
// Если сайт задеплоен в виртуальный каталог IIS (http://host/SVdrivers/), задайте
// window.SVDRIVERS_API_BASE = '/SVdrivers/api' в index.html до загрузки main.js.
const DEFAULT_API_BASE = '/api';

function apiUrl(path: string): string {
  if (!path.startsWith('/api')) return path;
  const raw = (window as any)?.SVDRIVERS_API_BASE; // например '/SVdrivers/api' или 'http://host:4000/api'
  const base = typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : DEFAULT_API_BASE;
  // Всегда строим абсолютный URL от origin — иначе относительный путь «съедет»
  // при нахождении страницы не в корне (виртуальный каталог, внутренний роут SPA).
  return new URL(base + path.slice('/api'.length), window.location.origin).pathname;
}

async function request<T>(path: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const url = apiUrl(path);
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(options.headers as any || {}) };
  const authHeader = token !== undefined ? token : localStorage.getItem(TOKEN_KEY);
  if (authHeader) headers['Authorization'] = `Bearer ${authHeader}`;
  const res = await fetch(url, { ...options, headers }).catch(() => null);
  // Бэкенд недоступен (например, при статическом деплое только dist/ на IIS без API-сервера):
  // отдаём структурированную ошибку вместо необработанного исключения.
  if (res === null) {
    const err: any = new Error('Сервер SVdrivers недоступен. Проверьте, что PHP-бэкенд (server-php/) скопирован в веб-корень IIS и настроено правило /api/* в web.config (см. DEPLOY-IIS.md, раздел 7).');
    err.status = 0;
    throw err;
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* пустое тело */ }
  if (!res.ok) {
    // Статика с IIS может вернуть index.html вместо JSON (SPA fallback) — приводим к понятной ошибке
    if (res.status === 404 || res.status === 405) {
      const err: any = new Error(`API-эндпоинт не найден (${res.status}): ${url}. Убедитесь, что запросы /api/* переписываются правилом «API to PHP» в web.config на /server-php/index.php (DEPLOY-IIS.md, раздел 7).`);
      err.status = res.status;
      throw err;
    }
    const err: any = new Error(data?.error || `Ошибка сервера (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data as T;
}

const post = <T = unknown>(p: string, body: any, token?: string | null) =>
  // Поле "path" — резервный маркер маршрута для PHP-бэкенда (server-php/index.php):
  // при некоторых настройках IIS URL Rewrite серверные переменные теряют исходный
  // /api/... путь; сервер использует path только если его не удалось восстановить
  // из URL, и удаляет это поле из payload перед обработкой.
  request<T>(p, { method: 'POST', body: JSON.stringify({ ...(body ?? {}), path: p }) }, token);
const get = <T = unknown>(p: string, token?: string | null) => request<T>(p, { method: 'GET' }, token);
const put = <T = unknown>(p: string, body: any) =>
  request<T>(p, { method: 'PUT', body: JSON.stringify({ ...(body ?? {}), path: p }) });
const del = <T = unknown>(p: string) => request<T>(p, { method: 'DELETE' });

// Индивидуальные настройки заработка водителя (настраивает администратор).
// null/undefined поле = «использовать глобальную настройку расчётов».
export interface DriverRatesDto {
  wheelySharePct?: number | null;
  yandexSharePct?: number | null;
  ownRentSharePct?: number | null;
  hourlyRentRateRub?: number | null; // ₽/час почасовой аренды
}

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  role: 'driver' | 'manager' | 'admin';
  must_change_password: boolean;
  created_at: string;
  last_login_at?: string | null;
  rates?: DriverRatesDto | null;
}

export const api = {
  login: (email: string, password: string) =>
    post<{ token: string; user: PublicUser }>('/api/auth/login', { email, password }),

  me: () => get<{ user: PublicUser }>('/api/me'),

  changePassword: (current_password: string, new_password: string) =>
    post<{ user: PublicUser }>('/api/auth/change-password', { current_password, new_password }),

  forgotPassword: (email: string) =>
    post<{ ok: boolean; message: string }>('/api/auth/forgot-password', { email }),

  tokenInfo: (token: string) =>
    // POST вместо GET: GET с телом отклоняется некоторыми конфигурациями IIS (400/405),
    // а fetch в ряде браузеров не отправляет тело у GET-запросов.
    post<{ kind: 'registration' | 'reset' }>('/api/auth/token-info', { token }),

  resetPassword: (token: string, new_password: string) =>
    post<{ ok: boolean }>('/api/auth/reset-password', { token, new_password }),

  listUsers: () => get<{ users: PublicUser[] }>('/api/users'),

  createUser: (username: string, email: string, role: string, password?: string) =>
    post<{ user: PublicUser; temp_password: string }>('/api/users', { username, email, role, password }),

  updateUser: (id: string, data: { username?: string; email?: string; role?: string; rates?: DriverRatesDto | null }) =>
    put<{ user: PublicUser }>(`/api/users/${id}`, data),

  // Индивидуальные проценты водителей (карта user_id -> rates), только для администратора.
  listDriverRates: () => get<{ rates: Record<string, DriverRatesDto | null> }>('/api/driver-rates'),

  adminResetPassword: (id: string) =>
    post<{ ok: boolean; message: string }>(`/api/users/${id}/reset-password`, {}),

  setMustChange: (id: string, value: boolean) =>
    post<{ user: PublicUser }>(`/api/users/${id}/must-change-password`, { value }),

  deleteUser: (id: string) => del<{ ok: boolean }>(`/api/users/${id}`),

  outbox: () => get<{ mails: Array<{ to: string; subject: string; text: string }> }>('/api/dev/outbox'),

  // ─── Отчёты (REST API /api/reports, см. server-php/routes/reports.php) ───
  // listReports возвращает все отчёты (для driver — только свои) вместе с логами
  // редактирования и вложениями (поле attachments у каждого отчёта).
  listReports: <T = any>() =>
    get<{ reports: T[]; editLogs: any[] }>('/api/reports'),

  createReport: <T = any>(data: Record<string, unknown>) =>
    post<{ report: T }>('/api/reports', data),

  updateReport: <T = any>(id: string | number, data: Record<string, unknown>) =>
    put<{ report: T; logs: any[] }>(`/api/reports/${id}`, data),

  deleteReport: (id: string | number) =>
    del<{ ok: boolean }>(`/api/reports/${id}`),

  // ─── Вложения к отчётам (хранятся на сервере: метаданные в MySQL report_attachments,
  //     файлы на диске в data/attachments/<report_id>/; base64 в localStorage не сохраняется) ───
  listAttachments: (reportId: string | number) =>
    get<{ attachments: ServerAttachmentDto[] }>(`/api/reports/${reportId}/attachments`),

  uploadAttachment: (reportId: string | number, att: { name: string; mime: string; dataBase64: string }) =>
    post<{ attachment: ServerAttachmentDto }>(`/api/reports/${reportId}/attachments`, {
      name: att.name, mime: att.mime, data: att.dataBase64,
    }),

  deleteAttachment: (reportId: string | number, attId: string) =>
    del<{ ok: boolean }>(`/api/reports/${reportId}/attachments/${attId}`),
};

// DTO вложения с сервера: метаданные без содержимого файла
// (содержимое отдаётся отдельно эндпоинтом download, см. utils/attachments.ts).
export interface ServerAttachmentDto {
  id: string;
  name: string;
  mime: string;
  size: number;
  added_at: string;
}

// ─── Нормализация отчётов из PHP API ───
// MySQL/PDO отдаёт DECIMAL-колонки строками ("324243.00"), id — числом или строкой,
// rates_applied — JSON-строкой ('{"total": 90870, ...}') либо true/1. Без нормализации
// в UI происходит конкатенация строк вместо сложения и не срабатывает
// проверка rates_applied === true. normalizeReport приводит все поля к типам клиента.

// Числовые поля отчёта (включая camelCase-алиасы колонок reports и служебные id/период).
const REPORT_NUMERIC_FIELDS = [
  'id', 'user_id', 'year', 'week_number', 'month', 'day',
  'wheely_gross', 'wheely_agent_fee', 'wheely_airport_parking',
  'wheely_station_parking_cash', 'wheely_station_parking_noncash',
  'rent_station_parking_cash', 'rent_station_parking_noncash', 'rent_other_expenses_noncash',
  'sober_driver', 'wheely_tips', 'yandex_gross', 'yandex_tips', 'zsd',
  'own_rent_gross', 'zsd_own_rent', 'hourly_rent_hours', 'compensations',
  'bonuses', 'adjustmentBonuses', 'fines', 'zsdPayout', 'cardExpenses', 'fuelCardExpenses',
  'mileage', 'total_driver_payout', 'advance',
] as const;

// snake_case-колонки weekly_reports/reports -> camelCase-имена клиента.
const REPORT_SNAKE_TO_CAMEL: Record<string, string> = {
  adjustment_bonuses: 'adjustmentBonuses',
  zsd_payout: 'zsdPayout',
  card_expenses: 'cardExpenses',
  fuel_card_expenses: 'fuelCardExpenses',
  advance_reset_by_admin: 'advanceResetByAdmin',
};

function toNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, '.'));
  return Number.isFinite(n) ? n : 0;
}

// rates_applied: boolean true / 1 / непустой объект / непустая JSON-строка → ставки применены.
export function parseRatesApplied(v: unknown): boolean {
  if (v === null || v === undefined || v === '' || v === false || v === 0 || v === '0') return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  try {
    const p = JSON.parse(String(v));
    if (typeof p === 'boolean') return p;
    if (p === null) return false;
    if (Array.isArray(p)) return p.length > 0;
    if (typeof p === 'object') return Object.keys(p).length > 0;
    return Boolean(p);
  } catch {
    return Boolean(String(v).trim());
  }
}

// Приводит «сырой» отчёт из JSON API к клиентскому виду: числа через Number(),
// rates_applied — boolean, snake_case-колонки -> camelCase, id/user_id — строки.
export function normalizeReport(raw: any): any {
  if (!raw || typeof raw !== 'object') return raw;
  const out: any = { ...raw };
  // сначала переносим snake_case в camelCase (если camelCase ещё нет)
  for (const [snake, camel] of Object.entries(REPORT_SNAKE_TO_CAMEL)) {
    if (snake in out && !(camel in out)) out[camel] = out[snake];
    if (snake in out) delete out[snake];
  }
  // Корректировки «Бонусы»: фоллбэк camelCase -> snake_case колонка БД -> 0.
  if ('adjustmentBonuses' in out || 'adjustment_bonuses' in out) {
    out.adjustmentBonuses = toNumber(out.adjustmentBonuses ?? out.adjustment_bonuses ?? 0);
  }
  for (const f of REPORT_NUMERIC_FIELDS) {
    if (f in out) out[f] = toNumber(out[f]);
  }
  // advanceResetByAdmin: TINYINT(1)/0/1/false -> boolean (аванс обнулён администратором вручную)
  if ('advanceResetByAdmin' in out) {
    const v = out.advanceResetByAdmin;
    out.advanceResetByAdmin = !(v === null || v === undefined || v === false || v === 0 || v === '0' || v === '' || v === 'false');
  }
  if ('id' in out) out.id = String(out.id);
  if ('user_id' in out) out.user_id = String(out.user_id);
  // ставки применены → итог берём из total_driver_payout сервера без повторного пересчёта
  out.rates_applied = parseRatesApplied((raw as any).rates_applied);
  if (Array.isArray(out.attachments)) {
    out.attachments = out.attachments.map((a: any) => ({ ...a, id: String(a.id ?? ''), size: toNumber(a.size) }));
  }
  return out;
}
