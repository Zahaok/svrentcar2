import { WeeklyReport } from '../types';
import { num, roundRubles } from './money';

// Формула:
//   Весь общий доход Яндекс подлежит переводу руководителю:
//     Возврат руководителю = общий доход (100%)
//   Чаевые и ЗСД вычитаются из заработка по Яндекс (как и прежде):
//     Чистый доход по Яндекс = общий доход − чаевые − ЗСД
//   (справочная графа «База» = весь общий доход, 100%).
// Примечание: ЗСД удерживается дважды — один раз внутри заработка по Яндекс,
// второй раз как вычет из итоговой выплаты водителя (согласно бизнес-логике).

// Доля водителя по Яндекс фиксирована: 0% — весь общий доход переводится руководителю.
// Настройки (глобальные/индивидуальные) на эту долю НЕ влияют.
export const DEFAULT_YANDEX_SHARE = 0;

export interface YandexBreakdown {
  gross: number;              // общий доход Яндекс
  base: number;               // база водителя = весь общий доход (100%)
  tips: number;               // чаевые по Яндекс (-)
  zsd: number;                // ЗСД (-)
  net: number;                // чистый доход по Яндекс (общий − чаевые − ЗСД)
  managerRepayment: number;   // сумма, подлежащая переводу руководителю (весь общий доход, 100%)
}

// Отчёт (или его часть). user_id сохранён в типе для совместимости вызовов,
// но на долю по Яндекс НЕ влияет: она фиксирована (весь доход — руководителю).
type YandexSource = Partial<Pick<WeeklyReport, 'yandex_gross' | 'yandex_tips' | 'zsd'>> & { user_id?: string | number };

export function getYandexBreakdown(
  report: YandexSource,
  _userId?: string | number | null
): YandexBreakdown {
  const gross = num(report.yandex_gross);
  const tips = num(report.yandex_tips);
  const zsd = num(report.zsd);
  // Фиксированная доля водителя по Яндекс — 0% (см. DEFAULT_YANDEX_SHARE):
  // весь общий доход подлежит переводу руководителю.
  const share = DEFAULT_YANDEX_SHARE;
  const base = roundRubles(gross * share);
  const net = roundRubles(gross - tips - zsd);
  const managerRepayment = roundRubles(gross * (1 - share));
  return { gross, base, tips, zsd, net, managerRepayment };
}
