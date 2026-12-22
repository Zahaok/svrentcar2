export interface AdvanceInput {
  totalDriverPayout: number;
  yandexGross: number;
  ownRentGross: number;
  yandexSharePct: number;
  ownRentSharePct: number;
}

/** Сумма, подлежащая возврату руководителю (переводу): Яндекс + собственная аренда. */
export function managerRepaymentOf(i: AdvanceInput): number {
  return Math.round(i.yandexGross * (1 - i.yandexSharePct / 100))
       + Math.round(i.ownRentGross * (1 - i.ownRentSharePct / 100));
}

/**
 * Авто-расчёт аванса. Возвращает max(0, сумма к переводу − сумма к выплате),
 * если сумма к выплате меньше суммы к переводу работодателю; иначе 0.
 */
export function computeAdvanceAuto(i: AdvanceInput): number {
  const adv = managerRepaymentOf(i) - Number(i.totalDriverPayout ?? 0);
  return Math.max(0, Math.round(adv * 100) / 100);
}

/**
 * Итоговое значение аванса для отображения/сохранения:
 * при флаге ручного обнуления администратором — всегда 0, иначе авторасчёт.
 */
export function resolveAdvance(i: AdvanceInput, resetByAdmin?: boolean | number | null): number {
  if (Number(resetByAdmin ?? 0) === 1 || resetByAdmin === true) return 0;
  return computeAdvanceAuto(i);
}
