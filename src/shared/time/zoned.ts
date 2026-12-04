/**
 * Local time of the practice. The database stores UTC; everything shown to people, and every
 * wall-clock rule (opening hours, CSV dates), is in this zone (CLAUDE.md, section 6).
 * Uses the built-in Temporal API, so the process TZ never matters.
 */
export const APP_TIME_ZONE = 'America/Sao_Paulo';

/** A local calendar date as `YYYY-MM-DD`. */
export type LocalDate = string;

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isLocalDate(value: string): value is LocalDate {
  if (!LOCAL_DATE.test(value)) return false;
  try {
    Temporal.PlainDate.from(value, { overflow: 'reject' });
    return true;
  } catch {
    return false;
  }
}

/** `HH:MM` to minutes since midnight, or null. */
export function parseLocalTime(value: string): number | null {
  const match = LOCAL_TIME.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Minutes since midnight to `HH:MM`. 1440 is shown as `24:00`. */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * The instant at `minutes` after local midnight of `date`. Walks forward through clock gaps
 * (old daylight-saving nights), so it never throws; 1440 means the next local midnight.
 */
export function localToInstant(
  date: LocalDate,
  minutes: number,
  timeZone: string = APP_TIME_ZONE,
): Date {
  const day = Temporal.PlainDate.from(date).add({ days: Math.floor(minutes / 1440) });
  const rest = minutes % 1440;
  const zoned = day.toZonedDateTime({
    timeZone,
    plainTime: { hour: Math.floor(rest / 60), minute: rest % 60 },
  });
  return new Date(zoned.epochMilliseconds);
}

function zoned(instant: Date, timeZone: string): Temporal.ZonedDateTime {
  return Temporal.Instant.fromEpochMilliseconds(instant.getTime()).toZonedDateTimeISO(timeZone);
}

/** Local date of an instant. */
export function toLocalDate(instant: Date, timeZone: string = APP_TIME_ZONE): LocalDate {
  return zoned(instant, timeZone).toPlainDate().toString();
}

/** Local minutes since midnight of an instant. */
export function toLocalMinutes(instant: Date, timeZone: string = APP_TIME_ZONE): number {
  const z = zoned(instant, timeZone);
  return z.hour * 60 + z.minute;
}

/** 0 = Sunday … 6 = Saturday, like `Date.getDay()` and `availability_rules.weekday`. */
export function weekdayOf(date: LocalDate): number {
  return Temporal.PlainDate.from(date).dayOfWeek % 7;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

/** Monday of the week that contains `date`. */
export function startOfWeek(date: LocalDate): LocalDate {
  const d = Temporal.PlainDate.from(date);
  return d.subtract({ days: d.dayOfWeek - 1 }).toString();
}

/** UTC range [start of `from`, start of the day after `to`) for local dates. */
export function localDaysRange(
  from: LocalDate,
  to: LocalDate,
  timeZone: string = APP_TIME_ZONE,
): { start: Date; end: Date } {
  return { start: localToInstant(from, 0, timeZone), end: localToInstant(to, 1440, timeZone) };
}

const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function weekdayName(weekday: number): string {
  return WEEKDAY_NAMES[weekday] ?? '';
}

export function weekdayShort(weekday: number): string {
  return WEEKDAY_SHORT[weekday] ?? '';
}

/** `07/12` */
export function formatDayMonth(date: LocalDate): string {
  const [, month, day] = date.split('-');
  return `${day}/${month}`;
}

/** `07/12/2026` */
export function formatLocalDate(date: LocalDate): string {
  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year}`;
}

/** `segunda, 07/12/2026` */
export function formatLongDate(date: LocalDate): string {
  return `${weekdayName(weekdayOf(date))}, ${formatLocalDate(date)}`;
}

/** Local `HH:MM` of an instant. */
export function formatTime(instant: Date, timeZone: string = APP_TIME_ZONE): string {
  return formatMinutes(toLocalMinutes(instant, timeZone));
}

/** Local `07/12/2026 às 09:00` of an instant. */
export function formatDateTime(instant: Date, timeZone: string = APP_TIME_ZONE): string {
  return `${formatLocalDate(toLocalDate(instant, timeZone))} às ${formatTime(instant, timeZone)}`;
}
