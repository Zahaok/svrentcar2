export interface AdvanceInput {
  totalDriverPayout: number;
  yandexGross: number;
  ownRentGross: number;
  yandexSharePct: number;
  ownRentSharePct: number;
}

/** Сумма, подлежащая возврату руководителю (переводу): Яндекс (весь общий доход, 100%) + собственная аренда. */
export function managerRepaymentOf(i: AdvanceInput): number {
  // По Яндекс руководителю переводится весь общий доход (100%), независимо от доли водителя
  // (см. utils/yandex.ts). i.yandexSharePct сохранён для совместимости вызовов и в «переводе» не участвует.
  return Math.round(i.yandexGross)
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
