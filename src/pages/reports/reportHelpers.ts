import { WeeklyReport } from '../../types';
import { effectiveCardExpenses } from '../../utils/calculations';
import { num } from '../../utils/money';

export const pct = (v: number) => `${Math.round(v * 100)}%`;

export type NumOrEmpty = number | '';

export const toInputValue = (v: NumOrEmpty): string => (v === '' ? '' : String(v));

export const cardExpensesOf = (r: WeeklyReport): number =>
  effectiveCardExpenses(num(r.rent_station_parking_cash), num(r.rent_other_expenses_noncash), r.cardExpenses);

export const fuelCardOf = (r: WeeklyReport): number =>
  num((r as any).fuelCardExpenses ?? (r as any).fuel_card_expenses);
