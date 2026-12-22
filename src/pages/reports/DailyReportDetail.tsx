import React from 'react';
import { WeeklyReport } from '../../types';
import { formatCurrency } from '../../utils/calculations';
import { periodFromReport, formatPeriodLabel } from '../../utils/period';
import { getWheelyBreakdown } from '../../utils/wheely';
import { getYandexBreakdown } from '../../utils/yandex';
import { getOwnRentBreakdown } from '../../utils/ownRent';
import { Send, StickyNote, Wallet, ArrowLeftRight, Receipt, Car, Gauge, Paperclip } from 'lucide-react';
import { hourlyRentRate, effectiveDriverRates } from '../../utils/settings';
import { AttachmentChip } from './ReportAttachments';
import { pct, cardExpensesOf, fuelCardOf } from './reportHelpers';

export function DailyReportDetail({ report, driverName, onBack }: { report: WeeklyReport; driverName: string; onBack: () => void }) {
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
              {fuelCardOf(report) > 0 && <Row label="Заправка по расходной карте (справочно, из выплаты не вычитается)" value={formatCurrency(fuelCardOf(report))} />}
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
