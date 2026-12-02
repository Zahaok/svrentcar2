import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { WeeklyReport, ReportEditLog, ReportPeriod } from '../types';
import type { ReportAttachment } from '../utils/attachments';
import { toServerMeta } from '../utils/attachments';
import { api } from '../utils/api';
import { generateId, calculateDriverPayout } from '../utils/calculations';
import { toPayoutInput } from '../utils/wheely';
import { migrateReport } from '../utils/wheely';
import { periodOf, samePeriod, periodDuplicateMessage } from '../utils/period';

interface DataContextType {
  reports: WeeklyReport[];
  editLogs: ReportEditLog[];
  addReport: (report: Omit<WeeklyReport, 'id' | 'created_at' | 'updated_at'>) => { success: boolean; error?: string };
  updateReport: (id: string, data: Partial<WeeklyReport>, changedByUserId: string) => void;
  // Отдельное обновление вложений: содержимое файлов не попадает в аудит-лог
  // (в отличие от числовых полей), меняется только поле attachments отчёта.
  setReportAttachments: (id: string, attachments: ReportAttachment[]) => void;
  deleteReport: (id: string) => void;
  getReportById: (id: string) => WeeklyReport | undefined;
  getReportsByUser: (userId: string) => WeeklyReport[];
  getEditLogsByReport: (reportId: string) => ReportEditLog[];
}

const DataContext = createContext<DataContextType | undefined>(undefined);

const REPORTS_KEY = 'taxi_reports';
const LOGS_KEY = 'taxi_edit_logs';

// Отчёты одного «вида» (недельные или дневные) — одна и та же структура и логика,
// различается только поле period (записи без period считаются недельными).
export function filterByPeriod(reports: WeeklyReport[], kind: ReportPeriod): WeeklyReport[] {
  return reports.filter(r => periodOf(r) === kind);
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [reports, setReports] = useState<WeeklyReport[]>([]);
  const [editLogs, setEditLogs] = useState<ReportEditLog[]>([]);

  useEffect(() => {
    const stored = localStorage.getItem(REPORTS_KEY);
    if (stored) setReports(JSON.parse(stored).map(migrateReport));
    const logs = localStorage.getItem(LOGS_KEY);
    if (logs) setEditLogs(JSON.parse(logs));
  }, []);

  // NOTE: вложения хранятся на сервере (report_attachments + файлы на диске),
  // сюда попадают только их метаданные. dataBase64 локально не персистим.
  const persistReports = (data: WeeklyReport[]) => {
    setReports(data);
    const sanitized = data.map(r =>
      r.attachments?.length ? { ...r, attachments: toServerMeta(r.attachments) } : r
    );
    localStorage.setItem(REPORTS_KEY, JSON.stringify(sanitized));
  };

  // Обновление состояния без записи в localStorage (для дозаполнения серверных id вложений)
  const setReportsState = (fn: (prev: WeeklyReport[]) => WeeklyReport[]) => {
    setReports(prev => {
      const next = fn(prev);
      localStorage.setItem(REPORTS_KEY, JSON.stringify(next.map(r =>
        r.attachments?.length ? { ...r, attachments: toServerMeta(r.attachments) } : r)));
      return next;
    });
  };
  const persistLogs = (data: ReportEditLog[]) => {
    setEditLogs(data);
    localStorage.setItem(LOGS_KEY, JSON.stringify(data));
  };

  const addReport = (report: Omit<WeeklyReport, 'id' | 'created_at' | 'updated_at'>) => {
    const kind = periodOf(report as WeeklyReport);
    const newLike = report as WeeklyReport;
    const existing = reports.find(
      r => r.user_id === report.user_id && samePeriod(r, newLike)
    );
    if (existing) return { success: false, error: periodDuplicateMessage(kind) };

    const newReport: WeeklyReport = {
      ...report,
      week_number: kind === 'daily' ? 0 : report.week_number,
      month: kind === 'daily' ? report.month : undefined,
      day: kind === 'daily' ? report.day : undefined,
      id: generateId(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    } as WeeklyReport;
    // Метаданные без содержимого — в состояние/localStorage сразу; файлы — на сервер.
    persistReports([...reports, { ...newReport, attachments: toServerMeta(newReport.attachments ?? []) }]);
    uploadPendingAttachments(newReport.id, [], newReport.attachments ?? []);
    return { success: true };
  };

  // Загрузка новых (pending) вложений на сервер и удаление снятых с учёта.
  // Выполняется асинхронно; по завершении метаданные отчёта обновляются серверными id.
  const syncAttachments = async (id: string, previous: ReportAttachment[], next: ReportAttachment[]) => {
    const prevIds = new Set(previous.map(a => a.id));
    const keptIds = new Set(next.map(a => a.id));
    for (const att of next) {
      const pending = att as any;
      if (typeof pending.dataBase64 === 'string') {
        const { attachment } = await api.uploadAttachment(id, {
          name: att.name,
          mime: att.mime,
          dataBase64: String(pending.dataBase64).split(',').pop() || pending.dataBase64,
        });
        previous = previous.filter(a => a.id !== att.id);
        next = next.map(a => (a.id === att.id ? { ...toMetaDto(attachment), added_at: att.added_at } : a));
        // меняем id в обоих списках: серверный UUID вместо локального
        keptIds.delete(att.id); keptIds.add(attachment.id);
        prevIds.delete(att.id); prevIds.add(attachment.id);
      }
    }
    for (const old of previous) {
      if (!keptIds.has(old.id)) {
        try { await api.deleteAttachment(id, old.id); } catch { /* уже удалено */ }
      }
    }
    return next.map(a => ({ ...a }));
  };

  const toMetaDto = (d: { id: string; name: string; mime: string; size: number; added_at: string }): ReportAttachment =>
    ({ id: d.id, name: d.name, mime: d.mime, size: d.size, added_at: d.added_at });

  const uploadPendingAttachments = (id: string, previous: ReportAttachment[], next: ReportAttachment[]) => {
    syncAttachments(id, previous, next)
      .then(resolved => {
        // обновляем метаданные (серверные id) в состоянии и хранилище
        setReportsState(prev => prev.map(r => (r.id === id ? { ...r, attachments: resolved } : r)));
      })
      .catch(e => console.error('[attachments]', e?.message || e));
  };

  const updateReport = (id: string, data: Partial<WeeklyReport>, changedByUserId: string) => {
    const report = reports.find(r => r.id === id);
    if (!report) return;

    const newLogs: ReportEditLog[] = [];
    const fields: (keyof WeeklyReport)[] = [
      'wheely_gross', 'wheely_agent_fee', 'wheely_airport_parking', 'sober_driver', 'wheely_tips',
      'grnz', 'mileage', 'car',
      'yandex_gross', 'yandex_tips', 'zsd', 'own_rent_gross', 'zsd_own_rent', 'hourly_rent_hours',
      'compensations', 'bonuses', 'adjustmentBonuses', 'fines', 'zsdPayout', 'comment', 'total_driver_payout'
    ];

    // Смена периода тоже попадает в аудит-лог (для дневных — дата, для недельных — диапазон недель)
    const periodChanged = data.period !== undefined || data.year !== undefined
      || data.week_number !== undefined || data.month !== undefined || data.day !== undefined;
    if (periodChanged) {
      const nextKind = periodOf({ ...report, ...data } as WeeklyReport);
      const before = periodOf(report) === 'daily' ? `${report.year}.${report.month}.${report.day}` : `${report.year}/W${report.week_number}`;
      const nr = { ...report, ...data } as WeeklyReport;
      const after = nextKind === 'daily' ? `${nr.year}.${nr.month}.${nr.day}` : `${nr.year}/W${nr.week_number}`;
      if (before !== after) {
        newLogs.push({
          id: generateId(),
          report_id: id,
          changed_by_user_id: changedByUserId,
          field_name: 'period',
          old_value: before,
          new_value: after,
          changed_at: new Date().toISOString()
        });
      }
    }

    fields.forEach(field => {
      if (data[field] !== undefined && data[field] !== report[field]) {
        newLogs.push({
          id: generateId(),
          report_id: id,
          changed_by_user_id: changedByUserId,
          field_name: field,
          old_value: String(report[field]),
          new_value: String(data[field]),
          changed_at: new Date().toISOString()
        });
      }
    });

    if (newLogs.length > 0) {
      persistLogs([...editLogs, ...newLogs]);
    }

    // Если редактируем отчёт со «старым» итогом (без флага актуальных процентов),
    // и поля не менялись — пересчитываем сумму к выплате по текущим процентам водителя,
    // чтобы сохранённый total не расходился с раскладкой в UI.
    const needsRecalc = report.rates_applied !== true
      && Object.keys(data).every(k => k === 'rates_applied' || (data as any)[k] === (report as any)[k]);
    const recalcPatch = needsRecalc
      ? { total_driver_payout: calculateDriverPayout(toPayoutInput({ ...report, ...data } as WeeklyReport)), rates_applied: true }
      : {};

    const prevAtts = report.attachments ?? [];
    const nextAtts: ReportAttachment[] | undefined = data.attachments;
    const updated = reports.map(r =>
      r.id === id
        ? {
            ...r, ...recalcPatch, ...data,
            // в localStorage — только метаданные; загрузка файлов на сервер ниже
            ...(nextAtts !== undefined ? { attachments: toServerMeta(nextAtts) } : {}),
            updated_at: new Date().toISOString(),
          }
        : r
    );
    persistReports(updated);
    if (nextAtts !== undefined) {
      uploadPendingAttachments(id, prevAtts, nextAtts);
    }
  };

  const setReportAttachments = (id: string, attachments: ReportAttachment[]) => {
    const report = reports.find(r => r.id === id);
    const prevAtts = report?.attachments ?? [];
    const updated = reports.map(r =>
      r.id === id ? { ...r, attachments: toServerMeta(attachments), updated_at: new Date().toISOString() } : r
    );
    persistReports(updated);
    uploadPendingAttachments(id, prevAtts, attachments);
  };

  const deleteReport = (id: string) => {
    persistReports(reports.filter(r => r.id !== id));
    persistLogs(editLogs.filter(l => l.report_id !== id));
  };

  const getReportById = (id: string) => reports.find(r => r.id === id);
  const getReportsByUser = (userId: string) => reports.filter(r => r.user_id === userId);
  const getEditLogsByReport = (reportId: string) => editLogs.filter(l => l.report_id === reportId);

  return (
    <DataContext.Provider value={{
      reports, editLogs, addReport, updateReport, setReportAttachments, deleteReport,
      getReportById, getReportsByUser, getEditLogsByReport
    }}>
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}
