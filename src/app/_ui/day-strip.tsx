import Link from 'next/link';
import {
  addDays,
  formatDayMonth,
  weekdayOf,
  weekdayShort,
  type LocalDate,
} from '@/shared/time/zoned';

/**
 * The days of one screen as links, each with how many free times it has, plus links to the
 * previous and next screens. `href` builds the link for a day (`data`) or a screen (`de`).
 */
export function DayStrip({
  days,
  selected,
  range,
  href,
}: {
  days: Map<LocalDate, number>;
  selected: LocalDate | null;
  range: { from: LocalDate; to: LocalDate; first: LocalDate; last: LocalDate };
  href: (params: { de?: LocalDate; data?: LocalDate }) => string;
}) {
  const dates: LocalDate[] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) dates.push(d);
  const previous = range.from > range.first ? addDays(range.from, -dates.length) : null;
  const next = range.to < range.last ? addDays(range.to, 1) : null;

  return (
    <nav aria-label="Dias" className="flex flex-col gap-3">
      <ul className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {dates.map((date) => {
          const count = days.get(date) ?? 0;
          const label = `${weekdayShort(weekdayOf(date))} ${formatDayMonth(date)}`;
          const base =
            'flex flex-col items-center rounded-lg border px-1 py-2 text-center text-sm leading-tight';
          return (
            <li key={date}>
              {count === 0 ? (
                <span className={`${base} border-dashed border-slate-300 text-slate-600`}>
                  {label}
                  <span className="text-xs">sem horário</span>
                </span>
              ) : (
                <Link
                  href={href({ de: range.from, data: date })}
                  aria-current={date === selected ? 'date' : undefined}
                  className={`${base} border-slate-300 bg-white aria-[current=date]:border-brand-600 aria-[current=date]:bg-brand-50 aria-[current=date]:font-semibold`}
                >
                  {label}
                  <span className="text-xs text-slate-600">
                    {count === 1 ? '1 horário' : `${count} horários`}
                  </span>
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex justify-between text-sm">
        {previous ? (
          <Link
            href={href({ de: previous < range.first ? range.first : previous })}
            className="text-brand-700 underline"
          >
            ← Dias anteriores
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link href={href({ de: next })} className="text-brand-700 underline">
            Próximos dias →
          </Link>
        )}
      </div>
    </nav>
  );
}
