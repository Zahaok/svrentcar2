import React, { useState, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { WeeklyReport } from '../types';
import { getWeekNumber, formatCurrency, formatDateTime, exportToExcel } from '../utils/calculations';
import { PeriodKind, periodOf, periodFromReport, formatPeriodLabel, comparePeriodsDesc } from '../utils/period';
import { getWheelyBreakdown } from '../utils/wheely';
import { getYandexBreakdown } from '../utils/yandex';
import { getOwnRentBreakdown } from '../utils/ownRent';
import {
  Plus,
  ChevronDown,
  ChevronUp,
  History,
  PencilLine,
  Trash2,
  AlertCircle,
  Send,
  StickyNote,
  Wallet,
  FileSpreadsheet,
  Car,
  Gauge,
  Eye,
  Gift,
  Lock,
  Paperclip,
  Banknote,
} from 'lucide-react';
import { buildWeeklyAggregates, aggregateWeek, weekOfDaily } from '../utils/weeklyAggregate';
import { prepareAttachment, ACCEPT_ATTR, MAX_ATTACHMENTS_PER_REPORT } from '../utils/attachments';
import { AttachmentChip } from './reports/ReportAttachments';
import { DailyReportForm } from './reports/DailyReportForm';
import { DailyReportDetail } from './reports/DailyReportDetail';
import { WeeklyReportView } from './reports/WeeklyReportView';

export default function ReportsPage({ periodKind = 'weekly' }: { periodKind?: PeriodKind }) {
  const isDaily = periodKind === 'daily';
  const { user, usersList } = useAuth();
  const { reports, addReport, updateReport, setReportAttachments, deleteReport, getEditLogsByReport } = useData();
  const [showForm, setShowForm] = useState(false);
  const [editingReport, setEditingReport] = useState<WeeklyReport | null>(null);
  const [expandedLogs, setExpandedLogs] = useState<string | null>(null);
  const [selectedDriver, setSelectedDriver] = useState<string>(user?.role === 'driver' ? user.id : 'all');
  const [formDriverId, setFormDriverId] = useState<string>('');
  const [viewingReport, setViewingReport] = useState<WeeklyReport | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [attError, setAttError] = useState<{ id: string; msg: string } | null>(null);

  const allUsers = usersList;
  const drivers = allUsers.filter(u => u.role === 'driver');

  const filteredReports = useMemo(() => {
    if (periodKind === 'weekly') {
      let aggs = buildWeeklyAggregates(reports).map(a => a.report);
      if (user?.role === 'driver') {
        aggs = aggs.filter(r => Number(r.user_id) === Number(user.id));
      } else if (selectedDriver !== 'all') {
        aggs = aggs.filter(r => Number(r.user_id) === Number(selectedDriver));
      }
      return [...aggs].sort(comparePeriodsDesc);
    }
    let filtered = reports.filter(r => periodOf(r) === periodKind);
    if (user?.role === 'driver') {
      filtered = filtered.filter(r => Number(r.user_id) === Number(user.id));
    } else if (selectedDriver !== 'all') {
      filtered = filtered.filter(r => Number(r.user_id) === Number(selectedDriver));
    }
    return [...filtered].sort(comparePeriodsDesc);
  }, [reports, user, selectedDriver, periodKind]);

  const handleSave = async (data: any) => {
    setError('');
    if (!isDaily) {
      setError('Еженедельные отчёты формируются автоматически из ежедневных и доступны только для чтения. Измените дневные отчёты нужной недели.');
      return;
    }
    // Защита от «залипания» даты в форме: если редактируемому отчёту почему-то
    // передались те же год/месяц/день, что были сохранены, а остальные поля не менялись —
    // показываем подсказку вместо тихого сохранения прежней даты.
    if (editingReport) {
      const periodUnchanged = editingReport.year === data.year
        && editingReport.month === data.month
        && editingReport.day === data.day;
      if (periodUnchanged) {
        const numericFields = ['yandex_gross', 'wheely_gross', 'own_rent_gross', 'zsd', 'mileage', 'comment'];
        const fieldsChanged = numericFields.some(f => (data as any)[f] !== (editingReport as any)[f]);
        if (!fieldsChanged) {
          setError('Дата отчёта не изменилась. Выберите другой месяц/день в блоке «Отчётный период», затем нажмите «Сохранить».');
          return;
        }
      }
    }
    if (editingReport) {
      if (user?.role === 'driver' && Number(editingReport.user_id) !== Number(user.id)) {
        setError('Водители могут редактировать только свои отчёты');
        return;
      }
      setSaving(true);
      try {
        await updateReport(editingReport.id, data, user!.id);
        setEditingReport(null);
        setShowForm(false);
      } finally {
        setSaving(false);
      }
    } else {
      setSaving(true);
      let result: { success: boolean; error?: string };
      try {
        result = await addReport(data);
      } finally {
        setSaving(false);
      }
      if (!result.success) {
        setError(result.error || 'Ошибка');
        return;
      }
      setShowForm(false);
    }
  };

  const handleExportExcel = () => {
    exportToExcel(filteredReports, allUsers, `SVdrivers_statistika_${new Date().toISOString().slice(0, 10)}.xls`);
  };

  const handleDelete = (id: string) => {
    if (confirm('Удалить этот отчёт?')) {
      deleteReport(id);
    }
  };

  const canRemoveAttachment = (r: WeeklyReport) =>
    user != null && (user.role === 'manager' || user.role === 'admin' || Number(r.user_id) === Number(user.id));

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
      fuelCardExpenses: 'Заправка по расходной карте',
      fuel_card_expenses: 'Заправка по расходной карте',
      grnz: 'ГРНЗ',
      mileage: 'Пробег ТС',
      car: 'Автомобиль',
      compensations: 'Компенсации',
      bonuses: 'Бонусы Wheely',
      adjustmentBonuses: 'Бонусы (корректировки)',
      fines: 'Штрафы',
      zsdPayout: 'ЗСД (из выплаты)',
      advance: 'Аванс',
      advanceResetByAdmin: 'Аванс обнулён администратором',
      total_driver_payout: 'Итого'
    };
    return labels[field] || field;
  };

  if (viewingReport) {
    if (!isDaily) {
      const owner = viewingReport.user_id;
      const wkYear = viewingReport.year;
      const wkNum = viewingReport.week_number;
      const sourceDays = reports.filter(r => {
        if (periodOf(r) !== 'daily' || Number(r.user_id) !== Number(owner)) return false;
        const wk = weekOfDaily(r);
        return wk !== null && wk.year === wkYear && wk.week === wkNum;
      }).sort((a, b) => (a.month! - b.month!) || (a.day! - b.day!));
      return (
        <div className="space-y-6">
          <h1 className="text-2xl font-bold text-gray-900">Недельный отчёт</h1>
          <WeeklyReportView
            report={aggregateWeek(owner, wkYear, wkNum, sourceDays)}
            dailyReports={sourceDays}
            onCancel={() => setViewingReport(null)}
            onToggleAdvanceReset={async (reset: boolean) => {
              for (const d of sourceDays) {
                await updateReport(d.id, { advanceResetByAdmin: reset, advance: reset ? 0 : undefined }, user!.id);
              }
            }}
          />
        </div>
      );
    }
    const drv = allUsers.find(u => Number(u.id) === Number(viewingReport.user_id));
    return <DailyReportDetail report={viewingReport} driverName={drv?.username || 'N/A'} onBack={() => setViewingReport(null)} />;
  }

  if (showForm || editingReport) {
    if (!isDaily) {
      const owner = editingReport?.user_id ?? (formDriverId || user!.id);
      const wkYear = editingReport?.year ?? new Date().getFullYear();
      const wkNum = editingReport?.week_number ?? getWeekNumber(new Date());
      const sourceDays = reports.filter(r => {
        if (periodOf(r) !== 'daily' || Number(r.user_id) !== Number(owner)) return false;
        const wk = weekOfDaily(r);
        return wk !== null && wk.year === wkYear && wk.week === wkNum;
      }).sort((a, b) => (a.month! - b.month!) || (a.day! - b.day!));
      return (
        <div className="space-y-6">
          <h1 className="text-2xl font-bold text-gray-900">Недельный отчёт — только чтение</h1>
          <WeeklyReportView
            report={aggregateWeek(owner, wkYear, wkNum, sourceDays)}
            dailyReports={sourceDays}
            onCancel={() => { setShowForm(false); setEditingReport(null); }}
            onToggleAdvanceReset={async (reset: boolean) => {
              for (const d of sourceDays) {
                await updateReport(d.id, { advanceResetByAdmin: reset, advance: reset ? 0 : undefined }, user!.id);
              }
            }}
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
            <select value={String(formDriverId)} onChange={e => setFormDriverId(e.target.value)}
              className="px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400">
              {drivers.map(d => <option key={d.id} value={String(d.id)}>{d.username}</option>)}
            </select>
            <p className="text-gray-500 text-xs mt-2">
              Расчёт использует проценты этого водителя (индивидуальные настройки администратора или общие).
            </p>
          </div>
        )}
        <DailyReportForm
          key={`${editingReport?.id ?? 'new'}-${editingReport?.user_id ?? formDriverId ?? user?.id ?? ''}`}
          report={editingReport || undefined}
          userId={editingReport?.user_id || (formDriverId || user!.id)}
          driverId={editingReport?.user_id ?? (formDriverId || user?.id)}
          periodKind={periodKind}
          onSave={handleSave}
          saving={saving}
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
                value={String(selectedDriver)}
                onChange={e => setSelectedDriver(e.target.value)}
                className="px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                <option value="all">Все водители</option>
                {drivers.map(d => <option key={d.id} value={String(d.id)}>{d.username}</option>)}
              </select>
            </>
          )}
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
            const driver = allUsers.find(u => Number(u.id) === Number(report.user_id));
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
                      {isDaily && (user?.role === 'manager' || user?.role === 'admin' || (user?.role === 'driver' && Number(report.user_id) === Number(user.id))) && (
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
                    {!isDaily && (() => {
                      const adv = Number((report as any).advance ?? 0);
                      if (adv <= 0) return null;
                      return (
                        <div className="flex justify-between items-center">
                          <span className="text-emerald-700 text-sm flex items-center gap-1.5"><Banknote className="w-3.5 h-3.5" />Аванс:</span>
                          <span className="font-semibold text-emerald-600">{formatCurrency(adv)}</span>
                        </div>
                      );
                    })()}
                    {(report.comment ?? '').trim() !== '' && (
                      <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700">
                        <StickyNote className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
                        <span className="break-words whitespace-pre-wrap">{report.comment}</span>
                      </div>
                    )}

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
                        <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-all ${(user?.role === 'driver' && Number(report.user_id) !== Number(user.id)) ? 'hidden' : 'bg-white border-gray-300 text-gray-600 hover:border-amber-400 hover:text-amber-600'}`}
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
