import { WeeklyReport } from '../types';
import { num, roundRubles } from './money';
import { yandexShare } from './settings';

// Формула:
//   Заработок водителя по Яндекс («база») считается как и прежде — по его доле
//   (по умолчанию 35%, индивидуально можно задать на странице «Пользователи»):
//     База = общий доход × доля водителя
//     Чистый заработок по Яндекс = база − чаевые − ЗСД
//   При этом руководителю переводится ВЕСЬ общий доход Яндекс (100%), а не только остаток:
//     Возврат руководителю = общий доход (100%)
//   Доля водителя при этом продолжает учитываться в его итоговом заработке/авансе.
// Примечание: ЗСД удерживается дважды — один раз внутри заработка по Яндекс,
// второй раз как вычет из итоговой выплаты водителя (согласно бизнес-логике).

// Доля водителя по Яндекс по умолчанию (настраивается, см. utils/settings.ts).
export const DEFAULT_YANDEX_SHARE = 0.35;

export interface YandexBreakdown {
  gross: number;              // общий доход Яндекс
  base: number;               // база водителя = общий доход × доля водителя (по умолчанию 35%)
  tips: number;               // чаевые по Яндекс (-)
  zsd: number;                // ЗСД (-)
  net: number;                // чистый заработок по Яндекс (база − чаевые − ЗСД)
  managerRepayment: number;   // сумма, подлежащая переводу руководителю (весь общий доход, 100%)
}

// Отчёт (или его часть) + необязательный user_id — по нему берутся
// индивидуальные проценты водителя (см. utils/settings.ts).
type YandexSource = Partial<Pick<WeeklyReport, 'yandex_gross' | 'yandex_tips' | 'zsd'>> & { user_id?: string | number };

export function getYandexBreakdown(
  report: YandexSource,
  userId?: string | number | null
): YandexBreakdown {
  const gross = num(report.yandex_gross);
  const tips = num(report.yandex_tips);
  const zsd = num(report.zsd);
  // Доля водителя: индивидуальная (если назначена администратором), иначе глобальная настройка.
  const share = yandexShare(userId ?? report.user_id);
  const base = roundRubles(gross * share);
  const net = roundRubles(base - tips - zsd);
  // Весь общий доход Яндекс подлежит переводу руководителю (100%).
  const managerRepayment = roundRubles(gross);
  return { gross, base, tips, zsd, net, managerRepayment };
}
