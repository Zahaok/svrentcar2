import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react';

// Календарь выбора диапазона дат: один щелчок — начальная дата, второй — конечная.
// Щелчок по дате раньше выбранной начала пересобирает диапазон с этой даты.
// Повторный щелчок по той же дате фиксирует однодневный диапазон.

const pad2 = (n: number) => String(n).padStart(2, '0');
const toKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fromKey = (key: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
};
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const sameDay = (a: Date, b: Date) => a.getTime() === b.getTime();
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1);

const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export interface DateRange { from: string; to: string } // ISO yyyy-mm-dd

interface Props {
  value: DateRange;
  onChange: (range: DateRange) => void;
}

export default function DateRangePicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const fromDate = fromKey(value.from);
  const [viewMonth, setViewMonth] = useState<Date>(() =>
    new Date((fromDate ?? new Date()).getFullYear(), (fromDate ?? new Date()).getMonth(), 1));

  // При открытии подсвечиваем месяц начала выбранного диапазона
  useEffect(() => {
    if (open && fromDate) {
      setViewMonth(m => (m.getFullYear() === fromDate.getFullYear() && m.getMonth() === fromDate.getMonth()
        ? m : new Date(fromDate.getFullYear(), fromDate.getMonth(), 1)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Клик вне компонента закрывает календарь
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  // Сетка месяца: понедельник — первый столбец
  const buildCells = (): (Date | null)[] => {
    const first = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
    const leading = (first.getDay() + 6) % 7; // дней до понедельника
    const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
    const cells: (Date | null)[] = Array(leading).fill(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), d));
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  };

  const pick = (day: Date) => {
    const f = fromKey(value.from);
    const t = fromKey(value.to);
    if (!f || (f && t)) {
      // Начало нового диапазона (первый щелчок)
      onChange({ from: toKey(day), to: toKey(day) });
      return;
    }
    // Второй щелчок: завершаем диапазон
    if (startOfDay(day) < startOfDay(f)) {
      onChange({ from: toKey(day), to: toKey(f) });
    } else {
      onChange({ from: toKey(f), to: toKey(day) });
    }
    setOpen(false);
  };

  const inRange = (day: Date) => {
    const f = fromKey(value.from);
    const t = fromKey(value.to);
    if (!f || !t) return false;
    const d = startOfDay(day).getTime();
    return d >= startOfDay(f).getTime() && d <= startOfDay(t).getTime();
  };

  const today = startOfDay(new Date());
  const label = (() => {
    const f = fromKey(value.from);
    const t = fromKey(value.to);
    if (!f) return 'Выберите период';
    if (!t || sameDay(f, t)) return `${pad2(f.getDate())}.${pad2(f.getMonth() + 1)}.${f.getFullYear()}`;
    return `${pad2(f.getDate())}.${pad2(f.getMonth() + 1)}.${f.getFullYear()} — ${pad2(t.getDate())}.${pad2(t.getMonth() + 1)}.${t.getFullYear()}`;
  })();

  const cells = buildCells();

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-900 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
        aria-label="Выбрать период"
      >
        <CalendarDays className="h-4 w-4 text-gray-600" />
        {label}
        <ChevronRight className={`h-4 w-4 text-gray-600 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 z-30 mt-2 w-[300px] rounded-xl border border-gray-200 bg-white p-3 shadow-lg">
          {/* Навигация по месяцам */}
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setViewMonth(m => addMonths(m, -1))}
              className="rounded-md p-1 text-gray-600 hover:bg-gray-100"
              aria-label="Предыдущий месяц"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="text-sm font-semibold text-gray-900">
              {MONTH_NAMES[viewMonth.getMonth()]} {viewMonth.getFullYear()}
            </span>
            <button
              type="button"
              onClick={() => setViewMonth(m => addMonths(m, 1))}
              className="rounded-md p-1 text-gray-600 hover:bg-gray-100"
              aria-label="Следующий месяц"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          <div className="grid grid-cols-7 text-center text-xs font-medium text-gray-600">
            {WEEKDAYS.map(w => <div key={w} className="py-1">{w}</div>)}
          </div>

          <div className="grid grid-cols-7">
            {cells.map((day, i) => {
              if (!day) return <div key={i} />;
              const isEdge = (fromKey(value.from) && sameDay(startOfDay(day), startOfDay(fromKey(value.from)!)))
                || (fromKey(value.to) && sameDay(startOfDay(day), startOfDay(fromKey(value.to)!)));
              const between = inRange(day) && !isEdge;
              const isToday = sameDay(day, today);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => pick(day)}
                  className={[
                    'mx-0.5 my-0.5 h-9 rounded-lg text-sm tabular-nums transition-colors',
                    isEdge
                      ? 'bg-blue-600 font-semibold text-white hover:bg-blue-700'
                      : between
                        ? 'bg-blue-100 text-blue-900 hover:bg-blue-200'
                        : 'text-gray-900 hover:bg-gray-100',
                    isToday && !isEdge ? 'ring-1 ring-inset ring-blue-400' : '',
                  ].join(' ')}
                >
                  {day.getDate()}
                </button>
              );
            })}
          </div>

          <p className="mt-2 text-center text-[11px] text-gray-600">
            Первый щелчок — начало периода, второй — конец
          </p>
        </div>
      )}
    </div>
  );
}
