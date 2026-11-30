import { WeeklyReport } from '../types';
import { num, roundRubles } from './money';
import { ownRentShare } from './settings';

// Формула (по аналогии с Яндекс):
//   База водителя = общий доход × 30%
//   Возврат руководителю = общий доход × 70%
// Оставшуюся часть (70%) водитель направляет своему работодателю.

// Доли задаются настройками администратора (см. utils/settings.ts).
// Значение по умолчанию: водитель 30%, работодателю 70%.
export const DEFAULT_OWN_RENT_SHARE = 0.30;

export interface OwnRentBreakdown {
  gross: number;              // общий доход по собственной аренде
  base: number;               // доля водителя до корректировок (gross * 30%)
  managerRepayment: number;   // сумма, подлежащая возврату руководителю (70% от общего дохода)
}

// Отчёт (или его часть) + необязательный user_id — по нему берутся
// индивидуальные проценты водителя (см. utils/settings.ts).
type OwnRentSource = Partial<Pick<WeeklyReport, 'own_rent_gross'>> & { user_id?: string | number };

export function getOwnRentBreakdown(
  report: OwnRentSource,
  userId?: string | number | null
): OwnRentBreakdown {
  const gross = num(report.own_rent_gross);
  // Доля водителя: индивидуальная (если назначена администратором), иначе глобальная настройка.
  const share = ownRentShare(userId ?? report.user_id);
  const base = roundRubles(gross * share);
  const managerRepayment = roundRubles(gross * (1 - share));
  return { gross, base, managerRepayment };
}
