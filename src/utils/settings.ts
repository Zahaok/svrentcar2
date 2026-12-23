// Глобальные настройки расчётов, редактируемые администратором.
// Хранятся в localStorage; единая точка правды для всех модулей расчёта.
//
// Проценты заработка могут быть настроены ИНДИВИДУАЛЬНО для каждого водителя
// (см. DriverRates / getUserRates ниже): администратор задаёт их на странице
// «Пользователи». Если у водителя своих процентов нет (или они не загружены),
// расчёт использует глобальные значения из этого модуля.

export interface RateSettings {
  wheelySharePct: number;    // % заработка водителя с Wheely (по умолчанию 30)
  yandexSharePct: number;    // % заработка водителя с Яндекс (по умолчанию 35)
  ownRentSharePct: number;   // % заработка водителя с личной аренды (по умолчанию 30)
  hourlyRentRateRub: number; // стоимость часа почасовой аренды, ₽ (по умолчанию 500)
}

export const DEFAULT_SETTINGS: RateSettings = {
  wheelySharePct: 30,
  yandexSharePct: 35,
  ownRentSharePct: 30,
  hourlyRentRateRub: 500,
};

const STORAGE_KEY = 'svdrivers_settings_v1';

let cache: RateSettings | null = null;
const listeners = new Set<(s: RateSettings) => void>();

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeSettings(raw: Partial<RateSettings> | null | undefined): RateSettings {
  const r = raw ?? {};
  return {
    wheelySharePct: clamp(r.wheelySharePct, 1, 99, DEFAULT_SETTINGS.wheelySharePct),
    yandexSharePct: clamp(r.yandexSharePct, 1, 99, DEFAULT_SETTINGS.yandexSharePct),
    ownRentSharePct: clamp(r.ownRentSharePct, 1, 99, DEFAULT_SETTINGS.ownRentSharePct),
    hourlyRentRateRub: clamp(r.hourlyRentRateRub, 0, 1_000_000, DEFAULT_SETTINGS.hourlyRentRateRub),
  };
}

export function getSettings(): RateSettings {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cache = raw ? sanitizeSettings(JSON.parse(raw)) : { ...DEFAULT_SETTINGS };
  } catch {
    cache = { ...DEFAULT_SETTINGS };
  }
  return cache!;
}

export function saveSettings(next: Partial<RateSettings>): RateSettings {
  const merged = sanitizeSettings({ ...getSettings(), ...next });
  cache = merged;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    /* ignore quota errors */
  }
  listeners.forEach((fn) => fn(merged));
  return merged;
}

export function resetSettings(): RateSettings {
  return saveSettings({ ...DEFAULT_SETTINGS });
}

// Уведомить подписчиков о пересчёте (например, после загрузки индивидуальных процентов водителей с бэкенда).
export function bumpSettings(): void {
  const cur = getSettings();
  listeners.forEach((fn) => fn(cur));
}

export function subscribeSettings(fn: (s: RateSettings) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Удобные геттеры долей (в долях единицы) для модулей расчёта.
// Необязательный userId — эффективная доля конкретного водителя (индивидуальная или глобальная).
export const wheelyShare = (userId?: string | number | null) => effectiveDriverRates(userId).wheelySharePct / 100;
// Доля водителя по Яндекс (база заработка): индивидуальная или глобальная настройка.
// На «подлежит переводу руководителю» не влияет — по Яндекс переводится весь общий доход (см. utils/yandex.ts).
export const yandexShare = (userId?: string | number | null) => effectiveDriverRates(userId).yandexSharePct / 100;
export const ownRentShare = (userId?: string | number | null) => effectiveDriverRates(userId).ownRentSharePct / 100;
// Стоимость часа почасовой аренды. Необязательный userId — индивидуальная ставка
// водителя (настройка на странице «Пользователи»), иначе глобальная.
export const hourlyRentRate = (userId?: string | number | null) => effectiveDriverRates(userId).hourlyRentRateRub;

// ─── Индивидуальные проценты заработка водителей ────────────────────────────
// Администратор может настроить процент водителя отдельно по каждому источнику
// дохода: три процента (Wheely / Яндекс / личная аренда) и индивидуальная стоимость
// часа почасовой аренды. Пустое (undefined) поле означает
// «использовать глобальную настройку» (те значения, что заданы на странице настроек).
export interface DriverRates {
  wheelySharePct?: number;
  yandexSharePct?: number;
  ownRentSharePct?: number;
  hourlyRentRateRub?: number; // ₽/час почасовой аренды (индивидуально для водителя)
}

const RATES_KEY = 'svdrivers_driver_rates_v1';

const clampPct = (v: unknown): number | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(99, Math.max(1, n));
};

// Индивидуальная ставка почасовой аренды: 0..1 000 000 ₽/час (как в глобальной настройке).
const clampRub = (v: unknown): number | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(1_000_000, Math.max(0, n));
};

export function sanitizeDriverRates(raw: Partial<DriverRates> | null | undefined): DriverRates {
  const r = raw ?? {};
  return {
    wheelySharePct: clampPct(r.wheelySharePct),
    yandexSharePct: clampPct(r.yandexSharePct),
    ownRentSharePct: clampPct(r.ownRentSharePct),
    hourlyRentRateRub: clampRub(r.hourlyRentRateRub),
  };
}

let ratesCache: Record<string, DriverRates> | null = null;
const rateListeners = new Set<(r: Record<string, DriverRates>) => void>();

export function getAllDriverRates(): Record<string, DriverRates> {
  if (ratesCache) return ratesCache;
  try {
    const raw = localStorage.getItem(RATES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    ratesCache = parsed && typeof parsed === 'object' ? parsed as Record<string, DriverRates> : {};
  } catch {
    ratesCache = {};
  }
  return ratesCache!;
}

export function getDriverRates(userId: string | number | null | undefined): DriverRates | undefined {
  if (userId === null || userId === undefined || userId === '') return undefined;
  return getAllDriverRates()[String(userId)];
}

export function setDriverRates(userId: string | number, rates: Partial<DriverRates> | null): DriverRates {
  const key = String(userId);
  const all = { ...getAllDriverRates() };
  if (rates === null) {
    delete all[key]; // индивидуальные проценты сняты — водитель считается по глобальным
  } else {
    const clean = sanitizeDriverRates({ ...all[key], ...rates });
    if (clean.wheelySharePct === undefined && clean.yandexSharePct === undefined
        && clean.ownRentSharePct === undefined && clean.hourlyRentRateRub === undefined) {
      delete all[key];
    } else {
      all[key] = clean;
    }
  }
  ratesCache = all;
  try {
    localStorage.setItem(RATES_KEY, JSON.stringify(all));
  } catch { /* ignore quota errors */ }
  rateListeners.forEach((fn) => fn(all));
  return all[key] ?? {};
}

// Эффективные настройки заработка водителя: индивидуальные, иначе глобальные.
export function effectiveDriverRates(userId: string | number | null | undefined): Required<DriverRates> {
  const g = getSettings();
  const d = getDriverRates(userId) ?? {};
  return {
    wheelySharePct: d.wheelySharePct ?? g.wheelySharePct,
    yandexSharePct: d.yandexSharePct ?? g.yandexSharePct,
    ownRentSharePct: d.ownRentSharePct ?? g.ownRentSharePct,
    hourlyRentRateRub: d.hourlyRentRateRub ?? g.hourlyRentRateRub,
  };
}

export function subscribeDriverRates(fn: (r: Record<string, DriverRates>) => void): () => void {
  rateListeners.add(fn);
  return () => rateListeners.delete(fn);
}
