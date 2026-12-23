import React, { useEffect, useState } from 'react';
import { WeeklyReport } from '../../types';
import { calculateDriverPayout, getWeekNumber, formatCurrency, effectiveZsdPayout, effectiveCardExpenses } from '../../utils/calculations';
import { PeriodKind, makePeriod, formatPeriodLabel, daysInMonth } from '../../utils/period';
import { getWheelyBreakdown } from '../../utils/wheely';
import { getYandexBreakdown } from '../../utils/yandex';
import { getOwnRentBreakdown } from '../../utils/ownRent';
import { Send, StickyNote, Wallet, Car, Gauge } from 'lucide-react';
import FieldHint from '../../components/FieldHint';
import { effectiveDriverRates } from '../../utils/settings';
import { ReportAttachment } from '../../utils/attachments';
import { AttachmentsEditor } from './ReportAttachments';
import { NumOrEmpty, toInputValue, pct } from './reportHelpers';

export interface DailyReportFormProps {
  report?: WeeklyReport;
  userId: string;
  driverId?: string | number | null;
  periodKind: PeriodKind;
  onSave: (data: any) => void | Promise<void>;
  onCancel: () => void;
  saving?: boolean;
}

export function DailyReportForm({ report, userId, driverId, periodKind, onSave, onCancel, saving = false }: DailyReportFormProps) {
  const effRates = effectiveDriverRates(driverId ?? userId);
  const currentYear = new Date().getFullYear();
  const currentWeek = getWeekNumber(new Date());
  const currentMonth = new Date().getMonth() + 1;
  const currentDate = new Date().getDate();

  const numOrEmpty = (v: number | undefined): NumOrEmpty => (v && v !== 0 ? v : '');

  const [year, setYear] = useState<number>(report?.year || currentYear);
  const [weekNumber, setWeekNumber] = useState<number>(report?.week_number || currentWeek);
  const [month, setMonth] = useState<number>(report?.month || currentMonth);
  const [day, setDay] = useState<number>(report?.day || currentDate);
  const [wheelyGross, setWheelyGross] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_gross));
  const [wheelyAgentFee, setWheelyAgentFee] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_agent_fee));
  const wheelyAirportParking: NumOrEmpty = numOrEmpty(report?.wheely_airport_parking);
  const [stationParkingCash, setStationParkingCash] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_station_parking_cash));
  const [stationParkingNoncash, setStationParkingNoncash] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_station_parking_noncash));
  const [rentStationParkingCash, setRentStationParkingCash] = useState<NumOrEmpty>(numOrEmpty(report?.rent_station_parking_cash));
  const [rentOtherExpensesNoncash, setRentOtherExpensesNoncash] = useState<NumOrEmpty>(numOrEmpty(report?.rent_other_expenses_noncash));
  const [cardExpenses, setCardExpenses] = useState<NumOrEmpty>(report?.cardExpenses !== undefined && Number.isFinite(Number(report?.cardExpenses)) && Number(report?.cardExpenses) !== 0 ? Number(report?.cardExpenses) : '');
  const [fuelCardExpenses, setFuelCardExpenses] = useState<NumOrEmpty>(numOrEmpty((report as any)?.fuelCardExpenses ?? (report as any)?.fuel_card_expenses));
  const [soberDriver, setSoberDriver] = useState<NumOrEmpty>(numOrEmpty(report?.sober_driver));
  const [wheelyTips, setWheelyTips] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_tips));
  const [yandexGross, setYandexGross] = useState<NumOrEmpty>(numOrEmpty(report?.yandex_gross));
  const [yandexTips, setYandexTips] = useState<NumOrEmpty>(numOrEmpty(report?.yandex_tips));
  const [zsd, setZsd] = useState<NumOrEmpty>(numOrEmpty(report?.zsd));
  const [ownRentGross, setOwnRentGross] = useState<NumOrEmpty>(numOrEmpty(report?.own_rent_gross));
  const [hourlyRentHours, setHourlyRentHours] = useState<NumOrEmpty>(numOrEmpty(report?.hourly_rent_hours));
  const [bonuses, setBonuses] = useState<NumOrEmpty>(numOrEmpty(report?.bonuses));
  const [fines, setFines] = useState<NumOrEmpty>(numOrEmpty(report?.fines));
  const [zsdPayout, setZsdPayout] = useState<NumOrEmpty>(numOrEmpty(report?.zsdPayout));
  const [adjustmentBonuses, setAdjustmentBonuses] = useState<NumOrEmpty>(numOrEmpty(report?.adjustmentBonuses));
  const [zsdOwnRent, setZsdOwnRent] = useState<NumOrEmpty>(numOrEmpty(report?.zsd_own_rent));
  const [grnz, setGrnz] = useState<string>((report?.grnz ?? '').toUpperCase());
  const [mileage, setMileage] = useState<NumOrEmpty>(numOrEmpty(report?.mileage));
  const [comment, setComment] = useState<string>(report?.comment ?? '');
  const [attachments, setAttachments] = useState<ReportAttachment[]>(report?.attachments ?? []);

  const safe = (n: NumOrEmpty) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

  const [manualComp, setManualComp] = useState<NumOrEmpty>(() => {
    const c = numOrEmpty(report?.compensations);
    if (c === '') return '';
    const m = Math.max(0, c - safe(report?.sober_driver ?? 0));
    return m > 0 ? m : '';
  });

  // Если компонент переиспользован без размонтирования (например, при смене
  // редактируемого отчёта или водителя), синхронизируем период и поля с новым report,
  // чтобы у водителя снова была возможность менять дату отчёта.
  useEffect(() => {
    setYear(report?.year || currentYear);
    setWeekNumber(report?.week_number || currentWeek);
    setMonth(report?.month || currentMonth);
    setDay(report?.day || currentDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report?.id, driverId, periodKind]);

  // Страховка от «залипания» даты: если после смены месяца/дня состояние почему-то
  // не обновилось (например, значение дня выходит за границы нового месяца),
  // принудительно приводим его к допустимому диапазону выбранного месяца.
  useEffect(() => {
    const maxDay = daysInMonth(year, month);
    if (day > maxDay) setDay(maxDay);
    if (day < 1) setDay(1);
  }, [year, month, day]);

  const wheely = getWheelyBreakdown({
    user_id: driverId ?? userId,
    wheely_gross: safe(wheelyGross),
    wheely_agent_fee: safe(wheelyAgentFee),
    wheely_airport_parking: safe(wheelyAirportParking),
    wheely_station_parking_cash: safe(stationParkingCash),
    wheely_station_parking_noncash: safe(stationParkingNoncash),
    sober_driver: safe(soberDriver),
    bonuses: safe(bonuses),
  });

  const yandex = getYandexBreakdown({
    user_id: driverId ?? userId,
    yandex_gross: safe(yandexGross),
    yandex_tips: safe(yandexTips),
    zsd: safe(zsd),
  });

  const ownRent = getOwnRentBreakdown({ user_id: driverId ?? userId, own_rent_gross: safe(ownRentGross) });
  const totalManagerRepayment = yandex.managerRepayment + ownRent.managerRepayment;

  const autoZsdTotal = effectiveZsdPayout(safe(zsd), safe(zsdOwnRent));
  const effZsdPayout = zsdPayout === '' ? autoZsdTotal : safe(zsdPayout);

  const autoCardExpenses = safe(stationParkingNoncash)
    + effectiveCardExpenses(0, safe(rentOtherExpensesNoncash));
  const effCardExpenses = cardExpenses === '' ? autoCardExpenses : safe(cardExpenses);

  const autoSober = safe(soberDriver);
  const autoStationCash = safe(stationParkingCash) + safe(rentStationParkingCash);
  const effectiveCompensations = safe(manualComp) + autoSober + autoStationCash;

  const totalPayout = calculateDriverPayout({
    user_id: driverId ?? userId,
    wheelyGross: safe(wheelyGross),
    wheelyAgentFee: safe(wheelyAgentFee),
    wheelyAirportParking: safe(wheelyAirportParking),
    wheelyStationParkingCash: safe(stationParkingCash),
    wheelyStationParkingNoncash: safe(stationParkingNoncash),
    soberDriver: safe(soberDriver),
    wheelyTips: safe(wheelyTips),
    yandexGross: safe(yandexGross),
    yandexTips: safe(yandexTips),
    zsd: safe(zsd),
    ownRentGross: safe(ownRentGross),
    zsdOwnRent: safe(zsdOwnRent),
    rentStationParkingCash: safe(rentStationParkingCash),
    rentOtherExpensesNoncash: safe(rentOtherExpensesNoncash),
    hourlyRentHours: safe(hourlyRentHours),
    compensations: safe(manualComp),
    bonuses: safe(bonuses),
    adjustmentBonuses: safe(adjustmentBonuses),
    fines: safe(fines),
    zsdPayout: effZsdPayout,
    cardExpenses: effCardExpenses,
  });

  const payoutBeforeAdjustments = totalPayout - effectiveCompensations - safe(adjustmentBonuses) + safe(fines) + effZsdPayout;
  const periodLabel = formatPeriodLabel(makePeriod(periodKind, year, periodKind === 'daily' ? month : weekNumber, day));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      user_id: userId,
      period: periodKind,
      year,
      week_number: periodKind === 'weekly' ? weekNumber : 0,
      month: periodKind === 'daily' ? month : undefined,
      day: periodKind === 'daily' ? day : undefined,
      wheely_gross: safe(wheelyGross),
      wheely_agent_fee: safe(wheelyAgentFee),
      wheely_airport_parking: safe(wheelyAirportParking),
      wheely_station_parking_cash: safe(stationParkingCash),
      wheely_station_parking_noncash: safe(stationParkingNoncash),
      rent_station_parking_cash: safe(rentStationParkingCash),
      rent_other_expenses_noncash: safe(rentOtherExpensesNoncash),
      sober_driver: safe(soberDriver),
      wheely_tips: safe(wheelyTips),
      yandex_gross: safe(yandexGross),
      yandex_tips: safe(yandexTips),
      zsd: safe(zsd),
      own_rent_gross: safe(ownRentGross),
      zsd_own_rent: safe(zsdOwnRent),
      hourly_rent_hours: safe(hourlyRentHours),
      compensations: effectiveCompensations,
      bonuses: safe(bonuses),
      adjustmentBonuses: safe(adjustmentBonuses),
      grnz: grnz.trim(),
      mileage: safe(mileage),
      fines: safe(fines),
      zsdPayout: effZsdPayout,
      cardExpenses: effCardExpenses,
      fuelCardExpenses: safe(fuelCardExpenses),
      comment: comment.trim(),
      attachments,
      total_driver_payout: safe(totalPayout),
      rates_applied: true
    });
  };

  const handleNumberInput = (setter: (v: NumOrEmpty) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setter(e.target.value === '' ? '' : Number(e.target.value));
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="bg-gray-50 rounded-xl p-4 border border-gray-200">
        <h3 className="text-gray-900 font-medium mb-3">Отчётный период</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Год</label>
            <select value={year} onChange={e => setYear(Number(e.target.value))}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400">
              {Array.from(new Set([currentYear - 1, currentYear, currentYear + 1, year]
                .filter(y => y >= 2000 && y <= 2100))).sort((a, b) => a - b).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          {periodKind === 'weekly' ? (
            <div>
              <label className="text-gray-600 text-sm mb-1 block">Период (7 дней)</label>
              <select value={weekNumber} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setWeekNumber(Number(e.target.value))}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400">
                {Array.from({ length: 52 }, (_, i) => i + 1).map(w => {
                  const label = formatPeriodLabel(makePeriod('weekly', year, w));
                  return <option key={w} value={w}>{label}</option>;
                })}
              </select>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-gray-600 text-sm mb-1 block">Месяц</label>
                  <select value={month} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                    const m = Number(e.target.value);
                    setMonth(m);
                    setDay(d => Math.min(d, daysInMonth(year, m)));
                  }}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400">
                    {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                      <option key={m} value={m}>{new Date(year, m - 1, 1).toLocaleDateString('ru-RU', { month: 'long' })}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-gray-600 text-sm mb-1 block">День</label>
                  <select value={day} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setDay(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400">
                    {Array.from({ length: daysInMonth(year, month) }, (_, i) => i + 1).map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          )}
          <div className="sm:col-span-2 text-xs text-gray-500 -mt-1">
            Отчётный период: <b className="text-gray-700">{periodLabel}</b>
          </div>
          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 border-t border-gray-200">
            <div>
              <label className="text-gray-600 text-sm mb-1 flex items-center gap-1.5" htmlFor="grnz-input">
                <Car className="w-3.5 h-3.5 text-gray-400" /> ГРНЗ (номер ТС)
              </label>
              <input id="grnz-input" type="text" value={grnz}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setGrnz(e.target.value.toUpperCase())}
                placeholder="А123ВС 799" maxLength={12}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 uppercase tracking-wider placeholder:normal-case placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            <div>
              <label className="text-gray-600 text-sm mb-1 flex items-center gap-1.5" htmlFor="mileage-input">
                <Gauge className="w-3.5 h-3.5 text-gray-400" /> Пробег ТС (км)
              </label>
              <input id="mileage-input" type="number" value={toInputValue(mileage)} placeholder="0"
                onChange={handleNumberInput(setMileage)} min="0" step="1"
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium flex items-center gap-1.5">Доход по Wheely
          <FieldHint text="Парковка вокзал (наличные и безналичные) не вычитается из заработка: наличные учитываются в компенсациях, безналичные — в расходах по расходной карте." />
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Общий доход Wheely (₽)<FieldHint text="Доля водителя от чистого заработка по Wheely рассчитывается автоматически." /></label>
            <input type="number" value={toInputValue(wheelyGross)} placeholder="0" onChange={handleNumberInput(setWheelyGross)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Агентское вознаграждение (−)<FieldHint text="Комиссия сервиса — вычитается из общего заработка по Wheely." /></label>
            <input type="number" value={toInputValue(wheelyAgentFee)} placeholder="0" onChange={handleNumberInput(setWheelyAgentFee)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Парковка вокзал — наличные (−)<FieldHint text="Платная парковка у вокзала за наличные. Из заработка по Wheely не вычитается, сумма автоматически добавляется к компенсациям к выплате." /></label>
            <input type="number" value={toInputValue(stationParkingCash)} placeholder="0" onChange={handleNumberInput(setStationParkingCash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Парковка вокзал — безналичные (−)<FieldHint text="Платная парковка у вокзала по безналу. Из заработка по Wheely не вычитается, сумма автоматически попадает в расходы по расходной карте (справочно, из выплаты не вычитается)." /></label>
            <input type="number" value={toInputValue(stationParkingNoncash)} placeholder="0" onChange={handleNumberInput(setStationParkingNoncash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Трезвый водитель (−)<FieldHint text="Услуга трезвого водителя. Вычитается из заработка по Wheely, сумма автоматически возвращается водителю через компенсации к выплате." /></label>
            <input type="number" value={toInputValue(soberDriver)} placeholder="0" onChange={handleNumberInput(setSoberDriver)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Бонусы Wheely (+)<FieldHint text="Бонусы от сервиса Wheely — прибавляются к доле водителя, в распределении долей не участвуют." /></label>
            <input type="number" value={toInputValue(bonuses)} placeholder="0" onChange={handleNumberInput(setBonuses)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Чаевые Wheely (+)<FieldHint text="Чаевые от пассажиров — прибавляются к итоговой сумме к выплате, в расчёте доли не участвуют." /></label>
            <input type="number" value={toInputValue(wheelyTips)} placeholder="0" onChange={handleNumberInput(setWheelyTips)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
          </div>
        </div>

        <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2 text-sm">
          <div className="flex justify-between items-center">
            <span className="text-gray-600">Общий заработок по Wheely</span>
            <span className="text-gray-900 font-medium">{formatCurrency(wheely.gross)}</span>
          </div>
          {wheely.agentFee > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-red-300">
              <span className="text-gray-600">− Агентское вознаграждение</span>
              <span className="text-red-600 font-medium">−{formatCurrency(wheely.agentFee)}</span>
            </div>
          )}
          {wheely.stationParkingCash > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-emerald-300">
              <span className="text-gray-600">Парковка вокзал — наличные (из заработка не вычитается → «Компенсации +»)</span>
              <span className="text-emerald-600 font-medium">+{formatCurrency(wheely.stationParkingCash)}</span>
            </div>
          )}
          {wheely.stationParkingNoncash > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-gray-300">
              <span className="text-gray-600">Парковка вокзал — безналичные (справочно → «Расходы по расходной карте», из выплаты не вычитается)</span>
              <span className="text-gray-500 font-medium">{formatCurrency(wheely.stationParkingNoncash)}</span>
            </div>
          )}
          {wheely.soberDriver > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-red-300">
              <span className="text-gray-600">− Трезвый водитель</span>
              <span className="text-red-600 font-medium">−{formatCurrency(wheely.soberDriver)}</span>
            </div>
          )}
          {wheely.bonuses > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-emerald-300">
              <span className="text-gray-600">+ Бонусы (к доле водителя, после вычета доли)</span>
              <span className="text-emerald-600 font-medium">+{formatCurrency(wheely.bonuses)}</span>
            </div>
          )}
          <div className="flex justify-between items-center pt-2 border-t border-gray-200">
            <span className="text-gray-600">Чистый заработок Wheely (после вычетов)</span>
            <span className={`font-semibold ${wheely.netGross >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(wheely.netGross)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-gray-600">Водителю ({pct(effRates.wheelySharePct / 100)} от чистого заработка)</span>
            <span className={`font-medium ${wheely.driverShare >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(wheely.driverShare)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-amber-600 font-medium">К выплате по Wheely ({pct(effRates.wheelySharePct / 100)} + бонусы)</span>
            <span className={`font-bold ${wheely.net >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(wheely.base)}</span>
          </div>
          {wheely.managerShare > 0 && (
            <div className="flex justify-between items-center text-xs text-gray-400">
              <span>{pct(1 - effRates.wheelySharePct / 100)} удерживает сервис и отправляет работодателю автоматически — водителем не переводится</span>
              <span>{formatCurrency(wheely.managerShare)}</span>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium flex items-center gap-1.5">Доход по Яндекс <FieldHint text="Сумма, подлежащая переводу руководителю — водитель направляет её из своей части заработка по Яндекс." /></h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Общий доход Яндекс (₽)<FieldHint text="Доля водителя от общего дохода по Яндекс рассчитывается автоматически." /></label>
            <input type="number" value={toInputValue(yandexGross)} placeholder="0" onChange={handleNumberInput(setYandexGross)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Чаевые Яндекс (−)<FieldHint text="Эту сумму водитель переводит руководителю — она вычитается из заработка по Яндекс." /></label>
            <input type="number" value={toInputValue(yandexTips)} placeholder="0" onChange={handleNumberInput(setYandexTips)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">ЗСД (−)<FieldHint text="Дорожные сборы — вычитаются из заработка по Яндекс и автоматически учитываются в корректировках к выплатам." /></label>
            <input type="number" value={toInputValue(zsd)} placeholder="0" onChange={handleNumberInput(setZsd)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
        </div>

        <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2 text-sm">
          <div className="flex justify-between items-center">
            <span className="text-gray-600">База ({pct(effRates.yandexSharePct / 100)} от общего дохода)</span>
            <span className="text-gray-900 font-medium">{formatCurrency(yandex.base)}</span>
          </div>
          {yandex.tips > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-red-300">
              <span className="text-gray-600">− Чаевые</span>
              <span className="text-red-600 font-medium">−{formatCurrency(yandex.tips)}</span>
            </div>
          )}
          {yandex.zsd > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-red-300">
              <span className="text-gray-600">− ЗСД</span>
              <span className="text-red-600 font-medium">−{formatCurrency(yandex.zsd)}</span>
            </div>
          )}
          <div className="flex justify-between items-center pt-2 border-t border-gray-200">
            <span className="text-blue-600 font-medium">Итого Яндекс (чистый)</span>
            <span className={`font-bold ${yandex.net >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(yandex.net)}</span>
          </div>
          <div className="flex justify-between items-center pt-2 mt-1 border-t border-gray-200">
            <span className="text-orange-600 font-medium">Подлежит переводу по Яндекс</span>
            <span className="font-bold text-orange-600">{formatCurrency(yandex.managerRepayment)}</span>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium flex items-center gap-1.5">Собственная аренда <FieldHint text="Сумма, подлежащая переводу руководителю — водитель направляет её из дохода по собственной аренде." /></h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Сумма за аренду (₽)<FieldHint text="Доход по собственной аренде — доля водителя рассчитывается автоматически." /></label>
            <input type="number" value={toInputValue(ownRentGross)} placeholder="0" onChange={handleNumberInput(setOwnRentGross)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">ЗСД по аренде (−)<FieldHint text="Дорожные сборы по аренде — вычитаются из суммы к выплате и автоматически учитываются в корректировках." /></label>
            <input type="number" value={toInputValue(zsdOwnRent)} placeholder="0" onChange={handleNumberInput(setZsdOwnRent)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
        </div>

        <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2 text-sm">
          <div className="flex justify-between items-center">
            <span className="text-gray-600">Собственная аренда: база водителю ({pct(effRates.ownRentSharePct / 100)})</span>
            <span className="text-gray-900 font-medium">{formatCurrency(ownRent.base)}</span>
          </div>
          <div className="flex justify-between items-center pt-2 border-t border-gray-200">
            <span className="text-orange-600 font-medium">Подлежит переводу по аренде</span>
            <span className="font-bold text-orange-600">{formatCurrency(ownRent.managerRepayment)}</span>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium">Почасовая аренда</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Почасовая аренда (часы)<FieldHint text="Стоимость почасовой аренды рассчитывается автоматически по действующему тарифу за час." /></label>
            <input type="number" value={toInputValue(hourlyRentHours)} placeholder="0" onChange={handleNumberInput(setHourlyRentHours)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Парковка вокзал — наличные (−)<FieldHint text="Парковка у вокзала за наличные. Из выплаты не вычитается, сумма автоматически добавляется к компенсациям к выплате." /></label>
            <input type="number" value={toInputValue(rentStationParkingCash)} placeholder="0" onChange={handleNumberInput(setRentStationParkingCash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Прочие расходы — безналичные (−)<FieldHint text="Расходы по аренде, оплаченные безналкой. Из выплаты не вычитаются, сумма автоматически попадает в расходы по расходной карте (справочно)." /></label>
            <input type="number" value={toInputValue(rentOtherExpensesNoncash)} placeholder="0" onChange={handleNumberInput(setRentOtherExpensesNoncash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium flex items-center gap-1.5">Корректировки к выплатам
          <FieldHint text="Сюда автоматически подтягиваются дорожные сборы, компенсации за трезвого водителя и парковка вокзал наличными, а также справочные расходы по расходной карте. Их можно скоррктировать вручную." />
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Компенсации (+)<FieldHint text="Возвраты водителю сверх заработка — прибавляются к сумме к выплате. Часть сумм подтягивается автоматически." /></label>
            <input type="number" value={toInputValue(manualComp)} placeholder={autoSober > 0 ? String(autoSober) : '0'} onChange={handleNumberInput(setManualComp)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Бонусы (+)<FieldHint text="Премии водителю — прибавляются к итоговой сумме к выплате." /></label>
            <input type="number" value={toInputValue(adjustmentBonuses)} placeholder="0" onChange={handleNumberInput(setAdjustmentBonuses)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Штрафы (−)<FieldHint text="Удержания из суммы к выплате." /></label>
            <input type="number" value={toInputValue(fines)} placeholder="0" onChange={handleNumberInput(setFines)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">ЗСД (−)<FieldHint text="Дорожные сборы — вычитаются из суммы к выплате. Сбор с поездок учитывается автоматически." /></label>
            <input type="number" value={toInputValue(zsdPayout)} placeholder={autoZsdTotal > 0 ? String(autoZsdTotal) : '0'} onChange={handleNumberInput(setZsdPayout)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Расходы по расходной карте (−)<FieldHint text="Справочная графа: из итоговой суммы к выплате не вычитается. Сумма складывается автоматически из безналичных расходов: парковка вокзал по Wheely и прочие безналичные расходы почасовой аренды." /></label>
            <input type="number" value={toInputValue(cardExpenses)} placeholder={autoCardExpenses > 0 ? String(autoCardExpenses) : '0'} onChange={handleNumberInput(setCardExpenses)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 flex items-center gap-1">Заправка по расходной карте<FieldHint text="Справочная графа: сумма заправки по расходной карте. Из общего заработка и итоговой суммы к выплате НЕ вычитается." /></label>
            <input type="number" value={toInputValue(fuelCardExpenses)} placeholder="0" onChange={handleNumberInput(setFuelCardExpenses)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
          </div>
          <AttachmentsEditor attachments={attachments} reportId={report?.id} onChange={setAttachments} />
        </div>

        <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2 text-sm">
          <div className="flex justify-between items-center">
            <span className="text-gray-600">Доход до корректировок</span>
            <span className="text-gray-900 font-medium">{formatCurrency(payoutBeforeAdjustments)}</span>
          </div>
          {effectiveCompensations > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-emerald-300">
              <span className="text-gray-600">+ Компенсации{safe(soberDriver) > 0 ? ' (в т.ч. трезвый водитель)' : ''}</span>
              <span className="text-emerald-600 font-medium">+{formatCurrency(effectiveCompensations)}</span>
            </div>
          )}
          {safe(wheelyTips) > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-emerald-300">
              <span className="text-gray-600">+ Чаевые Wheely</span>
              <span className="text-emerald-600 font-medium">+{formatCurrency(safe(wheelyTips))}</span>
            </div>
          )}
          {safe(adjustmentBonuses) > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-emerald-300">
              <span className="text-gray-600">+ Бонусы</span>
              <span className="text-emerald-600 font-medium">+{formatCurrency(safe(adjustmentBonuses))}</span>
            </div>
          )}
          {safe(fines) > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-red-300">
              <span className="text-gray-600">− Штрафы</span>
              <span className="text-red-600 font-medium">−{formatCurrency(safe(fines))}</span>
            </div>
          )}
          {effZsdPayout > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-red-300">
              <span className="text-gray-600">− ЗСД{zsdPayout === '' && autoZsdTotal > 0 ? ' (Яндекс + аренда, авто)' : ''}</span>
              <span className="text-red-600 font-medium">−{formatCurrency(effZsdPayout)}</span>
            </div>
          )}
          {effCardExpenses > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-gray-300">
              <span className="text-gray-600">Расходы по расходной карте (справочно, из выплаты не вычитаются){cardExpenses === '' ? ' — безналичные расходы, авто' : ''}</span>
              <span className="text-gray-500 font-medium">{formatCurrency(effCardExpenses)}</span>
            </div>
          )}
          {safe(fuelCardExpenses) > 0 && (
            <div className="flex justify-between items-center pl-3 border-l-2 border-gray-300">
              <span className="text-gray-600">Заправка по расходной карте (справочно, из выплаты не вычитается)</span>
              <span className="text-gray-500 font-medium">{formatCurrency(safe(fuelCardExpenses))}</span>
            </div>
          )}
          <div className="flex justify-between items-center pt-2 border-t border-gray-200">
            <span className="text-amber-600 font-medium">Итого к выплате</span>
            <span className={`font-bold ${totalPayout >= 0 ? 'text-gray-900' : 'text-red-600'}`}>{formatCurrency(totalPayout)}</span>
          </div>
        </div>
      </div>

      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
        <div className="flex justify-between items-center">
          <span className="text-amber-700 font-medium flex items-center gap-2"><Wallet className="w-4 h-4" />Итого к выплате водителю:</span>
          <span className="text-2xl font-bold text-gray-900">{formatCurrency(totalPayout)}</span>
        </div>
        <div className="flex justify-between items-center pt-2 border-t border-amber-200">
          <span className="text-orange-700 font-medium flex items-center gap-2"><Send className="w-4 h-4" />Подлежит переводу:</span>
          <span className="text-xl font-bold text-orange-700">{formatCurrency(totalManagerRepayment)}</span>
        </div>
        <div className="pt-2 border-t border-amber-200">
          <label className="text-gray-600 text-sm mb-1 flex items-center gap-1.5" htmlFor="payout-comment">
            <StickyNote className="w-3.5 h-3.5" /> Комментарий к сумме к выплате
          </label>
          <textarea id="payout-comment" value={comment} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setComment(e.target.value)}
            rows={2} maxLength={500}
            placeholder="Например: выплата перенесена на след. неделю из-за задержки от Whelly…"
            className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-y" />
        </div>
      </div>

      <div className="flex gap-3">
        <button type="submit" disabled={saving}
          className={`flex-1 py-3 font-semibold rounded-xl transition-all ${saving ? 'bg-amber-300 text-white/80 cursor-wait' : 'bg-amber-500 hover:bg-amber-600 text-white'}`}>
          {saving ? 'Сохранение…' : (report ? 'Сохранить изменения' : 'Создать отчёт')}
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="px-6 py-3 bg-gray-100 hover:bg-gray-200 text-gray-900 rounded-xl transition-all disabled:opacity-50">
          Отмена
        </button>
      </div>
    </form>
  );
}
