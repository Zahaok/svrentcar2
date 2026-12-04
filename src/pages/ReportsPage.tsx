import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { WeeklyReport } from '../types';
import { calculateDriverPayout, getWeekNumber, formatDate, formatCurrency, formatDateTime, exportToExcel, effectiveZsdPayout, effectiveCardExpenses } from '../utils/calculations';
import { num } from '../utils/money';
import { PeriodKind, periodOf, makePeriod, periodFromReport, formatPeriodLabel, formatPeriodShort, daysInMonth, comparePeriodsDesc, samePeriod } from '../utils/period';
import { getWheelyBreakdown } from '../utils/wheely';
import { getYandexBreakdown } from '../utils/yandex';
import { getOwnRentBreakdown } from '../utils/ownRent';
import { Plus, ChevronDown, ChevronUp, History, PencilLine, Trash2, AlertCircle, Info, Send, StickyNote, Wallet, ArrowLeftRight, Receipt, FileSpreadsheet, Car, Gauge, Eye, X, Gift, Lock, Calculator, Paperclip, Image as ImageIcon, FileText, Download } from 'lucide-react';
import { hourlyRentRate, effectiveDriverRates } from '../utils/settings';
import { buildWeeklyAggregates, aggregateWeek, weekOfDaily } from '../utils/weeklyAggregate';
import type { ReportAttachment as AggAttachment } from '../utils/attachments';
import { ReportAttachment, prepareAttachment, downloadAttachment, openAttachment, attachmentBlobUrl, formatFileSize, isImageMime, ACCEPT_ATTR, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_REPORT } from '../utils/attachments';
// Актуальные проценты (глобальные настройки администратора либо индивидуальные
// проценты водителя) для подписей в UI
const pct = (v: number) => `${Math.round(v * 100)}%`;

// Пустое значение в числовых полях формы (чтобы не показывать «0» в пустых полях)
type NumOrEmpty = number | '';
const toInputValue = (v: NumOrEmpty): string => (v === '' ? '' : String(v));

// «Расходы по расходной карте» для сохранённого отчёта: явное значение либо автоитог
// из безналичных расходов блока «Аренда» (Парковка вокзал + Прочие расходы).
const cardExpensesOf = (r: WeeklyReport): number =>
  effectiveCardExpenses(num(r.rent_station_parking_cash), num(r.rent_other_expenses_noncash), r.cardExpenses);

// ─── Вложения к отчёту (рядом с графами расходов и компенсаций) ───
// Формат/размер проверяются в utils/attachments.ts; изображения больше лимита
// автоматически сжимаются в JPEG при добавлении.

// Превью изображения подгружается с сервера (blob URL) — в памяти клиента
// base64-содержимое не хранится (см. utils/attachments.ts).
function AttachmentPreview({ reportId, att }: { reportId?: string | number; att: ReportAttachment }) {
  const [url, setUrl] = useState<string>('');
  useEffect(() => {
    let alive = true;
    if (reportId === undefined || reportId === null || reportId === '') { setUrl(''); return; }
    attachmentBlobUrl(reportId, att).then(u => { if (alive) setUrl(u); }).catch(() => { /* превью недоступно */ });
    return () => { alive = false; };
  }, [reportId, att.id]);
  if (!url) {
    return <span className="w-9 h-9 flex items-center justify-center bg-gray-100 rounded border border-gray-200 shrink-0 animate-pulse" />;
  }
  return (
    <img src={url} alt={att.name} title={att.name}
      className="w-9 h-9 object-cover rounded border border-gray-200 shrink-0 cursor-zoom-in"
      onClick={() => reportId !== undefined && openAttachment(reportId, att)} />
  );
}

function AttachmentChip({ att, reportId, onRemove }: { att: ReportAttachment; reportId?: string | number; onRemove?: () => void }) {
  const isImage = isImageMime(att.mime);
  return (
    <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs max-w-full">
      {isImage ? (
        <AttachmentPreview att={att} reportId={reportId} />
      ) : (
        <span className="w-9 h-9 flex items-center justify-center bg-gray-100 rounded border border-gray-200 shrink-0">
          <FileText className="w-4 h-4 text-gray-500" />
        </span>
      )}
      <span className="min-w-0">
        <button type="button" onClick={() => reportId !== undefined && downloadAttachment(reportId, att)} title="Скачать файл"
          className="block truncate text-left text-gray-800 hover:text-amber-600 font-medium max-w-[160px]">
          {att.name}
        </button>
        <span className="text-gray-400">{formatFileSize(att.size)}</span>
      </span>
      {onRemove && (
        <button type="button" onClick={onRemove} title="Удалить вложение"
          className="p-1 text-gray-400 hover:text-red-600 rounded shrink-0">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

interface AttachmentsEditorProps {
  attachments: ReportAttachment[];
  reportId?: string | number; // id сохранённого отчёта (для превью/скачивания с сервера)
  onChange: (next: ReportAttachment[]) => void;
}

function AttachmentsEditor({ attachments, reportId, onChange }: AttachmentsEditorProps) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErr('');
    setBusy(true);
    try {
      const next = [...attachments];
      for (const file of Array.from(files)) {
        if (next.length >= MAX_ATTACHMENTS_PER_REPORT) {
          setErr(`Максимум ${MAX_ATTACHMENTS_PER_REPORT} вложений на отчёт`);
          break;
        }
        if (next.some(a => a.name === file.name && a.size === file.size)) continue; // дубликаты пропускаем
        try {
          next.push(await prepareAttachment(file));
        } catch (e: any) {
          setErr(e?.message || 'Не удалось добавить файл');
        }
      }
      onChange(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sm:col-span-2">
      <label className="text-gray-600 text-sm mb-1 flex items-center gap-1.5">
        <Paperclip className="w-3.5 h-3.5 text-gray-400" /> Вложения (чеки, документы, фото)
      </label>
      <div className="border border-dashed border-gray-300 rounded-xl p-3 bg-gray-50 space-y-2">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {attachments.map(a => (
              <AttachmentChip key={a.id} att={a} reportId={reportId} onRemove={() => onChange(attachments.filter(x => x.id !== a.id))} />
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium border transition-all cursor-pointer ${busy ? 'opacity-60 pointer-events-none' : 'bg-white border-gray-300 text-gray-700 hover:border-amber-400 hover:text-amber-600'}`}>
            <ImageIcon className="w-4 h-4" />
            {busy ? 'Обработка…' : 'Прикрепить файлы'}
            <input type="file" multiple accept={ACCEPT_ATTR} className="hidden" disabled={busy}
              onChange={e => { handleFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <span className="text-xs text-gray-400">
            Изображения, документы, таблицы, архивы · до {formatFileSize(MAX_ATTACHMENT_BYTES)} на файл · больших изображений — автосжатие в JPEG
          </span>
        </div>
        {err && (
          <p className="text-red-600 text-xs flex items-center gap-1"><AlertCircle className="w-3.5 h-3.5 shrink-0" /> {err}</p>
        )}
      </div>
    </div>
  );
}

interface ReportFormProps {
  report?: WeeklyReport;
  userId: string;         // автор отчёта (user_id сохраняемого отчёта)
  driverId?: string | number | null; // водитель, чьи проценты применяются к расчёту
  periodKind: PeriodKind;
  readOnly?: boolean;     // недельные отчёты — только чтение (формируются из дневных)
  allReports?: WeeklyReport[]; // все отчёты (для агрегации дневных в недельный read-only)
  onSave: (data: any) => void;
  onCancel: () => void;
}

function ReportForm({ report, userId, driverId, periodKind, readOnly = false, allReports = [], onSave, onCancel }: ReportFormProps) {
  // Процентами управляет администратор: глобальные настройки либо индивидуальные проценты водителя.
  const effRates = effectiveDriverRates(driverId ?? userId);
  const currentYear = new Date().getFullYear();
  const currentWeek = getWeekNumber(new Date());
  const currentMonth = new Date().getMonth() + 1;
  const currentDate = new Date().getDate();

  // Пустое поле = ещё не введено (не показываем «0»); при расчётах пусто == 0
  const numOrEmpty = (v: number | undefined): NumOrEmpty => (v && v !== 0 ? v : '');

  const [year, setYear] = useState<number>(report?.year || currentYear);
  const [weekNumber, setWeekNumber] = useState<number>(report?.week_number || currentWeek);
  const [month, setMonth] = useState<number>(report?.month || currentMonth);
  const [day, setDay] = useState<number>(report?.day || currentDate);
  const [wheelyGross, setWheelyGross] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_gross));
  const [wheelyAgentFee, setWheelyAgentFee] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_agent_fee));
  // Устаревшая графа «Парковка аэропорт (−)» — в расчёте не участвует; поле из формы удалено.
  const wheelyAirportParking: NumOrEmpty = numOrEmpty(report?.wheely_airport_parking);
  // Парковка вокзал (Wheely): наличные и безналичные (−). Из общего заработка по Wheely НЕ вычитаются.
  // Наличные автоматически подтягиваются в «Компенсации (+)» (корректировки к выплатам);
  // безналичные — в «Расходы по расходной карте» (справочная графа, из выплаты не вычитается).
  const [stationParkingCash, setStationParkingCash] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_station_parking_cash));
  const [stationParkingNoncash, setStationParkingNoncash] = useState<NumOrEmpty>(numOrEmpty(report?.wheely_station_parking_noncash));
  // Аренда: безналичные расходы — автоподтягиваются в «Расходы по расходной карте»
  const [rentStationParkingCash, setRentStationParkingCash] = useState<NumOrEmpty>(numOrEmpty(report?.rent_station_parking_cash));
  const [rentOtherExpensesNoncash, setRentOtherExpensesNoncash] = useState<NumOrEmpty>(numOrEmpty(report?.rent_other_expenses_noncash));
  // Расходы по расходной карте (корректировки к выплатам): пусто = автоитог из безналичных расходов
  const [cardExpenses, setCardExpenses] = useState<NumOrEmpty>(report?.cardExpenses !== undefined && Number.isFinite(Number(report?.cardExpenses)) && Number(report?.cardExpenses) !== 0 ? Number(report?.cardExpenses) : '');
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
  // ГРНЗ и пробег ТС — данные автомобиля за период
  const [grnz, setGrnz] = useState<string>((report?.grnz ?? '').toUpperCase());
  const [mileage, setMileage] = useState<NumOrEmpty>(numOrEmpty(report?.mileage));
  // Комментарий к сумме к выплате (произвольный текст)
  const [comment, setComment] = useState<string>(report?.comment ?? '');
  // Вложения к отчёту (рядом с расходами и компенсациями) — см. utils/attachments.ts
  const [attachments, setAttachments] = useState<ReportAttachment[]>(report?.attachments ?? []);

  const safe = (n: NumOrEmpty) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

  // Ручная часть компенсаций (без автоподтянутого «трезвого водителя»).
  // Хранится отдельно, поэтому автокомпенсация не может испортить ручной ввод.
  const [manualComp, setManualComp] = useState<NumOrEmpty>(() => {
    const c = numOrEmpty(report?.compensations);
    if (c === '') return '';
    const m = Math.max(0, c - safe(report?.sober_driver ?? 0));
    return m > 0 ? m : '';
  });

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

  // Собственная аренда: водителю 30%, остальное — возврат руководителю (70%)
  const ownRent = getOwnRentBreakdown({ user_id: driverId ?? userId, own_rent_gross: safe(ownRentGross) });
  // Wheely в расчёт не входит: 70% удерживает сервис и автоматически переводит работодателю, водитель ничего не должен.
  const totalManagerRepayment = yandex.managerRepayment + ownRent.managerRepayment;

  // ЗСД из Яндекса И ЗСД по собственной аренде автоматически подтягиваются в корректировки к выплатам:
  // пока поле не переопределено вручную, используем сумму обоих значений.
  const autoZsdTotal = effectiveZsdPayout(safe(zsd), safe(zsdOwnRent));
  const effZsdPayout = zsdPayout === '' ? autoZsdTotal : safe(zsdPayout);

  // Расходы по расходной карте (корректировки к выплатам): автоподтяжка безналичных расходов —
  // Парковка вокзал — безналичные (−) [Wheely] + Прочие расходы — безналичные (−) [Почасовая аренда].
  // Парковка вокзал — наличные (−) [Почасовая аренда] сюда НЕ попадает: она подтягивается в «Компенсации (+)».
  // Пока поле не переопределено вручную, используем их сумму. Графа справочная: из выплаты НЕ вычитается.
  const autoCardExpenses = safe(stationParkingNoncash)
    + effectiveCardExpenses(0, safe(rentOtherExpensesNoncash));
  const effCardExpenses = cardExpenses === '' ? autoCardExpenses : safe(cardExpenses);

  // Поле «Компенсации» = ручная часть + автокомпенсация «трезвый водитель»
  // + автоподтяжка «Парковка вокзал — наличные (−)» из блоков «Доход по Wheely» и «Почасовая аренда».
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
    compensations: safe(manualComp), // только ручная часть — трезвый водитель и парковка вокзал (нал) добавляются отдельно (авто)
    bonuses: safe(bonuses),
    adjustmentBonuses: safe(adjustmentBonuses),
    fines: safe(fines),
    zsdPayout: effZsdPayout,
    cardExpenses: effCardExpenses,
  });

  // Доход до корректировок к выплатам (без компенсаций, бонусов, штрафов и ЗСД;
  // расходы по расходной карте из выплаты не вычитаются и в раскладке не участвуют)
  const payoutBeforeAdjustments = totalPayout - effectiveCompensations - safe(adjustmentBonuses) + safe(fines) + effZsdPayout;

  const periodLabel = formatPeriodLabel(makePeriod(periodKind, year, periodKind === 'daily' ? month : weekNumber, day));

  // ─── Режим «только чтение» для недельных отчётов: данные суммируются из дневных ───
  if (readOnly) {
    const owner = report?.user_id ?? userId;
    const sourceDays = allReports.filter(r => {
      if (periodOf(r) !== 'daily') return false;
      if (r.user_id !== owner) return false;
      const wk = weekOfDaily(r);
      return wk !== null && wk.year === year && wk.week === weekNumber;
    }).sort((a, b) => (a.month! - b.month!) || (a.day! - b.day!));
    const agg = aggregateWeek(owner, year, weekNumber, sourceDays);
    return <WeeklyReadOnlyView report={agg} dailyReports={sourceDays} onCancel={onCancel} />;
  }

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
      hourly_rent_hours: safe(hourlyRentHours),
      compensations: effectiveCompensations, // вручную + трезвый водитель (автокомпенсация)
      bonuses: safe(bonuses),
      fines: safe(fines),
      zsdPayout: effZsdPayout, // вручную или автоподтянуто из ЗСД по Яндекс
      cardExpenses: effCardExpenses, // вручную или автоитог безналичных расходов (парковка вокзал + прочие)
      comment: comment.trim(),
      attachments,
      total_driver_payout: safe(totalPayout),
      // Итог рассчитан по актуальным процентам водителя (см. utils/settings.ts)
      rates_applied: true
    });
  };

  const handleNumberInput = (setter: (v: NumOrEmpty) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    // Пустая строка остаётся пустой — ноль в поле не показываем.
    // Не ровные суммы (67 161,77) оставляем как есть — итоговое значение округляется до рублей
    // по математическим правилам (>= ,5 — вверх; < ,5 — вниз) в функции roundRubles.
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
              {[2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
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
                    setDay(d => Math.min(d, daysInMonth(year, m))); // день не должен выходить за границы месяца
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

      {/* Подсказка: ЗСД, трезвый водитель и парковка вокзал (нал) автоматически попадают в корректировки к выплатам */}
      {(autoZsdTotal > 0 || safe(zsdOwnRent) > 0 || autoSober > 0 || autoStationCash > 0 || safe(stationParkingNoncash) > 0 || safe(rentOtherExpensesNoncash) > 0) && (
        <div className="flex items-start gap-2 bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-500">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-gray-400" />
          <span>
            Автоподтягивание в «Корректировки к выплатам»:
            {(safe(zsd) > 0 || safe(zsdOwnRent) > 0) && <> ЗСД (Яндекс{safe(zsd) > 0 ? `: ${formatCurrency(safe(zsd))}` : ''}{safe(zsdOwnRent) > 0 ? ` + аренда: ${formatCurrency(safe(zsdOwnRent))}` : ''} = <span className="font-medium">{formatCurrency(autoZsdTotal)}</span>) → поле «ЗСД (−)».</>}
            {autoSober > 0 && <> Трезвый водитель <span className="font-medium">{formatCurrency(autoSober)}</span> → поле «Компенсации (+)».</>}
            {autoStationCash > 0 && <> Парковка вокзал — наличные (Wheely + почасовая аренда) <span className="font-medium">{formatCurrency(autoStationCash)}</span> → поле «Компенсации (+)».</>}
            {autoCardExpenses > 0 && <> Безналичные расходы (Wheely: парковка вокзал + аренда: прочие) <span className="font-medium">{formatCurrency(autoCardExpenses)}</span> → поле «Расходы по расходной карте» (справочно, из выплаты не вычитаются).</>}
          </span>
        </div>
      )}

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium">Доход по Wheely</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Общий доход Wheely (₽)</label>
            <input type="number" value={toInputValue(wheelyGross)} placeholder="0" onChange={handleNumberInput(setWheelyGross)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Водителю {pct(effRates.wheelySharePct / 100)} от чистого заработка: {formatCurrency(wheely.driverShare)}</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Агентское вознаграждение (−)</label>
            <input type="number" value={toInputValue(wheelyAgentFee)} placeholder="0" onChange={handleNumberInput(setWheelyAgentFee)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Вычитается из общего заработка по Wheely</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Парковка вокзал — наличные (−)</label>
            <input type="number" value={toInputValue(stationParkingCash)} placeholder="0" onChange={handleNumberInput(setStationParkingCash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Из общего заработка по Wheely НЕ вычитается · автоматически подтягивается в «Компенсации (+)» (корректировки к выплатам)</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Парковка вокзал — безналичные (−)</label>
            <input type="number" value={toInputValue(stationParkingNoncash)} placeholder="0" onChange={handleNumberInput(setStationParkingNoncash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Из заработка по Wheely НЕ вычитается · автоматически подтягивается в «Расходы по расходной карте» (справочно, из выплаты не вычитается)</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Трезвый водитель (−)</label>
            <input type="number" value={toInputValue(soberDriver)} placeholder="0" onChange={handleNumberInput(setSoberDriver)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Вычитается из заработка по Wheely и автоматически попадает в компенсации (+ к выплате)</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Бонусы Wheely (+)</label>
            <input type="number" value={toInputValue(bonuses)} placeholder="0" onChange={handleNumberInput(setBonuses)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Прибавляются к уже вычтенной доле водителя (не участвуют в распределении долей)</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Чаевые Wheely (+)</label>
            <input type="number" value={toInputValue(wheelyTips)} placeholder="0" onChange={handleNumberInput(setWheelyTips)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Прибавляются к итоговой сумме к выплате (не участвуют в расчёте доли)</p>
          </div>
        </div>

        {/* Наглядная раскладка (waterfall): как формируется доход по Wheely */}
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
        <h3 className="text-gray-900 font-medium">Доход по Яндекс</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Общий доход Яндекс (₽)</label>
            <input type="number" value={toInputValue(yandexGross)} placeholder="0" onChange={handleNumberInput(setYandexGross)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">База водителю: {formatCurrency(yandex.base)} ({pct(effRates.yandexSharePct / 100)})</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Чаевые Яндекс (−)</label>
            <input type="number" value={toInputValue(yandexTips)} placeholder="0" onChange={handleNumberInput(setYandexTips)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Вычитается из заработка по Яндекс</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">ЗСД (−)</label>
            <input type="number" value={toInputValue(zsd)} placeholder="0" onChange={handleNumberInput(setZsd)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Вычитается из заработка по Яндекс и автоматически подтягивается в корректировки к выплатам</p>
          </div>
        </div>

        {/* Наглядная раскладка (waterfall): как формируется чистый доход по Яндекс */}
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
          <p className="text-gray-600 text-xs">Эту сумму водитель направляет руководителю из своей части заработка по Яндекс.</p>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium">Собственная аренда</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Сумма за аренду (₽)</label>
            <input type="number" value={toInputValue(ownRentGross)} placeholder="0" onChange={handleNumberInput(setOwnRentGross)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Водителю: {formatCurrency(ownRent.base)} ({pct(effRates.ownRentSharePct / 100)})</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">ЗСД по аренде (−)</label>
            <input type="number" value={toInputValue(zsdOwnRent)} placeholder="0" onChange={handleNumberInput(setZsdOwnRent)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Вычитается из суммы к выплате и автоматически подтягивается в корректировки к выплатам</p>
          </div>
        </div>

        {/* Раскладка по собственной аренде — по аналогии с Яндекс */}
        <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2 text-sm">
          <div className="flex justify-between items-center">
            <span className="text-gray-600">Собственная аренда: база водителю ({pct(effRates.ownRentSharePct / 100)})</span>
            <span className="text-gray-900 font-medium">{formatCurrency(ownRent.base)}</span>
          </div>
          <div className="flex justify-between items-center pt-2 border-t border-gray-200">
            <span className="text-orange-600 font-medium">Подлежит переводу по аренде</span>
            <span className="font-bold text-orange-600">{formatCurrency(ownRent.managerRepayment)}</span>
          </div>
          <p className="text-gray-600 text-xs">Эту сумму водитель направляет руководителю из дохода по собственной аренде.</p>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium">Почасовая аренда</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Почасовая аренда (часы)</label>
            <input type="number" value={toInputValue(hourlyRentHours)} placeholder="0" onChange={handleNumberInput(setHourlyRentHours)}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Водителю: {formatCurrency(safe(hourlyRentHours) * hourlyRentRate(driverId ?? userId))} ({hourlyRentRate(driverId ?? userId)}₽/час)</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Парковка вокзал — наличные (−)</label>
            <input type="number" value={toInputValue(rentStationParkingCash)} placeholder="0" onChange={handleNumberInput(setRentStationParkingCash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Из выплаты НЕ вычитается · автоматически подтягивается в «Компенсации (+)»</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Прочие расходы — безналичные (−)</label>
            <input type="number" value={toInputValue(rentOtherExpensesNoncash)} placeholder="0" onChange={handleNumberInput(setRentOtherExpensesNoncash)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Из выплаты НЕ вычитаются · автоматически подтягиваются в «Расходы по расходной карте» (справочно)</p>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-gray-900 font-medium">Корректировки к выплатам</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Компенсации (+)</label>
            <input type="number" value={toInputValue(manualComp)} placeholder={autoSober > 0 ? String(autoSober) : '0'} onChange={handleNumberInput(setManualComp)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">
              Прибавляются к сумме к выплате. Итого с автокомпенсациями: {formatCurrency(effectiveCompensations)}
              {autoSober > 0 && <> (включая трезвого водителя: +{formatCurrency(autoSober)})</>}
            </p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Бонусы (+)</label>
            <input type="number" value={toInputValue(adjustmentBonuses)} placeholder="0" onChange={handleNumberInput(setAdjustmentBonuses)}
              className="w-full px-3 py-2 bg-white border border-emerald-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Прибавляются к итоговой сумме к выплате</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Штрафы (−)</label>
            <input type="number" value={toInputValue(fines)} placeholder="0" onChange={handleNumberInput(setFines)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">Вычитаются из суммы к выплате</p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">ЗСД (−)</label>
            <input type="number" value={toInputValue(zsdPayout)} placeholder={autoZsdTotal > 0 ? String(autoZsdTotal) : '0'} onChange={handleNumberInput(setZsdPayout)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">
              Вычитается из суммы к выплате
              {zsdPayout === '' && autoZsdTotal > 0 && <> · автоматически подтянуто (ЗСД Яндекс + ЗСД аренда): {formatCurrency(autoZsdTotal)}</>}
              {zsdPayout !== '' && autoZsdTotal > 0 && <> · переопределено вручную (авто: {formatCurrency(autoZsdTotal)})</>}
            </p>
          </div>
          <div>
            <label className="text-gray-600 text-sm mb-1 block">Расходы по расходной карте (−)</label>
            <input type="number" value={toInputValue(cardExpenses)} placeholder={autoCardExpenses > 0 ? String(autoCardExpenses) : '0'} onChange={handleNumberInput(setCardExpenses)}
              className="w-full px-3 py-2 bg-white border border-red-200 rounded-lg text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-300" min="0" step="0.01" />
            <p className="text-gray-400 text-xs mt-1">
              Справочная графа: из итоговой суммы к выплате НЕ вычитается · автоподтяжка безналичных расходов (Wheely: Парковка вокзал — безналичные (−) + Почасовая аренда: Прочие расходы — безналичные (−)): {formatCurrency(autoCardExpenses)}
              {cardExpenses !== '' && autoCardExpenses > 0 && <> · переопределено вручную</>}
            </p>
          </div>
          <AttachmentsEditor attachments={attachments} reportId={report?.id} onChange={setAttachments} />
        </div>

        {/* Наглядная раскладка (waterfall): корректировки к сумме к выплате */}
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
        <button type="submit" className="flex-1 py-3 bg-amber-500 hover:bg-amber-600 text-white font-semibold rounded-xl transition-all">
          {report ? 'Сохранить изменения' : 'Создать отчёт'}
        </button>
        <button type="button" onClick={onCancel} className="px-6 py-3 bg-gray-100 hover:bg-gray-200 text-gray-900 rounded-xl transition-all">
          Отмена
        </button>
      </div>
    </form>
  );
}


// ─── Детальный просмотр отчёта (руководитель/админ может «провалиться» в отчёт:
// доход по машине (ГРНЗ), водителю, все секции расчёта и корректировки) ───
function ReportDetailView({ report, driverName, onBack }: { report: WeeklyReport; driverName: string; onBack: () => void }) {
  // Проценты водителя (индивидуальные настройки администратора либо глобальные) — для подписей
  const effRates = effectiveDriverRates(report.user_id);
  const w = getWheelyBreakdown(report);
  const y = getYandexBreakdown(report);
  const o = getOwnRentBreakdown(report);
  const periodLabel = formatPeriodLabel(periodFromReport(report));
  const totalTransfer = y.managerRepayment + o.managerRepayment;

  const Row = ({ label, value, tone = 'gray' }: { label: string; value: string; tone?: 'gray' | 'green' | 'red' | 'orange' | 'blue' }) => {
    const tones: Record<string, string> = {
      gray: 'text-gray-900', green: 'text-emerald-600', red: 'text-red-600', orange: 'text-orange-600', blue: 'text-blue-600'
    };
    return (
      <div className="flex justify-between items-center py-1">
        <span className="text-gray-600 text-sm">{label}</span>
        <span className={`text-sm font-medium ${tones[tone]}`}>{value}</span>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900 mb-1">
            <ArrowLeftRight className="w-4 h-4" /> Назад к списку отчётов
          </button>
          <h1 className="text-2xl font-bold text-gray-900">Отчёт: {periodLabel}</h1>
          <p className="text-gray-600 mt-1 text-sm flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="flex items-center gap-1"><Receipt className="w-4 h-4 text-gray-400" /> Водитель: <b className="text-gray-900">{driverName}</b></span>
            {(report.grnz ?? '') !== '' && (
              <span className="flex items-center gap-1"><Car className="w-4 h-4 text-gray-400" /> ГРНЗ: <b className="text-gray-900 tracking-wider">{report.grnz}</b>{report.car ? ` (${report.car})` : ''}</span>
            )}
            {(report.mileage ?? 0) > 0 && (
              <span className="flex items-center gap-1"><Gauge className="w-4 h-4 text-gray-400" /> Пробег ТС: <b className="text-gray-900">{new Intl.NumberFormat('ru-RU').format(report.mileage ?? 0)} км</b></span>
            )}
          </p>
        </div>
      </div>

      {/* Доход по машине и водителю */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Доход водителя (к выплате)</p>
          <p className="text-amber-600 font-bold text-lg mt-1">{formatCurrency(report.total_driver_payout)}</p>
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Доход по машине (общий оборот)</p>
          <p className="text-gray-900 font-bold text-lg mt-1">{formatCurrency(Math.round((report.wheely_gross ?? 0) + (report.yandex_gross ?? 0) + (report.own_rent_gross ?? 0) + (report.hourly_rent_hours ?? 0) * hourlyRentRate(report.user_id)))}</p>
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Подлежит переводу</p>
          <p className="text-orange-600 font-bold text-lg mt-1">{formatCurrency(totalTransfer)}</p>
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Пробег / ГРНЗ</p>
          <p className="text-gray-900 font-bold text-lg mt-1">{(report.mileage ?? 0) > 0 ? `${new Intl.NumberFormat('ru-RU').format(report.mileage ?? 0)} км` : '—'}</p>
          <p className="text-gray-500 text-xs">{(report.grnz ?? '') !== '' ? report.grnz : 'ГРНЗ не указан'}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-5 space-y-1">
          <h3 className="text-gray-900 font-semibold mb-2">Доход по Wheely</h3>
          <Row label="Общий заработок" value={formatCurrency(w.gross)} />
          {w.agentFee > 0 && <Row label="− Агентское вознаграждение" value={`−${formatCurrency(w.agentFee)}`} tone="red" />}
          {w.stationParkingCash > 0 && <Row label="Парковка вокзал — наличные (не вычитается)" value={formatCurrency(w.stationParkingCash)} />}
          {w.stationParkingNoncash > 0 && <Row label="Парковка вокзал — безналичные (→ расходная карта)" value={formatCurrency(w.stationParkingNoncash)} tone="red" />}
          {w.soberDriver > 0 && <Row label="− Трезвый водитель" value={`−${formatCurrency(w.soberDriver)}`} tone="red" />}
          <Row label="Чистый заработок (после вычетов)" value={formatCurrency(w.netGross)} />
          <Row label={"Водителю (" + pct(effRates.wheelySharePct / 100) + ")"} value={formatCurrency(w.driverShare)} tone="green" />
          {w.bonuses > 0 && <Row label="+ Бонусы" value={`+${formatCurrency(w.bonuses)}`} tone="green" />}
          <Row label="К выплате по Wheely" value={formatCurrency(w.base)} tone="orange" />
          <p className="text-xs text-gray-400 pt-1">{pct(1 - effRates.wheelySharePct / 100)} удерживает сервис Wheely автоматически — водителем не переводится{w.managerShare > 0 ? ` (${formatCurrency(w.managerShare)})` : ''}</p>
        </div>

        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-5 space-y-1">
          <h3 className="text-gray-900 font-semibold mb-2">Доход по Яндекс</h3>
          <Row label="Общий заработок" value={formatCurrency(y.gross)} />
          <Row label={"База (" + pct(effRates.yandexSharePct / 100) + ")"} value={formatCurrency(y.base)} tone="green" />
          {y.tips > 0 && <Row label="− Чаевые" value={`−${formatCurrency(y.tips)}`} tone="red" />}
          {y.zsd > 0 && <Row label="− ЗСД" value={`−${formatCurrency(y.zsd)}`} tone="red" />}
          <Row label="Итого Яндекс (чистый)" value={formatCurrency(y.net)} tone="blue" />
          <Row label={"Подлежит переводу (" + pct(1 - effRates.yandexSharePct / 100) + ")"} value={formatCurrency(y.managerRepayment)} tone="orange" />

          <h3 className="text-gray-900 font-semibold pt-4 mb-2">Собственная аренда</h3>
          <Row label="Сумма за аренду (общий)" value={formatCurrency(o.gross)} />
          <Row label={"Водителю (" + pct(effRates.ownRentSharePct / 100) + ")"} value={formatCurrency(o.base)} tone="green" />
          {(report.zsd_own_rent ?? 0) > 0 && <Row label="− ЗСД по аренде" value={`−${formatCurrency(report.zsd_own_rent ?? 0)}`} tone="red" />}
          <Row label={"Подлежит переводу (" + pct(1 - effRates.ownRentSharePct / 100) + ")"} value={formatCurrency(o.managerRepayment)} tone="orange" />
          <h3 className="text-gray-900 font-semibold pt-4 mb-2">Почасовая аренда</h3>
          <Row label="Почасовая аренда" value={`${report.hourly_rent_hours ?? 0} ч. × ${hourlyRentRate(report.user_id)} ₽ = ${formatCurrency((report.hourly_rent_hours ?? 0) * hourlyRentRate(report.user_id))}`} tone="green" />
          {(report.rent_station_parking_cash ?? 0) > 0 && <Row label="Парковка вокзал — наличные (→ компенсация +)" value={formatCurrency(report.rent_station_parking_cash ?? 0)} />}
          {(report.rent_other_expenses_noncash ?? 0) > 0 && <Row label="Прочие расходы — безналичные (справочно → расходная карта)" value={formatCurrency(report.rent_other_expenses_noncash ?? 0)} />}
        </div>

        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-5 space-y-1 lg:col-span-2">
          <h3 className="text-gray-900 font-semibold mb-2">Корректировки к выплатам</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8">
            <div>
              <Row label="+ Компенсации (вкл. трезвого водителя)" value={`+${formatCurrency(report.compensations)}`} tone="green" />
              {(report.adjustmentBonuses ?? 0) > 0 && <Row label="+ Бонусы" value={`+${formatCurrency(report.adjustmentBonuses ?? 0)}`} tone="green" />}
              {(report.wheely_tips ?? 0) > 0 && <Row label="+ Чаевые Wheely" value={`+${formatCurrency(report.wheely_tips ?? 0)}`} tone="green" />}
            </div>
            <div>
              {(report.fines ?? 0) > 0 && <Row label="− Штрафы" value={`−${formatCurrency(report.fines ?? 0)}`} tone="red" />}
              {(report.zsdPayout ?? 0) > 0 && <Row label="− ЗСД к выплате" value={`−${formatCurrency(report.zsdPayout ?? 0)}`} tone="red" />}
              {cardExpensesOf(report) > 0 && <Row label="Расходы по расходной карте (справочно, из выплаты не вычитаются)" value={formatCurrency(cardExpensesOf(report))} />}
            </div>
          </div>
          <div className="flex justify-between items-center pt-3 mt-2 border-t border-gray-200">
            <span className="text-amber-600 font-semibold flex items-center gap-2"><Wallet className="w-4 h-4" />Итого к выплате водителю</span>
            <span className="text-xl font-bold text-gray-900">{formatCurrency(report.total_driver_payout)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-orange-600 font-medium text-sm flex items-center gap-1.5"><Send className="w-3.5 h-3.5" />Подлежит переводу (Яндекс + аренда)</span>
            <span className="font-bold text-orange-600">{formatCurrency(totalTransfer)}</span>
          </div>
          {(report.comment ?? '').trim() !== '' && (
            <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 mt-3">
              <StickyNote className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
              <span className="break-words whitespace-pre-wrap">{report.comment}</span>
            </div>
          )}
          {((report.attachments ?? []).length) > 0 && (
            <div className="mt-3">
              <p className="text-gray-600 text-xs font-medium mb-1.5 flex items-center gap-1"><Paperclip className="w-3.5 h-3.5" /> Вложения ({(report.attachments ?? []).length})</p>
              <div className="flex flex-wrap gap-2">
                {(report.attachments ?? []).map(a => <AttachmentChip key={a.id} att={a} reportId={report.id} />)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Недельный отчёт в режиме «только чтение» (агрегат из дневных) ───
// Еженедельные отчёты больше не заполняются вручную: все поля показаны суммами
// дневных отчётов водителя за дни недели пн–вс. Исправления вносятся правкой
// дневных отчётов — недельный пересчитается автоматически.
function WeeklyReadOnlyView({ report, dailyReports, onCancel }: {
  report: WeeklyReport;
  dailyReports: WeeklyReport[];
  onCancel: () => void;
}) {
  const periodLabel = formatPeriodLabel(periodFromReport(report));
  const w = getWheelyBreakdown(report);
  const y = getYandexBreakdown(report);
  const o = getOwnRentBreakdown(report);
  const totalTransfer = y.managerRepayment + o.managerRepayment;

  const Row = ({ label, value, tone = 'gray' }: { label: string; value: string; tone?: 'gray' | 'green' | 'red' | 'orange' | 'blue' }) => {
    const tones: Record<string, string> = {
      gray: 'text-gray-900', green: 'text-emerald-600', red: 'text-red-600', orange: 'text-orange-600', blue: 'text-blue-600'
    };
    return (
      <div className="flex justify-between items-center py-1">
        <span className="text-gray-600 text-sm">{label}</span>
        <span className={`text-sm font-medium ${tones[tone]}`}>{value}</span>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Баннер read-only */}
      <div className="flex items-start gap-3 bg-sky-50 border border-sky-200 rounded-xl p-4">
        <Lock className="w-5 h-5 mt-0.5 shrink-0 text-sky-600" />
        <div className="text-sm text-sky-900">
          <p className="font-semibold">Еженедельный отчёт — только чтение</p>
          <p className="text-sky-800 mt-0.5">
            Отчёт сформирован автоматически суммированием <b>{dailyReports.length}</b> ежедневных отчётов
            за период <b>{periodLabel}</b>. Чтобы изменить данные — отредактируйте соответствующие
            ежедневные отчёты: недельный пересчитается сам.
          </p>
        </div>
      </div>

      {/* Дневные отчёты — источник данных */}
      <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-5">
        <h3 className="text-gray-900 font-semibold mb-3 flex items-center gap-2">
          <Calculator className="w-4 h-4 text-sky-500" /> Ежедневные отчёты недели
        </h3>
        {dailyReports.length === 0 ? (
          <p className="text-gray-500 text-sm">Нет дневных отчётов за эту неделю — заполните их на странице «Ежедневные отчёты».</p>
        ) : (
          <div className="overflow-x-auto -mx-2">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500 text-xs border-b border-gray-200">
                  <th className="px-2 py-2 font-medium">Дата</th>
                  <th className="px-2 py-2 font-medium text-right">Wheely</th>
                  <th className="px-2 py-2 font-medium text-right">Яндекс</th>
                  <th className="px-2 py-2 font-medium text-right">Аренда</th>
                  <th className="px-2 py-2 font-medium text-right">Штрафы</th>
                  <th className="px-2 py-2 font-medium text-right">К выплате</th>
                </tr>
              </thead>
              <tbody>
                {dailyReports.map(d => (
                  <tr key={d.id} className="border-b border-gray-100 last:border-0">
                    <td className="px-2 py-2 text-gray-900 whitespace-nowrap">{formatPeriodShort(periodFromReport(d))}</td>
                    <td className="px-2 py-2 text-right text-gray-700">{formatCurrency(d.wheely_gross)}</td>
                    <td className="px-2 py-2 text-right text-gray-700">{formatCurrency(d.yandex_gross)}</td>
                    <td className="px-2 py-2 text-right text-gray-700">{formatCurrency(d.own_rent_gross)}</td>
                    <td className="px-2 py-2 text-right text-red-600">{(d.fines ?? 0) > 0 ? `−${formatCurrency(d.fines)}` : '—'}</td>
                    <td className="px-2 py-2 text-right font-medium text-amber-600">{formatCurrency(d.total_driver_payout)}</td>
                  </tr>
                ))}
                <tr className="bg-gray-50 font-semibold">
                  <td className="px-2 py-2 text-gray-900">Итого за неделю</td>
                  <td className="px-2 py-2 text-right">{formatCurrency(report.wheely_gross)}</td>
                  <td className="px-2 py-2 text-right">{formatCurrency(report.yandex_gross)}</td>
                  <td className="px-2 py-2 text-right">{formatCurrency(report.own_rent_gross)}</td>
                  <td className="px-2 py-2 text-right text-red-600">{(report.fines ?? 0) > 0 ? `−${formatCurrency(report.fines)}` : '—'}</td>
                  <td className="px-2 py-2 text-right text-amber-600">{formatCurrency(report.total_driver_payout)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Сводка недели (как в детальном просмотре, но без редактирования) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Доход водителя (к выплате)</p>
          <p className="text-amber-600 font-bold text-lg mt-1">{formatCurrency(report.total_driver_payout)}</p>
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Доход по машине (общий оборот)</p>
          <p className="text-gray-900 font-bold text-lg mt-1">{formatCurrency(Math.round(report.wheely_gross + report.yandex_gross + report.own_rent_gross + report.hourly_rent_hours * hourlyRentRate(report.user_id)))}</p>
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Подлежит переводу</p>
          <p className="text-orange-600 font-bold text-lg mt-1">{formatCurrency(totalTransfer)}</p>
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
          <p className="text-gray-600 text-xs">Пробег / ГРНЗ</p>
          <p className="text-gray-900 font-bold text-lg mt-1">{(report.mileage ?? 0) > 0 ? `${new Intl.NumberFormat('ru-RU').format(report.mileage ?? 0)} км` : '—'}</p>
          <p className="text-gray-500 text-xs">{(report.grnz ?? '') !== '' ? report.grnz : 'ГРНЗ не указан'}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-5 space-y-1">
          <h3 className="text-gray-900 font-semibold mb-2">Доход по Wheely</h3>
          <Row label="Общий заработок" value={formatCurrency(w.gross)} />
          {w.agentFee > 0 && <Row label="− Агентское вознаграждение" value={`−${formatCurrency(w.agentFee)}`} tone="red" />}
          {w.stationParkingCash > 0 && <Row label="Парковка вокзал — наличные (не вычитается)" value={formatCurrency(w.stationParkingCash)} />}
          {w.stationParkingNoncash > 0 && <Row label="Парковка вокзал — безналичные (→ расходная карта)" value={formatCurrency(w.stationParkingNoncash)} tone="red" />}
          {w.soberDriver > 0 && <Row label="− Трезвый водитель" value={`−${formatCurrency(w.soberDriver)}`} tone="red" />}
          {w.bonuses > 0 && <Row label="+ Бонусы Wheely" value={`+${formatCurrency(w.bonuses)}`} tone="green" />}
          <Row label="Водителю (доля)" value={formatCurrency(w.driverShare)} tone="green" />
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-5 space-y-1">
          <h3 className="text-gray-900 font-semibold mb-2">Доход по Яндекс</h3>
          <Row label="Общий заработок" value={formatCurrency(y.gross)} />
          <Row label={`Доля водителя (${pct(effectiveDriverRates(report.user_id).yandexSharePct / 100)})`} value={formatCurrency(y.base)} tone="green" />
          {y.tips > 0 && <Row label="− Чаевые (переданы наличными)" value={`−${formatCurrency(y.tips)}`} tone="red" />}
          {y.zsd > 0 && <Row label="− ЗСД" value={`−${formatCurrency(y.zsd)}`} tone="red" />}
          <Row label="Чистый доход по Яндекс" value={formatCurrency(y.net)} tone="blue" />
        </div>
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-5 space-y-1">
          <h3 className="text-gray-900 font-semibold mb-2">Собственная аренда</h3>
          <Row label="Сумма за аренду (база водителю)" value={formatCurrency(o.base)} tone="green" />
          <h3 className="text-gray-900 font-semibold pt-3 mb-2">Почасовая аренда</h3>
          {(report.hourly_rent_hours ?? 0) > 0 && <Row label="Почасовая аренда" value={`${report.hourly_rent_hours} ч.`} />}
          {(report.rent_station_parking_cash ?? 0) > 0 && <Row label="Парковка вокзал — наличные (→ компенсация +)" value={formatCurrency(report.rent_station_parking_cash ?? 0)} />}
          {(report.rent_other_expenses_noncash ?? 0) > 0 && <Row label="Прочие расходы — безналичные (справочно → расходная карта)" value={formatCurrency(report.rent_other_expenses_noncash ?? 0)} />}
          <h3 className="text-gray-900 font-semibold pt-3 mb-2">Корректировки</h3>
          {report.compensations > 0 && <Row label="+ Компенсации" value={`+${formatCurrency(report.compensations)}`} tone="green" />}
          {(report.adjustmentBonuses ?? 0) > 0 && <Row label="+ Бонусы" value={`+${formatCurrency(report.adjustmentBonuses ?? 0)}`} tone="green" />}
          {(report.fines ?? 0) > 0 && <Row label="− Штрафы" value={`−${formatCurrency(report.fines)}`} tone="red" />}
          {(report.zsdPayout ?? 0) > 0 && <Row label="− ЗСД из выплаты" value={`−${formatCurrency(report.zsdPayout)}`} tone="red" />}
          {cardExpensesOf(report) > 0 && <Row label="Расходы по расходной карте (справочно, из выплаты не вычитаются)" value={formatCurrency(cardExpensesOf(report))} />}
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-amber-700 font-medium flex items-center gap-2"><Wallet className="w-4 h-4" />Итого к выплате:</span>
            <span className="text-2xl font-bold text-gray-900">{formatCurrency(report.total_driver_payout)}</span>
          </div>
          <div className="flex justify-between items-center pt-2 border-t border-amber-200">
            <span className="text-orange-700 font-medium flex items-center gap-2"><Send className="w-4 h-4" />Подлежит переводу:</span>
            <span className="text-xl font-bold text-orange-700">{formatCurrency(totalTransfer)}</span>
          </div>
          {(report.comment ?? '').trim() !== '' && (
            <div className="pt-2 border-t border-amber-200 text-sm text-slate-700 flex items-start gap-2">
              <StickyNote className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
              <span className="break-words whitespace-pre-wrap">{report.comment}</span>
            </div>
          )}
          {(() => {
            // Вложения недели — объединение вложений всех дневных отчётов (с датой дня)
            const weekAtts: (AggAttachment & { dayLabel?: string; reportId?: string | number })[] = dailyReports.flatMap(d =>
              (d.attachments ?? []).map(a => ({ ...a, reportId: d.id, dayLabel: `${String(d.day).padStart(2, '0')}.${String(d.month).padStart(2, '0')}` }))
            );
            if (weekAtts.length === 0) return null;
            return (
              <div className="pt-2 border-t border-amber-200">
                <p className="text-gray-600 text-xs font-medium mb-1.5 flex items-center gap-1"><Paperclip className="w-3.5 h-3.5" /> Вложения недели ({weekAtts.length})</p>
                <div className="flex flex-wrap gap-2">
                  {weekAtts.map(a => (
                    <div key={`${a.id}:${a.dayLabel}`} className="flex items-center gap-1">
                      {a.dayLabel && <span className="text-[10px] text-gray-400">{a.dayLabel}</span>}
                      <AttachmentChip att={a} reportId={a.reportId} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      <button onClick={onCancel} className="px-6 py-3 bg-gray-100 hover:bg-gray-200 text-gray-900 rounded-xl transition-all">
        Назад к списку отчётов
      </button>
    </div>
  );
}

export default function ReportsPage({ periodKind = 'weekly' }: { periodKind?: PeriodKind }) {
  const isDaily = periodKind === 'daily';
  const { user, usersList } = useAuth();
  const { reports, addReport, updateReport, setReportAttachments, deleteReport, getEditLogsByReport } = useData();
  const [showForm, setShowForm] = useState(false);
  const [editingReport, setEditingReport] = useState<WeeklyReport | null>(null);
  const [expandedLogs, setExpandedLogs] = useState<string | null>(null);
  const [selectedDriver, setSelectedDriver] = useState<string>(user?.role === 'driver' ? user.id : 'all');
  // Водитель, для которого создаётся отчёт (доступно руководителю/админу)
  const [formDriverId, setFormDriverId] = useState<string>('');
  // Детальный просмотр отчёта (доступен руководителю и админу — «провалиться» в отчёт)
  const [viewingReport, setViewingReport] = useState<WeeklyReport | null>(null);
  const [error, setError] = useState('');
  // Быстрое добавление вложений к существующему дневному отчёту (видно всем,
  // кто видит отчёт; удаление — только у автора-водителя, руководителя и админа)
  const [attError, setAttError] = useState<{ id: string; msg: string } | null>(null);

  const allUsers = usersList;
  const drivers = allUsers.filter(u => u.role === 'driver');

  const filteredReports = useMemo(() => {
    // ─── Недельные отчёты: режим «только чтение», формируются суммированием дневных ───
    if (periodKind === 'weekly') {
      let aggs = buildWeeklyAggregates(reports).map(a => a.report);
      if (user?.role === 'driver') {
        aggs = aggs.filter(r => r.user_id === user.id);
      } else if (selectedDriver !== 'all') {
        aggs = aggs.filter(r => r.user_id === selectedDriver);
      }
      return [...aggs].sort(comparePeriodsDesc);
    }
    let filtered = reports.filter(r => periodOf(r) === periodKind);
    if (user?.role === 'driver') {
      // Drivers must never see other drivers' reports, even if the filter is changed
      filtered = filtered.filter(r => r.user_id === user.id);
    } else if (selectedDriver !== 'all') {
      filtered = filtered.filter(r => r.user_id === selectedDriver);
    }
    return [...filtered].sort(comparePeriodsDesc);
  }, [reports, user, selectedDriver, periodKind]);

  const handleSave = (data: any) => {
    setError('');
    // Недельные отчёты только для чтения — создаются/меняются автоматически из дневных
    if (!isDaily) {
      setError('Еженедельные отчёты формируются автоматически из ежедневных и доступны только для чтения. Измените дневные отчёты нужной недели.');
      return;
    }
    if (editingReport) {
      // Only manager/admin can reach the edit UI; enforce it here too
      if (user?.role === 'driver') {
        setError('Водители не могут редактировать отчёты');
        return;
      }
      updateReport(editingReport.id, data, user!.id);
      setEditingReport(null);
    } else {
      const result = addReport(data);
      if (!result.success) {
        setError(result.error || 'Ошибка');
        return;
      }
    }
    setShowForm(false);
  };

  const handleExportExcel = () => {
    exportToExcel(filteredReports, allUsers, `SVdrivers_statistika_${new Date().toISOString().slice(0, 10)}.xls`);
  };

  const handleDelete = (id: string) => {
    if (confirm('Удалить этот отчёт?')) {
      deleteReport(id);
    }
  };

  // ─── Вложения к существующему дневному отчёту (без входа в форму редактирования) ───
  const canRemoveAttachment = (r: WeeklyReport) =>
    user != null && (user.role === 'manager' || user.role === 'admin' || r.user_id === user.id);

  const addFilesToReport = async (r: WeeklyReport, files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttError(null);
    const current = r.attachments ?? [];
    const next = [...current];
    for (const file of Array.from(files)) {
      if (next.length >= MAX_ATTACHMENTS_PER_REPORT) {
        setAttError({ id: r.id, msg: `Максимум ${MAX_ATTACHMENTS_PER_REPORT} вложений на отчёт` });
        break;
      }
      if (next.some(a => a.name === file.name && a.size === file.size)) continue;
      try {
        next.push(await prepareAttachment(file));
      } catch (e: any) {
        setAttError({ id: r.id, msg: e?.message || 'Не удалось добавить файл' });
      }
    }
    if (next.length !== current.length) setReportAttachments(r.id, next);
  };

  const removeAttachmentFromReport = (r: WeeklyReport, attId: string) => {
    if (!canRemoveAttachment(r)) return;
    setReportAttachments(r.id, (r.attachments ?? []).filter(a => a.id !== attId));
  };

  const getFieldLabel = (field: string): string => {
    const labels: Record<string, string> = {
      wheely_gross: 'Доход Wheely',
      wheely_agent_fee: 'Агентское вознаграждение Wheely',
      wheely_airport_parking: 'Парковка аэропорт Wheely',
      sober_driver: 'Трезвый водитель Wheely',
      wheely_tips: 'Чаевые Wheely',
      yandex_gross: 'Доход Яндекс',
      yandex_tips: 'Чаевые Яндекс',
      zsd: 'ЗСД',
      own_rent_gross: 'Сумма за аренду (собственная)',
      zsd_own_rent: 'ЗСД по аренде',
      hourly_rent_hours: 'Почас. часы',
      wheely_station_parking_cash: 'Wheely: Парковка вокзал — наличные',
      wheely_station_parking_noncash: 'Wheely: Парковка вокзал — безналичные',
      rent_station_parking_cash: 'Почасовая аренда: Парковка вокзал — наличные',
      rent_other_expenses_noncash: 'Почасовая аренда: Прочие расходы — безналичные',
      cardExpenses: 'Расходы по расходной карте',
      grnz: 'ГРНЗ',
      mileage: 'Пробег ТС',
      car: 'Автомобиль',
      compensations: 'Компенсации',
      bonuses: 'Бонусы Wheely',
      adjustmentBonuses: 'Бонусы (корректировки)',
      fines: 'Штрафы',
      zsdPayout: 'ЗСД (из выплаты)',
      total_driver_payout: 'Итого'
    };
    return labels[field] || field;
  };

  if (viewingReport) {
    const drv = allUsers.find(u => u.id === viewingReport.user_id);
    return <ReportDetailView report={viewingReport} driverName={drv?.username || 'N/A'} onBack={() => setViewingReport(null)} />;
  }

  if (showForm || editingReport) {
    // Недельные отчёты — только чтение: форма не открывается, показывается агрегат из дневных
    if (!isDaily) {
      const owner = editingReport?.user_id ?? (formDriverId || user!.id);
      const wkYear = editingReport?.year ?? new Date().getFullYear();
      const wkNum = editingReport?.week_number ?? getWeekNumber(new Date());
      const sourceDays = reports.filter(r => {
        if (periodOf(r) !== 'daily' || r.user_id !== owner) return false;
        const wk = weekOfDaily(r);
        return wk !== null && wk.year === wkYear && wk.week === wkNum;
      }).sort((a, b) => (a.month! - b.month!) || (a.day! - b.day!));
      return (
        <div className="space-y-6">
          <h1 className="text-2xl font-bold text-gray-900">Недельный отчёт — только чтение</h1>
          <WeeklyReadOnlyView
            report={aggregateWeek(owner, wkYear, wkNum, sourceDays)}
            dailyReports={sourceDays}
            onCancel={() => { setShowForm(false); setEditingReport(null); }}
          />
        </div>
      );
    }
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold text-gray-900">
          {editingReport ? 'Редактирование отчёта' : 'Новый отчёт'}
        </h1>
        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-600 text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4" /> {error}
          </div>
        )}
        {!editingReport && (user?.role === 'admin' || user?.role === 'manager') && drivers.length > 0 && (
          <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-4">
            <label className="text-gray-600 text-sm mb-1 block">Водитель</label>
            <select value={formDriverId} onChange={e => setFormDriverId(e.target.value)}
              className="px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400">
              {drivers.map(d => <option key={d.id} value={d.id}>{d.username}</option>)}
            </select>
            <p className="text-gray-500 text-xs mt-2">
              Расчёт использует проценты этого водителя (индивидуальные настройки администратора или общие).
            </p>
          </div>
        )}
        <ReportForm
          report={editingReport || undefined}
          userId={editingReport?.user_id || (formDriverId || user!.id)}
          driverId={editingReport?.user_id ?? (formDriverId || user?.id)}
          periodKind={periodKind}
          onSave={handleSave}
          onCancel={() => { setShowForm(false); setEditingReport(null); }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{isDaily ? 'Ежедневные отчёты' : 'Недельные отчёты'}</h1>
          <p className="text-gray-600 mt-1 text-sm">{isDaily ? 'Отчёт за один календарный день — единственный источник данных для недельных отчётов' : 'Только чтение: каждый недельный отчёт автоматически суммирует дневные отчёты за период пн–вс'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(user?.role === 'manager' || user?.role === 'admin') && (
            <>
              <button onClick={handleExportExcel} title="Выгрузить статистику в Excel"
                className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg transition-all">
                <FileSpreadsheet className="w-4 h-4" /> Excel
              </button>
              <select
                aria-label="Фильтр по водителю"
              value={selectedDriver}
              onChange={e => setSelectedDriver(e.target.value)}
              className="px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
                <option value="all">Все водители</option>
                {drivers.map(d => <option key={d.id} value={d.id}>{d.username}</option>)}
              </select>
            </>
          )}
          {/* Создание недельного отчёта запрещено — он формируется из дневных автоматически */}
          {isDaily && user?.role === 'driver' && (
            <button onClick={() => setShowForm(true)}
              className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-medium rounded-lg transition-all">
              <Plus className="w-4 h-4" /> Новый отчёт
            </button>
          )}
          {isDaily && user?.role === 'admin' && (
            <button onClick={() => { setShowForm(true); setEditingReport(null); setFormDriverId(drivers[0]?.id ?? ''); }}
              className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-medium rounded-lg transition-all">
              <Plus className="w-4 h-4" /> Создать отчёт
            </button>
          )}
        </div>
      </div>

      {filteredReports.length === 0 ? (
        <div className="bg-white shadow-sm border border-gray-200 rounded-xl p-12 text-center">
          {isDaily ? (
            <p className="text-gray-600">Отчётов не найдено</p>
          ) : (
            <>
              <p className="text-gray-600 font-medium">Недельные отчёты появятся автоматически из ежедневных</p>
              <p className="text-gray-500 text-sm mt-2">
                Еженедельный отчёт формируется суммированием дневных отчётов водителя за неделю (пн–вс)
                и доступен только для чтения. Создайте дневной отчёт на странице «Ежедневные отчёты».
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredReports.map(report => {
            const driver = allUsers.find(u => u.id === report.user_id);
            const logs = getEditLogsByReport(report.id);
            const isExpanded = expandedLogs === report.id;

            return (
              <div key={report.id} className="bg-white shadow-sm border border-gray-200 rounded-xl overflow-hidden">
                <div className="p-5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <button type="button" onClick={() => setViewingReport(report)} className="text-gray-900 font-semibold hover:text-amber-600 underline-offset-2 hover:underline transition-colors" title="Открыть отчёт детально">
                          {formatPeriodLabel(periodFromReport(report))}
                        </button>
                        {user?.role !== 'driver' && driver && (
                          <span className="text-xs px-2 py-0.5 bg-gray-100 rounded-full text-gray-600">
                            {driver.username}
                          </span>
                        )}
                        {!isDaily && (
                          <span className="text-xs px-2 py-0.5 bg-sky-50 border border-sky-200 rounded-full text-sky-700 flex items-center gap-1" title="Сформирован суммированием дневных отчётов, редактирование недоступно">
                            <Lock className="w-3 h-3" /> Только чтение · из {(report as any).daysCount ?? 0} дн.
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {(user?.role === 'manager' || user?.role === 'admin') && (
                        <button onClick={() => setViewingReport(report)}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-all" title="Посмотреть детально">
                          <Eye className="w-4 h-4" /> Подробнее
                        </button>
                      )}
                      {/* Недельные отчёты — только чтение: редактирование и удаление недоступны */}
                      {isDaily && (user?.role === 'manager' || user?.role === 'admin') && (
                        <button onClick={() => setEditingReport(report)}
                          className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-all" title="Редактировать">
                          <PencilLine className="w-4 h-4" />
                        </button>
                      )}
                      {isDaily && user?.role === 'admin' && (
                        <button onClick={() => handleDelete(report.id)}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-all" title="Удалить">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                    <div className="bg-gray-50 rounded-lg p-3">
                      <p className="text-gray-600 text-xs">Wheely (общий)</p>
                      <p className="text-gray-900 font-medium">{formatCurrency(report.wheely_gross)}</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3">
                      <p className="text-gray-600 text-xs">Wheely (к выплате: доля + бонусы)</p>
                      <p className="text-amber-600 font-semibold">{formatCurrency(getWheelyBreakdown(report).base)}</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3">
                      <p className="text-gray-600 text-xs">Яндекс (общий)</p>
                      <p className="text-gray-900 font-medium">{formatCurrency(report.yandex_gross)}</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3">
                      <p className="text-gray-600 text-xs">Яндекс (чистый)</p>
                      <p className="text-blue-600 font-semibold">{formatCurrency(getYandexBreakdown(report).net)}</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3">
                      <p className="text-gray-600 text-xs">Аренда (чистый)</p>
                      <p className="text-gray-900 font-medium">{formatCurrency(getOwnRentBreakdown(report).base)}</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3 col-span-2 sm:col-span-1">
                      <p className="text-gray-600 text-xs">Подлежит переводу</p>
                      <p className="text-orange-600 font-semibold">{formatCurrency(getYandexBreakdown(report).managerRepayment + getOwnRentBreakdown(report).managerRepayment)}</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3">
                      <p className="text-gray-600 text-xs">Почас. часы</p>
                      <p className="text-gray-900 font-medium">{report.hourly_rent_hours} ч.</p>
                    </div>
                    {(report.mileage ?? 0) > 0 && (
                      <div className="bg-gray-50 rounded-lg p-3">
                        <p className="text-gray-600 text-xs flex items-center gap-1"><Gauge className="w-3 h-3" />Пробег ТС</p>
                        <p className="text-gray-900 font-medium">{new Intl.NumberFormat('ru-RU').format(report.mileage ?? 0)} км</p>
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-3 text-sm">
                    {(report.grnz ?? '') !== '' && (
                      <span className="text-gray-600 flex items-center gap-1 bg-gray-100 rounded-full px-2 py-0.5 text-xs">
                        <Car className="w-3 h-3" /> {report.grnz}{report.car ? ` · ${report.car}` : ''}
                      </span>
                    )}
                    {(report.wheely_agent_fee ?? 0) > 0 && <span className="text-red-600">−Агентское: {formatCurrency(report.wheely_agent_fee)}</span>}
                    {(report.wheely_station_parking_cash ?? 0) > 0 && <span className="text-gray-500">Парковка вокзал (нал): {formatCurrency(report.wheely_station_parking_cash)}</span>}
                    {(report.wheely_station_parking_noncash ?? 0) > 0 && <span className="text-red-600">Парковка вокзал (безнал → расходная карта): {formatCurrency(report.wheely_station_parking_noncash)}</span>}
                    {(report.sober_driver ?? 0) > 0 && <span className="text-red-600">−Трезвый водитель: {formatCurrency(report.sober_driver)}</span>}
                    {(report.wheely_tips ?? 0) > 0 && <span className="text-emerald-600">+Чаевые Wheely: {formatCurrency(report.wheely_tips)}</span>}
                    {report.bonuses > 0 && <span className="text-emerald-600">+Бонус Wheely: {formatCurrency(report.bonuses)}</span>}
                    {(report.yandex_tips ?? 0) > 0 && <span className="text-red-600">−Чаевые Яндекс: {formatCurrency(report.yandex_tips)}</span>}
                    {(report.zsd ?? 0) > 0 && <span className="text-red-600">−ЗСД: {formatCurrency(report.zsd)}</span>}
                    {report.compensations > 0 && <span className="text-emerald-600">+Комп: {formatCurrency(report.compensations)}</span>}
                    {(report.adjustmentBonuses ?? 0) > 0 && <span className="text-emerald-600 flex items-center gap-1"><Gift className="w-3 h-3" />+Бонусы: {formatCurrency(report.adjustmentBonuses ?? 0)}</span>}
                    {(report.zsd_own_rent ?? 0) > 0 && <span className="text-red-600">−ЗСД аренды: {formatCurrency(report.zsd_own_rent ?? 0)}</span>}
                    {(report.fines ?? 0) > 0 && <span className="text-red-600">−Штрафы: {formatCurrency(report.fines)}</span>}
                    {(report.zsdPayout ?? 0) > 0 && <span className="text-red-600">−ЗСД из выплаты: {formatCurrency(report.zsdPayout)}</span>}
                  </div>

                  <div className="mt-4 pt-4 border-t border-gray-200 space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="text-gray-600 flex items-center gap-1.5"><Wallet className="w-4 h-4 text-amber-600" />Итого к выплате:</span>
                      <span className="text-xl font-bold text-amber-600">{formatCurrency(report.total_driver_payout)}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-orange-600 text-sm flex items-center gap-1.5"><Send className="w-3.5 h-3.5" />Подлежит переводу:</span>
                      <span className="font-semibold text-orange-600">{formatCurrency(getYandexBreakdown(report).managerRepayment + getOwnRentBreakdown(report).managerRepayment)}</span>
                    </div>
                    {(report.comment ?? '').trim() !== '' && (
                      <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700">
                        <StickyNote className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
                        <span className="break-words whitespace-pre-wrap">{report.comment}</span>
                      </div>
                    )}

                    {/* Вложения отчёта: просмотр/скачивание, добавление (водитель — к своим), удаление */}
                    {isDaily && (
                      <div className="space-y-1.5">
                        {(report.attachments ?? []).length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {(report.attachments ?? []).map(a => (
                              <AttachmentChip key={a.id} att={a} reportId={report.id}
                                onRemove={canRemoveAttachment(report) ? () => removeAttachmentFromReport(report, a.id) : undefined} />
                            ))}
                          </div>
                        )}
                        <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-all ${(user?.role === 'driver' && report.user_id !== user.id) ? 'hidden' : 'bg-white border-gray-300 text-gray-600 hover:border-amber-400 hover:text-amber-600'}`}
                          title="Прикрепить файлы к отчёту (до 1 МБ; большие изображения сжимаются в JPEG)">
                          <Paperclip className="w-3.5 h-3.5" /> Прикрепить файл
                          <input type="file" multiple accept={ACCEPT_ATTR} className="hidden"
                            onChange={e => { addFilesToReport(report, e.target.files); e.target.value = ''; }} />
                        </label>
                        {attError?.id === report.id && (
                          <p className="text-red-600 text-xs flex items-center gap-1"><AlertCircle className="w-3.5 h-3.5 shrink-0" /> {attError.msg}</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* History toggle */}
                <div className="border-t border-gray-200">
                  <button
                    onClick={() => setExpandedLogs(isExpanded ? null : report.id)}
                    className="w-full px-5 py-3 flex items-center justify-between text-sm text-gray-600 hover:text-gray-900 hover:bg-gray-50 transition-all"
                  >
                    <span className="flex items-center gap-2">
                      <History className="w-4 h-4" />
                      {logs.length > 0 ? `История изменений (${logs.length})` : 'История изменений'}
                    </span>
                    {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>

                  {isExpanded && (
                    <div className="px-5 pb-4">
                      {logs.length === 0 ? (
                        <p className="text-gray-600 text-sm italic">Оригинальная запись</p>
                      ) : (
                        <div className="space-y-2">
                          {logs.map(log => {
                            const editor = allUsers.find(u => u.id === log.changed_by_user_id);
                            return (
                              <div key={log.id} className="text-sm p-2 bg-gray-100/70 rounded-lg">
                                <span className="text-gray-600">[{formatDateTime(log.changed_at)}]</span>
                                {' '}
                                <span className="text-blue-600">{editor?.username || 'N/A'}</span>
                                {' '}изменил{' '}
                                <span className="text-amber-600">{getFieldLabel(log.field_name)}</span>:
                                {' '}
                                <span className="text-red-600">{log.old_value}</span>
                                {' → '}
                                <span className="text-emerald-600">{log.new_value}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
