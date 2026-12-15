import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { WeeklyReport, ReportEditLog, ReportPeriod } from '../types';
import type { ReportAttachment } from '../utils/attachments';
import { toServerMeta } from '../utils/attachments';
import { api, TOKEN_KEY } from '../utils/api';
import { useAuth } from './AuthContext';
import { generateId, calculateDriverPayout } from '../utils/calculations';
import { toPayoutInput } from '../utils/wheely';
import { migrateReport } from '../utils/wheely';
import { periodOf, samePeriod, periodDuplicateMessage } from '../utils/period';

interface DataContextType {
  reports: WeeklyReport[];
  editLogs: ReportEditLog[];
  loading: boolean;
  addReport: (report: Omit<WeeklyReport, 'id' | 'created_at' | 'updated_at'>) => Promise<{ success: boolean; error?: string }>;
  updateReport: (id: string, data: Partial<WeeklyReport>, changedByUserId: string) => Promise<void>;
  // Отдельное обновление вложений: содержимое файлов не попадает в аудит-лог
  // (в отличие от числовых полей), меняется только поле attachments отчёта.
  setReportAttachments: (id: string, attachments: ReportAttachment[]) => Promise<void>;
  deleteReport: (id: string) => Promise<void>;
  getReportById: (id: string) => WeeklyReport | undefined;
  getReportsByUser: (userId: string) => WeeklyReport[];
  getEditLogsByReport: (reportId: string) => ReportEditLog[];
}

const DataContext = createContext<DataContextType | undefined>(undefined);

// Отчёты одного «вида» (недельные или дневные) — одна и та же структура и логика,
// различается только поле period (записи без period считаются недельными).
export function filterByPeriod(reports: WeeklyReport[], kind: ReportPeriod): WeeklyReport[] {
  return reports.filter(r => periodOf(r) === kind);
}

// ─── Конвертация DTO бэкенда (server-php/routes/reports.php) в клиентские типы ───

// MySQL отдаёт числа как строки, даты — 'YYYY-MM-DD HH:MM:SS', rates_applied — JSON.
const NUM_FIELDS = [
  'wheely_gross', 'wheely_agent_fee', 'wheely_airport_parking',
  'wheely_station_parking_cash', 'wheely_station_parking_noncash',
  'rent_station_parking_cash', 'rent_station_parking_noncash', 'rent_other_expenses_noncash',
  'sober_driver', 'wheely_tips', 'yandex_gross', 'yandex_tips', 'zsd',
  'own_rent_gross', 'zsd_own_rent', 'hourly_rent_hours', 'compensations',
  'bonuses', 'adjustmentBonuses', 'fines', 'zsdPayout', 'cardExpenses', 'fuelCardExpenses',
  'total_driver_payout', 'mileage', 'year', 'week_number', 'month', 'day',
] as const;

function iso(v: unknown): string {
  if (!v) return new Date().toISOString();
  const s = String(v).replace(' ', 'T');
  return s.includes('Z') || s.includes('+') ? s : s + 'Z';
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
}

function serverRatesApplied(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  try {
    const p = JSON.parse(String(v));
    return typeof p === 'boolean' ? p : Array.isArray(p) ? p.length > 0 : p !== null && Object.keys(p).length > 0;
  } catch {
    return !!v;
  }
}

function mapServerReport(r: any): WeeklyReport {
  const out: any = { ...r };
  for (const f of NUM_FIELDS) if (f in out) out[f] = num(out[f]);
  // snake_case-колонки (weekly_reports) -> camelCase-имена клиента
  if (!('adjustmentBonuses' in out) && 'adjustment_bonuses' in out) { out.adjustmentBonuses = num(out.adjustment_bonuses); delete out.adjustment_bonuses; }
  if (!('zsdPayout' in out) && 'zsd_payout' in out) { out.zsdPayout = num(out.zsd_payout); delete out.zsd_payout; }
  if (!('cardExpenses' in out) && 'card_expenses' in out) { out.cardExpenses = num(out.card_expenses); delete out.card_expenses; }
  if (!('fuelCardExpenses' in out) && 'fuel_card_expenses' in out) { out.fuelCardExpenses = num(out.fuel_card_expenses); delete out.fuel_card_expenses; }
  out.id = String(r.id);
  out.user_id = String(r.user_id);
  out.rates_applied = serverRatesApplied(r.rates_applied);
  out.created_at = iso(r.created_at);
  out.updated_at = iso(r.updated_at);
  // attachments уже приходят с сервера (метаданные report_attachments)
  out.attachments = Array.isArray(r.attachments)
    ? r.attachments.map((a: any) => ({ id: String(a.id), name: a.name, mime: a.mime, size: num(a.size), added_at: iso(a.added_at) }))
    : [];
  return migrateReport(out as WeeklyReport);
}

function mapServerLog(l: any): ReportEditLog {
  return {
    id: String(l.id ?? generateId()),
    report_id: String(l.report_id),
    changed_by_user_id: String(l.changed_by_user_id),
    field_name: l.field_name,
    old_value: String(l.old_value ?? ''),
    new_value: String(l.new_value ?? ''),
    changed_at: iso(l.changed_at),
  };
}

// Имя колонки БД для camelCase-полей клиента (для записей таблицы reports — те же имена).
const API_FIELD_ALIASES: Record<string, string> = {
  adjustmentBonuses: 'adjustmentBonuses',
  zsdPayout: 'zsdPayout',
  cardExpenses: 'cardExpenses',
  fuelCardExpenses: 'fuelCardExpenses',
};

function reportPayload(data: Record<string, any>): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'attachments' || k === 'id' || k === 'created_at' || k === 'updated_at') continue;
    b[k] = v;
  }
  // ставки, по которым посчитан итог (сервер хранит их как JSON в rates_applied)
  if (data.rates_applied === true) {
    const rep = data as WeeklyReport;
    b.rates_applied = {
      wheely_gross: rep.wheely_gross, yandex_gross: rep.yandex_gross,
      own_rent_gross: rep.own_rent_gross, total: rep.total_driver_payout,
    };
  }
  return b;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [reports, setReports] = useState<WeeklyReport[]>([]);
  const [editLogs, setEditLogs] = useState<ReportEditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();

  // Загрузка отчётов и логов с бэкенда — только когда пользователь авторизован
  // (эндпоинты требуют Bearer-токен). При logout список очищается.
  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!user || !token) {
      setReports([]);
      setEditLogs([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api.listReports()
      .then(res => {
        if (cancelled) return;
        setReports((res.reports ?? []).map(mapServerReport));
        setEditLogs((res.editLogs ?? []).map(mapServerLog));
      })
      .catch(e => console.error('[DataContext] listReports:', e?.message || e))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user]);

  const refresh = useCallback(async () => {
    if (!localStorage.getItem(TOKEN_KEY)) return;
    try {
      const res = await api.listReports();
      setReports((res.reports ?? []).map(mapServerReport));
      setEditLogs((res.editLogs ?? []).map(mapServerLog));
    } catch (e) {
      console.error('[DataContext] refresh:', (e as any)?.message || e);
    }
  }, []);

  // Метаданные вложения (серверный DTO) -> клиентский ReportAttachment
  const toMetaDto = (d: { id: string | number; name: string; mime: string; size: number | string; added_at: string }): ReportAttachment =>
    ({ id: String(d.id), name: d.name, mime: d.mime, size: num(d.size), added_at: iso(d.added_at) });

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
        keptIds.delete(att.id); keptIds.add(String(attachment.id));
        prevIds.delete(att.id); prevIds.add(String(attachment.id));
      }
    }
    for (const old of previous) {
      if (!keptIds.has(old.id)) {
        try { await api.deleteAttachment(id, old.id); } catch { /* уже удалено */ }
      }
    }
    return next.map(a => ({ ...a }));
  };

  const applyResolvedAttachments = (id: string, resolved: ReportAttachment[]) => {
    setReports(prev => prev.map(r => (r.id === id ? { ...r, attachments: toServerMeta(resolved) } : r)));
  };

  const uploadPendingAttachments = (id: string, previous: ReportAttachment[], next: ReportAttachment[]) => {
    syncAttachments(id, previous, next)
      .then(resolved => applyResolvedAttachments(id, resolved))
      .catch(e => console.error('[attachments]', e?.message || e));
  };

  const addReport = async (report: Omit<WeeklyReport, 'id' | 'created_at' | 'updated_at'>) => {
    const kind = periodOf(report as WeeklyReport);
    const newLike = report as WeeklyReport;
    const existing = reports.find(
      r => r.user_id === report.user_id && samePeriod(r, newLike)
    );
    if (existing) return { success: false, error: periodDuplicateMessage(kind) };

    const payload = reportPayload({
      ...report,
      week_number: kind === 'daily' ? 0 : report.week_number,
      month: kind === 'daily' ? report.month : undefined,
      day: kind === 'daily' ? report.day : undefined,
    } as any);

    // 1) сохраняем отчёт на сервере и получаем реальный id;
    // 2) ТОЛЬКО ПОСЛЕ этого грузим вложения (они привязаны к report_id).
    let created: WeeklyReport;
    try {
      const res = await api.createReport(payload);
      created = mapServerReport(res.report);
    } catch (e: any) {
      return { success: false, error: e?.message || 'Не удалось сохранить отчёт' };
    }
    setReports(prev => [...prev, { ...created, attachments: toServerMeta(report.attachments ?? []) }]);
    uploadPendingAttachments(created.id, [], report.attachments ?? []);
    return { success: true };
  };

  const updateReport = async (id: string, data: Partial<WeeklyReport>, changedByUserId: string) => {
    const report = reports.find(r => r.id === id);
    if (!report) return;

    // Формируем изменённые поля для PUT (сервер сам пишет аудит-лог в report_edit_logs)
    const fields: (keyof WeeklyReport)[] = [
      'wheely_gross', 'wheely_agent_fee', 'wheely_airport_parking', 'sober_driver', 'wheely_tips',
      'grnz', 'mileage', 'car',
      'yandex_gross', 'yandex_tips', 'zsd', 'own_rent_gross', 'zsd_own_rent', 'hourly_rent_hours',
      'compensations', 'bonuses', 'adjustmentBonuses', 'fines', 'zsdPayout', 'cardExpenses',
      'fuelCardExpenses',
      'rent_station_parking_cash', 'rent_other_expenses_noncash',
      'comment', 'total_driver_payout',
    ];
    const patch: Record<string, unknown> = {};
    for (const field of fields) {
      if (data[field] !== undefined && data[field] !== (report as any)[field]) {
        patch[API_FIELD_ALIASES[field] ?? field] = data[field];
      }
    }
    // смена периода тоже уходит на сервер (там пишется в лог)
    for (const pk of ['period', 'year', 'week_number', 'month', 'day'] as const) {
      if (data[pk] !== undefined && data[pk] !== (report as any)[pk]) patch[pk] = data[pk];
    }

    // Если редактируем отчёт со «старым» итогом (без флага актуальных процентов),
    // и поля не менялись — пересчитываем сумму к выплате по текущим процентам водителя,
    // чтобы сохранённый total не расходился с раскладкой в UI.
    const needsRecalc = report.rates_applied !== true && Object.keys(patch).length === 0;
    if (needsRecalc) {
      patch.total_driver_payout = calculateDriverPayout(toPayoutInput({ ...report, ...data } as WeeklyReport));
      (patch as any).rates_applied = reportPayload({ ...report, ...data, rates_applied: true } as any).rates_applied;
    }

    const prevAtts = report.attachments ?? [];
    const nextAtts: ReportAttachment[] | undefined = data.attachments;

    // Оптимистичное обновление состояния (без base64 — он уйдёт на сервер ниже)
    setReports(prev => prev.map(r =>
      r.id === id
        ? {
            ...r, ...(needsRecalc ? { total_driver_payout: Number(patch.total_driver_payout), rates_applied: true } : {}),
            ...data,
            ...(nextAtts !== undefined ? { attachments: toServerMeta(nextAtts) } : {}),
            updated_at: new Date().toISOString(),
          }
        : r
    ));

    try {
      if (Object.keys(patch).length > 0) {
        const res = await api.updateReport(id, patch);
        const fresh = mapServerReport(res.report);
        setReports(prev => prev.map(r => (r.id === id ? { ...fresh, attachments: r.attachments ?? fresh.attachments } : r)));
        if (Array.isArray(res.logs) && res.logs.length > 0) {
          const incoming = res.logs.map(mapServerLog);
          setEditLogs(prev => [...incoming, ...prev]);
        }
      }
    } catch (e) {
      console.error('[DataContext] updateReport:', (e as any)?.message || e);
      refresh(); // состояние могло разойтись с сервером — перечитываем
    }

    if (nextAtts !== undefined) {
      uploadPendingAttachments(id, prevAtts, nextAtts);
    }
  };

  const setReportAttachments = async (id: string, attachments: ReportAttachment[]) => {
    const report = reports.find(r => r.id === id);
    const prevAtts = report?.attachments ?? [];
    // Вложения живут отдельным REST-ресурсом (/api/reports/{id}/attachments) —
    // файлы грузим сразу, поле attachments отчёта в состоянии обновляется серверными id.
    setReports(prev => prev.map(r =>
      r.id === id ? { ...r, attachments: toServerMeta(attachments), updated_at: new Date().toISOString() } : r
    ));
    await syncAttachments(id, prevAtts, attachments)
      .then(resolved => applyResolvedAttachments(id, resolved))
      .catch(e => console.error('[attachments]', e?.message || e));
  };

  const deleteReport = async (id: string) => {
    const snapshot = reports;
    setReports(prev => prev.filter(r => r.id !== id));
    setEditLogs(prev => prev.filter(l => l.report_id !== id));
    try {
      await api.deleteReport(id);
    } catch (e) {
      console.error('[DataContext] deleteReport:', (e as any)?.message || e);
      setReports(snapshot); // откат при ошибке сервера
    }
  };

  const getReportById = (id: string) => reports.find(r => r.id === id);
  const getReportsByUser = (userId: string) => reports.filter(r => r.user_id === userId);
  const getEditLogsByReport = (reportId: string) => editLogs.filter(l => l.report_id === reportId);

  return (
    <DataContext.Provider value={{
      reports, editLogs, loading, addReport, updateReport, setReportAttachments, deleteReport,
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
