import type { ReportAttachment } from '../utils/attachments';

export type Role = 'driver' | 'manager' | 'admin';

// Публичное представление пользователя (без паролей и хэшей) — приходит с бэкенда.
export interface User {
  id: string;
  username: string;
  email: string;
  role: Role;
  must_change_password?: boolean;
  created_at: string;
  last_login_at?: string | null;
  // Индивидуальные проценты заработка водителя (задаёт администратор).
  // undefined / null-поля = «использовать глобальные настройки расчётов».
  rates?: DriverRates | null;
}

// Индивидуальные проценты водителя (см. utils/settings.ts).
// null означает «не задано» (использовать глобальную настройку) — совместимо
// с DTO бэкенда (PublicUser.rates / DriverRatesDto из utils/api.ts).
export interface DriverRates {
  wheelySharePct?: number | null;   // % от чистого заработка Wheely
  yandexSharePct?: number | null;   // % от общего дохода Яндекс
  ownRentSharePct?: number | null;  // % от дохода по личной аренде
}

export interface WeeklyReport {
  id: string;
  user_id: string;
  year: number;
  week_number: number;        // недельный отчёт (period='weekly'); в дневном = 0
  // Дневные отчёты: тот же набор полей и та же логика расчёта, но период — один день.
  period?: ReportPeriod;      // отсутствует у записей, созданных до появления дневных отчётов == 'weekly'
  month?: number;             // 1..12 (только для дневных)
  day?: number;               // 1..31  (только для дневных)
  grnz?: string;              // ГРНЗ (государственный регистрационный знак ТС)
  mileage?: number;           // Пробег ТС за период, км
  car?: string;               // Автомобиль (марка/модель) — для детального просмотра отчёта
  wheely_gross: number;
  wheely_agent_fee: number;   // агентское вознаграждение Wheely (-)
  /** @deprecated Парковка аэропорт Wheely (-). Больше НЕ участвует в расчёте дохода по Wheely;
   *  сохранено только для чтения старых данных (при миграции переносится в вокзальную парковку). */
  wheely_airport_parking?: number;
  wheely_station_parking_cash: number;     // Парковка вокзал — наличные (−): НЕ вычитается из заработка Wheely
  wheely_station_parking_noncash: number;  // Парковка вокзал — безналичные (−): НЕ вычитается из заработка Wheely,
                                           // автоматически подтягивается в «Расходы по расходной карте» (корректировки) и вычитается из выплаты
  sober_driver: number;       // трезвый водитель Wheely (- из заработка, + в компенсации к выплате)
  wheely_tips: number;        // чаевые Wheely (+ к итоговой сумме к выплате)
  yandex_gross: number;
  yandex_tips: number;        // чаевые Яндекс (- из заработка по Яндекс)
  zsd: number;                // ЗСД (- из заработка по Яндекс и из общей выплаты)
  own_rent_gross: number;
  zsd_own_rent?: number;      // ЗСД по собственной аренде (- из выплаты, автоподтягивается в корректировки)
  rent_station_parking_cash: number; // Почасовая аренда: Парковка вокзал — наличные (−). НЕ вычитается из выплаты, автоподтягивается в «Компенсации (+)».
  rent_other_expenses_noncash: number;  // Аренда: Прочие расходы — безналичные (−). Автоподтягивается в «Расходы по расходной карте» и вычитается из выплаты.
  hourly_rent_hours: number;
  compensations: number;
  bonuses: number;            // бонусы Wheely (+ к уже вычтенным 30% водителя, не участвуют в 30/70)
  adjustmentBonuses?: number; // бонусы в корректировках к выплатам (+ к итоговой сумме к выплате)
  fines: number;              // штрафы (- из суммы к выплате)
  zsdPayout: number;          // ЗСД (- из суммы к выплате, корректировки к выплатам)
  cardExpenses?: number;      // Расходы по расходной карте (справочная графа корректировок к выплатам).
                              // Автоподтягивается из безналичных расходов блока «Аренда»; можно переопределить вручную.
  fuelCardExpenses?: number;  // Заправка по расходной карте (справочная графа корректировок к выплатам).
                              // ВНИМАНИЕ: сумма СПРАВОЧНАЯ — НЕ вычитается из общего заработка / суммы к выплате.
  total_driver_payout: number;
  // Аванс (серверный авторасчёт, см. server-php compute_advance / src/utils/advance.ts):
  // Аванс = Итоговый заработок − Сумма, подлежащая возврату (переводу); отрицательная
  // разница -> 0. advanceResetByAdmin — флаг ручного обнуления аванса администратором:
  // при нём аванс сохраняется равным 0 и НЕ перезаписывается авторасчётом.
  advance?: number;
  advanceResetByAdmin?: boolean;
  // true — итог сохранён по актуальным процентам водителя (индивидуальным или глобальным);
  // false/undefined — старые данные, при отображении пересчитываются из полей отчёта.
  rates_applied?: boolean;
  comment?: string;           // комментарий к сумме к выплате (произвольный текст)
  // Вложения к отчёту (рядом с графами расходов и компенсаций): изображения,
  // документы, таблицы, архивы. Хранятся НА СЕРВЕРЕ (таблица report_attachments +
  // файлы на диске, см. server-php/routes/attachments.php); здесь только метаданные.
  // Лимит 1 МБ на файл; большие изображения сжимаются в JPEG «на лету» при загрузке.
  // См. utils/attachments.ts.
  attachments?: ReportAttachment[];
  created_at: string;
  updated_at: string;
}

// Единая «отчётная» сущность: период задаётся либо неделей (year + week_number),
// либо днём (year + month + day). Логика расчёта полностью общая — см. utils/period.ts.
export type ReportPeriod = 'weekly' | 'daily';

export interface ReportEditLog {
  id: string;
  report_id: string;
  changed_by_user_id: string;
  field_name: string;
  old_value: string;
  new_value: string;
  changed_at: string;
}

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
}
