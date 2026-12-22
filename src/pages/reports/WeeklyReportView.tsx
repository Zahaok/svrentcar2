import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { WeeklyReport } from '../../types';
import { formatCurrency } from '../../utils/calculations';
import { periodFromReport, formatPeriodLabel, formatPeriodShort } from '../../utils/period';
import { getWheelyBreakdown } from '../../utils/wheely';
import { getYandexBreakdown } from '../../utils/yandex';
import { getOwnRentBreakdown } from '../../utils/ownRent';
import { StickyNote, Wallet, Lock, Calculator, Paperclip, Banknote } from 'lucide-react';
import { hourlyRentRate, effectiveDriverRates } from '../../utils/settings';
import { computeAdvanceAuto } from '../../utils/advance';
import type { ReportAttachment as AggAttachment } from '../../utils/attachments';
import { AttachmentChip } from './ReportAttachments';
import { pct, cardExpensesOf, fuelCardOf } from './reportHelpers';

export function WeeklyReportView({
  report,
  dailyReports,
  onCancel,
  onToggleAdvanceReset,
}: {
  report: WeeklyReport;
  dailyReports: WeeklyReport[];
  onCancel: () => void;
  onToggleAdvanceReset?: (reset: boolean) => Promise<void>;
}) {
  const { user } = useAuth();
  const [resetBusy, setResetBusy] = useState(false);
  const canResetAdvance = user?.role === 'admin' && dailyReports.length > 0 && Boolean(onToggleAdvanceReset);

  const periodLabel = formatPeriodLabel(periodFromReport(report));
  const w = getWheelyBreakdown(report);
  const y = getYandexBreakdown(report);
  const o = getOwnRentBreakdown(report);
  const totalTransfer = y.managerRepayment + o.managerRepayment;

  const advanceResetFlag = dailyReports.length > 0 && dailyReports.every(d => Boolean((d as any).advanceResetByAdmin));
  const advanceAutoWeek = dailyReports.reduce((sum, d) => {
    const r = effectiveDriverRates(d.user_id);
    return sum + computeAdvanceAuto({
      totalDriverPayout: Number(d.total_driver_payout ?? 0),
      yandexGross: Number(d.yandex_gross ?? 0),
      ownRentGross: Number(d.own_rent_gross ?? 0),
      yandexSharePct: r.yandexSharePct,
      ownRentSharePct: r.ownRentSharePct,
    });
  }, 0);
  const advanceShown = advanceResetFlag ? 0 : advanceAutoWeek;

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
          {fuelCardOf(report) > 0 && <Row label="Заправка по расходной карте (справочно, из выплаты не вычитается)" value={formatCurrency(fuelCardOf(report))} />}
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-amber-700 font-medium flex items-center gap-2"><Wallet className="w-4 h-4" />Итого к выплате:</span>
            <span className="text-2xl font-bold text-gray-900">{formatCurrency(report.total_driver_payout)}</span>
          </div>
          <div className="flex justify-between items-center pt-2 border-t border-amber-200">
            <span className="text-emerald-700 font-medium flex items-center gap-2">
              <Banknote className="w-4 h-4" />Аванс{advanceResetFlag ? ' (обнулён администратором)' : ''}:
            </span>
            <span className="flex items-center gap-3">
              {advanceResetFlag && advanceAutoWeek > 0 && (
                <span className="text-xl font-bold text-gray-400 line-through decoration-red-400">
                  {formatCurrency(advanceAutoWeek)}
                </span>
              )}
              <span className={`text-xl font-bold ${advanceShown > 0 ? 'text-emerald-600' : 'text-gray-400'}`}>
                {formatCurrency(advanceShown)}
              </span>
            </span>
          </div>
          {canResetAdvance && (
            <div className="pt-2 border-t border-amber-200 flex flex-wrap items-center gap-2">
              {!advanceResetFlag ? (
                <button
                  type="button"
                  disabled={resetBusy || advanceShown === 0}
                  onClick={async () => {
                    setResetBusy(true);
                    try { await onToggleAdvanceReset!(true); } finally { setResetBusy(false); }
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-50 border border-red-200 text-red-600 hover:bg-red-100 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {resetBusy ? 'Сохранение…' : 'Обнулить аванс'}
                </button>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full bg-red-50 border border-red-200 text-red-600">
                    <Lock className="w-3 h-3" /> Аванс обнулён администратором
                  </span>
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={async () => {
                      setResetBusy(true);
                      try { await onToggleAdvanceReset!(false); } finally { setResetBusy(false); }
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-gray-300 text-gray-600 hover:border-emerald-400 hover:text-emerald-600 transition-all disabled:opacity-40"
                  >
                    {resetBusy ? 'Сохранение…' : 'Вернуть авторасчёт'}
                  </button>
                </>
              )}
            </div>
          )}
          {(report.comment ?? '').trim() !== '' && (
            <div className="pt-2 border-t border-amber-200 text-sm text-slate-700 flex items-start gap-2">
              <StickyNote className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
              <span className="break-words whitespace-pre-wrap">{report.comment}</span>
            </div>
          )}
          {(() => {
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
