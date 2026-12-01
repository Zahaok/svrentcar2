import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDate } from '../utils/calculations';

export interface DateRange {
  start: Date | null;
  end: Date | null;
}

export const emptyRange: DateRange = { start: null, end: null };

// Нормализация: начало не позже конца, время отбрасываем
const norm = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const sameDay = (a: Date | null, b: Date | null) =>
  !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const inRange = (day: Date, r: DateRange) =>
  !!r.start && !!r.end && day >= r.start && day <= r.end;

const WEEKDAYS_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS_RU = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

export function rangeDisplayValue(r: DateRange): string {
  if (!r.start) return '';
  if (!r.end || sameDay(r.start, r.end)) return formatDate(r.start);
  return `${formatDate(r.start)} — ${formatDate(r.end)}`;
}

interface Props {
  value: DateRange;
  onChange: (r: DateRange) => void;
  label?: string;
  placeholder?: string;
}

// Календарь выбора диапазона дат:
//  — первый клик задаёт дату начала, второй — дату конца (если дата раньше начала — диапазон сдвигается);
//  — даты диапазона подсвечиваются в календаре, границы — жирной рамкой;
//  — обе даты отображаются в поле ввода под календарём («03.11.2026 — 09.11.2026»).
export default function DateRangePicker({ value, onChange, label, placeholder = 'Выберите диапазон дат' }: Props) {
  const today = useMemo(() => norm(new Date()), []);
  // Если выбран только день (start === end), считаем диапазон «не завершённым» для подсветки середины
  const normalized: DateRange = useMemo(() => {
    const s = value.start ? norm(value.start) : null;
    const e = value.end ? norm(value.end) : null;
    if (s && e && e < s) return { start: e, end: s };
    return { start: s, end: e };
  }, [value]);

  const pending = !!(normalized.start && !normalized.end);

  const [viewYear, setViewYear] = useState(normalized.start?.getFullYear() ?? today.getFullYear());
  const [viewMonth, setViewMonth] = useState(normalized.start?.getMonth() ?? today.getMonth());

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const offset = (first.getDay() + 6) % 7; // неделя с понедельника
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const arr: (Date | null)[] = Array.from({ length: offset }, () => null);
    for (let d = 1; d <= daysInMonth; d++) arr.push(new Date(viewYear, viewMonth, d));
    while (arr.length % 7 !== 0) arr.push(null);
    return arr;
  }, [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const m = viewMonth + delta;
    setViewMonth(((m % 12) + 12) % 12);
    setViewYear(viewYear + Math.floor(m / 12));
  };

  const handleDayClick = (day: Date) => {
    if (!normalized.start || (normalized.start && normalized.end)) {
      // Начало нового диапазона
      onChange({ start: day, end: null });
    } else if (day < normalized.start) {
      // Дата раньше начала — начинаем диапазон заново с этой даты
      onChange({ start: day, end: null });
    } else {
      onChange({ start: normalized.start, end: day });
    }
  };

  const display = rangeDisplayValue(normalized);

  return (
    <div className="w-full">
      {label && <label className="text-gray-600 text-sm mb-1 block">{label}</label>}

      {/* Поле с отображением обеих выбранных дат */}
      <div className="flex items-center gap-2">
        <div
          className={`flex-1 px-3 py-2 rounded-lg border text-sm min-h-[38px] flex items-center ${
            display ? 'bg-white border-gray-300 text-gray-900' : 'bg-white border-gray-300 text-gray-400'
          }`}
          title={display || placeholder}
        >
          {pending ? (
            <span className="text-gray-500">
              {formatDate(normalized.start!)} — выберите дату окончания…
            </span>
          ) : (
            display || placeholder
          )}
        </div>
        {(normalized.start || normalized.end) && (
          <button
            type="button"
            onClick={() => onChange(emptyRange)}
            className="px-2 py-2 text-xs text-gray-500 hover:text-red-600 bg-gray-50 hover:bg-red-50 border border-gray-200 rounded-lg transition-colors"
            title="Сбросить диапазон"
          >
            Сбросить
          </button>
        )}
      </div>

      {/* Календарь */}
      <div className="mt-2 bg-white border border-gray-200 rounded-xl p-3 select-none">
        <div className="flex items-center justify-between mb-2">
          <button type="button" onClick={() => shiftMonth(-1)}
            className="p-1.5 rounded-lg text-gray-600 hover:bg-gray-100 transition-colors" aria-label="Предыдущий месяц">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="text-sm font-medium text-gray-900">
            {MONTHS_RU[viewMonth]} {viewYear}
          </div>
          <button type="button" onClick={() => shiftMonth(1)}
            className="p-1.5 rounded-lg text-gray-600 hover:bg-gray-100 transition-colors" aria-label="Следующий месяц">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-y-1 text-center">
          {WEEKDAYS_RU.map(w => (
            <div key={w} className="text-[11px] text-gray-500 font-medium py-1">{w}</div>
          ))}
          {cells.map((day, i) => {
            if (!day) return <div key={i} />;
            const isStart = sameDay(day, normalized.start);
            const isEnd = sameDay(day, normalized.end);
            const isEdge = isStart || isEnd;
            const inside = !isEdge && inRange(day, normalized);
            const isToday = sameDay(day, today);
            return (
              <button
                key={i}
                type="button"
                onClick={() => handleDayClick(day)}
                className={[
                  'h-8 mx-auto w-8 text-sm rounded-full transition-colors tabular-nums',
                  inside
                    ? 'bg-amber-100 text-amber-800 rounded-none'
                    : isEdge
                      ? 'bg-amber-500 text-white font-semibold ring-2 ring-amber-500 ring-offset-1'
                      : 'text-gray-800 hover:bg-gray-100',
                  isToday && !isEdge && !inside ? 'border border-amber-400' : '',
                ].join(' ')}
              >
                {day.getDate()}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
