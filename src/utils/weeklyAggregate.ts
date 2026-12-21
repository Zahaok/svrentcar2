// ─── Агрегация еженедельных отчётов из ежедневных ───
// Недельные отчёты переведены в режим «только чтение»: они больше не заполняются
// вручную, а формируются автоматически суммированием дневных отчётов водителя за
// дни недели пн–вс (см. getWeekRange). Итоговая выплата пересчитывается по
// актуальным процентам водителя — как если бы недельный отчёт был заполнен вручную.
import { WeeklyReport } from '../types';
import { getWeekNumber } from './calculations';
import { calculateDriverPayout } from './calculations';
import { effectiveZsdPayout, effectiveCardExpenses } from './calculations';

const num = (v: any): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Суммируемые числовые поля дневных отчётов
const SUM_FIELDS = [
  'wheely_gross', 'wheely_agent_fee', 'wheely_airport_parking', 'sober_driver',
  'wheely_tips', 'yandex_gross', 'yandex_tips', 'zsd', 'own_rent_gross',
  'hourly_rent_hours', 'compensations', 'bonuses', 'fines',
  'wheely_station_parking_cash', 'wheely_station_parking_noncash',
  'rent_station_parking_cash', 'rent_other_expenses_noncash',
] as const;

export interface WeekAggregate {
  report: WeeklyReport;      // синтетический недельный отчёт (read-only)
  dailyReports: WeeklyReport[]; // исходные дневные отчёты недели
}

// Дневной отчёт → номер ISO-недели (пн–вс), к которой относится его дата
export function weekOfDaily(r: WeeklyReport): { year: number; week: number } | null {
  if (!r.year || !r.month || !r.day) return null;
  const d = new Date(r.year, r.month - 1, r.day);
  if (d.getMonth() !== r.month - 1) return null; // некорректная дата
  return { year: r.year, week: getWeekNumber(d) };
}

// Признак: отчёт является агрегатом (сформирован из дневных, редактирование запрещено)
export const isAggregatedWeekly = (r: Pick<WeeklyReport, 'period'> & { source?: string }): boolean =>
  (r as any).source === 'daily-aggregate';

// Сумма числового поля по списку отчётов (поддерживает snake_case-колонки сервера).
// Используется, например, для справочной графы «Заправка по расходной карте».
export function sumNumField(reports: WeeklyReport[], ...fields: string[]): number {
  return reports.reduce((s, r) => {
    for (const f of fields) {
      const v = (r as any)[f];
      if (v !== undefined && v !== null && Number.isFinite(Number(v))) return s + Number(v);
    }
    return s;
  }, 0);
}

// Все недельные aggregate-отчёты по имеющимся дневным (по каждому водителю и неделе)
export function buildWeeklyAggregates(allReports: WeeklyReport[]): WeekAggregate[] {
  const daily = allReports.filter(r => r.period === 'daily');
  const byKey = new Map<string, { userId: string; year: number; week: number; days: WeeklyReport[] }>();

  for (const d of daily) {
    const wk = weekOfDaily(d);
    if (!wk) continue;
    const key = `${d.user_id}|${wk.year}|${wk.week}`;
    let bucket = byKey.get(key);
    if (!bucket) {
      bucket = { userId: d.user_id, year: wk.year, week: wk.week, days: [] };
      byKey.set(key, bucket);
    }
    bucket.days.push(d);
  }

  const result: WeekAggregate[] = [];
  for (const { userId, year, week, days } of byKey.values()) {
    days.sort((a, b) => (a.month! - b.month!) || (a.day! - b.day!));
    result.push({ report: aggregateWeek(userId, year, week, days), dailyReports: days });
  }
  result.sort((a, b) => b.report.year - a.report.year || b.report.week_number - a.report.week_number);
  return result;
}

// Суммирование дневных отчётов одного водителя за неделю → недельный отчёт (read-only)
export function aggregateWeek(
  userId: string,
  year: number,
  weekNumber: number,
  dailyReports: WeeklyReport[],
): WeeklyReport {
  const sums: Record<string, number> = {};
  for (const f of SUM_FIELDS) sums[f] = 0;

  let zsdOwnRentSum = 0;
  let adjustmentBonusesSum = 0;
  let grnz = '';
  const cars = new Set<string>();
  let firstDate: Date | null = null;
  let lastDate: Date | null = null;

  for (const d of dailyReports) {
    for (const f of SUM_FIELDS) sums[f] += num((d as any)[f]);
    zsdOwnRentSum += num(d.zsd_own_rent);
    adjustmentBonusesSum += num(d.adjustmentBonuses);
    if ((d.grnz ?? '').trim() !== '') grnz = d.grnz!.trim().toUpperCase();
    if ((d.car ?? '').trim() !== '') cars.add(d.car!.trim());
    const dd = new Date(d.year, (d.month ?? 1) - 1, d.day ?? 1);
    if (!firstDate || dd < firstDate) firstDate = dd;
    if (!lastDate || dd > lastDate) lastDate = dd;
  }

  // Пробег: если у дневных отчётов есть значения — сумма; иначе пусто (нет данных)
  const mileageDays = dailyReports.filter(d => num(d.mileage) > 0);
  const mileage = mileageDays.length > 0
    ? Math.round(mileageDays.reduce((s, d) => s + num(d.mileage), 0))
    : undefined;

  // ЗСД в корректировках: если хотя бы в одном дне было ручное значение — суммируем его,
  // иначе — автоподтяжка (ЗСД Яндекс + ЗСД аренда) по недельным суммам
  const hasManualZsd = dailyReports.some(d => num(d.zsdPayout) > 0);
  const zsdPayout = hasManualZsd
    ? dailyReports.reduce((s, d) => s + num(d.zsdPayout), 0)
    : effectiveZsdPayout(sums.zsd, zsdOwnRentSum);

  // Расходы по расходной карте: если хотя бы в одном дне было ручное значение — суммируем его,
  // иначе — автоподтяжка безналичных расходов (парковка вокзал + прочие). Справочная графа:
  // из итоговой суммы к выплате НЕ вычитается.
  const hasManualCard = dailyReports.some(d => num((d as any).cardExpenses) > 0);
  const cardExpenses = hasManualCard
    ? dailyReports.reduce((s, d) => s + num((d as any).cardExpenses), 0)
    : sums.wheely_station_parking_noncash
      + effectiveCardExpenses(0, sums.rent_other_expenses_noncash);

  // Заправка по расходной карте: справочная сумма дневных отчётов (из выплаты НЕ вычитается)
  const fuelCardExpensesSum = sumNumField(dailyReports, 'fuelCardExpenses');

  // Аванс недели: сумма авансов дневных отчётов (серверный авторасчёт по дням).
  // Флаг ручного обнуления администратором сохраняется, если обнулён хотя бы один день.
  const advanceSum = sumNumField(dailyReports, 'advance');
  const anyAdvanceReset = dailyReports.some(d => Boolean((d as any).advanceResetByAdmin));

  // Комментарий: объединение непустых комментариев дней с указанием даты
  const commentParts = dailyReports
    .filter(d => (d.comment ?? '').trim() !== '')
    .map(d => `${String(d.day).padStart(2, '0')}.${String(d.month).padStart(2, '0')}: ${d.comment!.trim()}`);

  const totalBySums = calculateDriverPayout({
    user_id: userId,
    wheelyGross: sums.wheely_gross,
    wheelyAgentFee: sums.wheely_agent_fee,
    wheelyAirportParking: sums.wheely_airport_parking,
    wheelyStationParkingCash: sums.wheely_station_parking_cash,
    wheelyStationParkingNoncash: sums.wheely_station_parking_noncash,
    soberDriver: sums.sober_driver,
    wheelyTips: sums.wheely_tips,
    yandexGross: sums.yandex_gross,
    yandexTips: sums.yandex_tips,
    zsd: sums.zsd,
    ownRentGross: sums.own_rent_gross,
    zsdOwnRent: zsdOwnRentSum,
    rentStationParkingCash: sums.rent_station_parking_cash,
    rentOtherExpensesNoncash: sums.rent_other_expenses_noncash,
    hourlyRentHours: sums.hourly_rent_hours,
    compensations: sums.compensations,
    bonuses: sums.bonuses,
    adjustmentBonuses: adjustmentBonusesSum,
    fines: sums.fines,
    zsdPayout,
    cardExpenses,
  });

  // Если в самих дневных отчётах уже посчитаны итоги — сверяемся с их суммой
  // (защита от расхождения процентов на момент заполнения). Приоритет — сумма итогов дней.
  const sumDayTotals = dailyReports.reduce((s, d) => s + num(d.total_driver_payout), 0);
  const total = sumDayTotals > 0 ? sumDayTotals : totalBySums;

  const nowIso = new Date().toISOString();
  const report: WeeklyReport = {
    id: `agg:${userId}:${year}:W${weekNumber}`,
    user_id: userId,
    year,
    week_number: weekNumber,
    period: 'weekly',
    grnz: grnz || undefined,
    car: cars.size > 0 ? Array.from(cars).join(', ') : undefined,
    mileage,
    wheely_gross: Math.round(sums.wheely_gross * 100) / 100,
    wheely_agent_fee: Math.round(sums.wheely_agent_fee * 100) / 100,
    wheely_airport_parking: Math.round(sums.wheely_airport_parking * 100) / 100,
    wheely_station_parking_cash: Math.round(sums.wheely_station_parking_cash * 100) / 100,
    wheely_station_parking_noncash: Math.round(sums.wheely_station_parking_noncash * 100) / 100,
    rent_station_parking_cash: Math.round(sums.rent_station_parking_cash * 100) / 100,
    rent_other_expenses_noncash: Math.round(sums.rent_other_expenses_noncash * 100) / 100,
    sober_driver: Math.round(sums.sober_driver * 100) / 100,
    wheely_tips: Math.round(sums.wheely_tips * 100) / 100,
    yandex_gross: Math.round(sums.yandex_gross * 100) / 100,
    yandex_tips: Math.round(sums.yandex_tips * 100) / 100,
    zsd: Math.round(sums.zsd * 100) / 100,
    own_rent_gross: Math.round(sums.own_rent_gross * 100) / 100,
    zsd_own_rent: Math.round(zsdOwnRentSum * 100) / 100,
    hourly_rent_hours: Math.round(sums.hourly_rent_hours * 100) / 100,
    compensations: Math.round(sums.compensations * 100) / 100,
    bonuses: Math.round(sums.bonuses * 100) / 100,
    adjustmentBonuses: Math.round(adjustmentBonusesSum * 100) / 100,
    fines: Math.round(sums.fines * 100) / 100,
    zsdPayout: Math.round(zsdPayout * 100) / 100,
    cardExpenses: Math.round(cardExpenses * 100) / 100,
    fuelCardExpenses: Math.round(fuelCardExpensesSum * 100) / 100,
    total_driver_payout: Math.round(total),
    advance: Math.round(advanceSum * 100) / 100,
    advanceResetByAdmin: anyAdvanceReset,
    rates_applied: true,
    comment: commentParts.join('\n') || undefined,
    created_at: firstDate ? firstDate.toISOString() : nowIso,
    updated_at: lastDate ? lastDate.toISOString() : nowIso,
  };
  // Маркер происхождения — для блокировки редактирования в UI
  (report as any).source = 'daily-aggregate';
  (report as any).daysCount = dailyReports.length;
  return report;
}
