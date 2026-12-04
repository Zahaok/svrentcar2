import { WeeklyReport } from '../types';
import { num, roundRubles } from './money';
import { wheelyShare } from './settings';
import { calculateDriverPayout, effectiveZsdPayout, effectiveCardExpenses, PayoutInput } from './calculations';

// Пересчёт сохранённого итога выплаты из актуальных данных отчёта (см. migrateReport).
export function recalcPayout(r: Partial<WeeklyReport>): number {
  return calculateDriverPayout(toPayoutInput(r));
}

// Единая точка правды для расчёта дохода по Wheely.
// Формула (актуальная бизнес-логика):
//   Общий заработок по Wheely
//   − агентское вознаграждение
//   − трезвый водитель (сумма также автоматически попадает в компенсации и прибавляется к итоговой выплате)
//   = чистый заработок Wheely (после вычета комиссии)
//   Водитель забирает свои 30% от чистого заработка; остаток (70%) — возврат руководителю.
//   БОНУСЫ НЕ участвуют в распределении 30/70: они прибавляются к уже вычтенным 30% водителя
//   (пример: заработок с учётом комиссии 30 000 ₽, бонус 700 ₽ → к выплате 30 700 ₽).
//   Чаевые Wheely НЕ участвуют в формуле выше — они прибавляются напрямую к итоговой сумме к выплате.
//
//   Парковка вокзал (наличные и безналичные) НЕ вычитается из общего заработка по Wheely.
//   Наличная часть автоматически подтягивается в «Компенсации (+)» (блок «Корректировки к выплатам»)
//   и прибавляется к итоговой сумме к выплате.
//   Безналичная часть автоматически подтягивается в «Расходы по расходной карте»
//   (блок «Корректировки к выплатам») — справочная графа, из выплаты НЕ вычитается.
//   Поле «Парковка аэропорт» устарело: в расчёте не участвует (сохраняется только в старых данных).
//
// Доли задаются настройками администратора (см. utils/settings.ts).
// Значение по умолчанию: водитель 30%, сервис удерживает 70%.
export const DEFAULT_WHEELY_SHARE = 0.30;

export interface WheelyBreakdown {
  gross: number;          // общий доход Wheely
  agentFee: number;       // агентское вознаграждение (-)
  airportParking: number; // [устарело] парковка аэропорт (-) — в расчёте НЕ участвует
  stationParkingCash: number;     // Парковка вокзал — наличные (−): из заработка НЕ вычитается,
                                  // автоподтягивается в «Компенсации (+)» (корректировки к выплатам)
  stationParkingNoncash: number;  // Парковка вокзал — безналичные (−): из заработка НЕ вычитается,
                                  // автоподтягивается в «Расходы по расходной карте» (справочно, из выплаты не вычитается)
  soberDriver: number;    // трезвый водитель (-)
  bonuses: number;        // бонусы (+ к уже вычтенным 30% водителя, НЕ участвуют в распределении 30/70)
  netGross: number;       // чистый заработок Wheely после всех вычетов (до распределения 30/70)
  driverShare: number;    // 30% от netGross (без бонусов)
  base: number;           // сумма к выплате по Wheely: driverShare + bonuses
  managerShare: number;   // 70% от netGross — удерживается сервисом Wheely и автоматически
                          // отправляется работодателю; водителем НЕ переводится (в «Подлежит переводу» не входит)
  net: number;            // то же, что base (итог по Wheely для водителя с учётом бонусов)
}

export function getWheelyBreakdown(
  report: Partial<Pick<WeeklyReport,
    'wheely_gross' | 'wheely_agent_fee' | 'wheely_airport_parking' | 'sober_driver' | 'bonuses'>> &
    Pick<WeeklyReport, 'wheely_station_parking_cash' | 'wheely_station_parking_noncash'> &
    { user_id?: string | number },
  userId?: string | number | null
): WheelyBreakdown {
  const gross = num(report.wheely_gross);
  const agentFee = num(report.wheely_agent_fee);
  // Устаревшая графа — сохраняется для старых данных, но из заработка не вычитается.
  const airportParking = num(report.wheely_airport_parking);
  // Парковка вокзал — НЕ вычитается из общего заработка по Wheely.
  const stationParkingCash = num(report.wheely_station_parking_cash);
  const stationParkingNoncash = num(report.wheely_station_parking_noncash);
  const soberDriver = num(report.sober_driver);
  const bonuses = num(report.bonuses);
  // Чистый заработок после вычетов — БЕЗ бонусов (бонусы не участвуют в распределении 30/70)
  // и БЕЗ парковки (ни вокзал, ни аэропорт — они не уменьшают заработок по Wheely).
  const netGross = roundRubles(gross - agentFee - soberDriver);
  // Доля водителя: индивидуальная (если назначена администратором), иначе глобальная настройка.
  const share = wheelyShare(userId ?? report.user_id);
  const driverShare = roundRubles(netGross * share);                 // доля водителя от чистого заработка
  const base = roundRubles(driverShare + bonuses);                   // к выплате: доля водителя + бонусы
  // Справка: остаток удерживает сервис Wheely и автоматически переводит работодателю.
  // Водитель ничего не должен — эта сумма НЕ включается в «Подлежит переводу».
  const managerShare = roundRubles(netGross * (1 - share));
  return { gross, agentFee, airportParking, stationParkingCash, stationParkingNoncash, soberDriver, bonuses, netGross, driverShare, base, managerShare, net: base };
}

// Совместимость со старыми данными (localStorage), где новых полей нет.
// ВАЖНО: total_driver_payout всегда пересчитывается по актуальной формуле,
// иначе отчёты, сохранённые старой версией приложения, показывают устаревшие итоги
// (например, без учёта бонусов Wheely).
export function migrateReport(r: any): WeeklyReport {
  const migrated: WeeklyReport = {
    ...r,
    grnz: typeof r.grnz === 'string' ? r.grnz : '',
    mileage: num(r.mileage),
    car: typeof r.car === 'string' ? r.car : '',
    wheely_agent_fee: num(r.wheely_agent_fee),
    wheely_airport_parking: num(r.wheely_airport_parking),
    // Парковка вокзал (Wheely). Старые данные: сумма устаревшей графы «Парковка аэропорт»
    // переносится в безналичную часть — она не вычитается из заработка Wheely,
    // но попадает в «Расходы по расходной карте» (корректировки к выплатам).
    wheely_station_parking_cash: num(r.wheely_station_parking_cash),
    wheely_station_parking_noncash: (num(r.wheely_station_parking_noncash) || num(r.wheely_airport_parking)),
    sober_driver: num(r.sober_driver),
    wheely_tips: num(r.wheely_tips),
    yandex_tips: num(r.yandex_tips),
    zsd: num(r.zsd),
    zsd_own_rent: num(r.zsd_own_rent),
    // Аренда: безналичные расходы (подтягиваются в «Расходы по расходной карте»)
    rent_station_parking_cash: num(r.rent_station_parking_cash ?? r.rent_station_parking_noncash),
    rent_other_expenses_noncash: num(r.rent_other_expenses_noncash),
    adjustmentBonuses: num(r.adjustmentBonuses),
    fines: num(r.fines),
    // ЗСД к выплате автоподтягивается из ЗСД по Яндекс И ЗСД по собственной аренде (если заданы);
    // вручную можно переопределить в форме.
    zsdPayout: effectiveZsdPayout(num(r.zsd), num(r.zsd_own_rent)),
    // Расходы по расходной карте: сохранённое значение или автоитог из безналичных расходов аренды.
    cardExpenses: typeof r.cardExpenses === 'number' && Number.isFinite(r.cardExpenses)
      ? r.cardExpenses
      : effectiveCardExpenses(0, num(r.rent_other_expenses_noncash)),
    comment: typeof r.comment === 'string' ? r.comment : '',
    // Вложения (рядом с расходами и компенсациями): массив data URL-объектов.
    attachments: Array.isArray(r.attachments) ? r.attachments : undefined,
  };
  migrated.total_driver_payout = calculateDriverPayout(toPayoutInput(migrated));
  return migrated;
}

// Нормализация любого «сырого» объекта отчёта (в т.ч. Partial/данных из формы или localStorage)
// к входу расчёта выплаты. Единая точка для миграции и демо-генератора.
export function toPayoutInput(r: Partial<WeeklyReport>): PayoutInput {
  return {
    user_id: r.user_id,
    wheelyGross: num(r.wheely_gross),
    wheelyAgentFee: num(r.wheely_agent_fee),
    wheelyAirportParking: num(r.wheely_airport_parking),
    wheelyStationParkingCash: num(r.wheely_station_parking_cash),
    wheelyStationParkingNoncash: num(r.wheely_station_parking_noncash),
    soberDriver: num(r.sober_driver),
    wheelyTips: num(r.wheely_tips),
    yandexGross: num(r.yandex_gross),
    yandexTips: num(r.yandex_tips),
    zsd: num(r.zsd),
    ownRentGross: num(r.own_rent_gross),
    zsdOwnRent: num(r.zsd_own_rent),
    rentStationParkingCash: num((r as any).rent_station_parking_cash ?? (r as any).rent_station_parking_noncash),
    rentOtherExpensesNoncash: num(r.rent_other_expenses_noncash),
    hourlyRentHours: num(r.hourly_rent_hours),
    compensations: num(r.compensations),
    bonuses: num(r.bonuses),
    adjustmentBonuses: num(r.adjustmentBonuses),
    fines: num(r.fines),
    zsdPayout: num(r.zsdPayout),
    // Расходы по расходной карте: если в отчёте задано явное значение (ручное переопределение
    // или сохранённый автоитог) — используем его; иначе считаем из полей аренды автоматически.
    cardExpenses: hasValue(r.cardExpenses) ? num(r.cardExpenses) : undefined,
  };
}

const hasValue = (v: unknown): boolean => v !== undefined && v !== null && Number.isFinite(Number(v));
