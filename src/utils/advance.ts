// ─── Графа «Аванс» (advance) ───
// Синхронизировано с серверной формулой compute_advance()
// (server-php/routes/reports.php) — сервер всегда является источником правды:
// значение, посчитанное здесь, уходит в UI в реальном времени, а при сохранении
// аванс пересчитывается на бэкенде по тем же правилам.
//
// Формула:
//   Аванс = Итоговый заработок водителя (total_driver_payout)
//           − Сумма, подлежащая возврату руководителю (переводу):
//             Яндекс × (100% − yandexShare%) + Собственная аренда × (100% − ownRentShare%).
//   Wheely в «подлежит переводу» не входит (70% удерживает сервис автоматически).
//   Если разница отрицательная — аванс равен 0 (в минус не уходит).
//   Если администратор обнулил аванс вручную (advanceResetByAdmin), аванс = 0 и
//   авторасчёт не применяется до возврата на авторасчёт тем же администратором.

export interface AdvanceInput {
  totalDriverPayout: number;
  yandexGross: number;
  ownRentGross: number;
  yandexSharePct: number;  // процент водителя по Яндекс (например, 35)
  ownRentSharePct: number; // процент водителя по собственной аренде (например, 30)
}

/** Сумма, подлежащая возврату руководителю (переводу): Яндекс + собственная аренда. */
export function managerRepaymentOf(i: AdvanceInput): number {
  return Math.round(i.yandexGross * (1 - i.yandexSharePct / 100))
       + Math.round(i.ownRentGross * (1 - i.ownRentSharePct / 100));
}

/**
 * Авто-расчёт аванса. Возвращает max(0, заработок − сумма к возврату)
 * (округление до копеек, как на сервере: round(x, 2)).
 */
export function computeAdvanceAuto(i: AdvanceInput): number {
  const adv = Number(i.totalDriverPayout ?? 0) - managerRepaymentOf(i);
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
