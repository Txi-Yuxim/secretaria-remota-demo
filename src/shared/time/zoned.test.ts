import { describe, expect, it } from 'vitest';
import {
  addDays,
  formatDateTime,
  formatMinutes,
  isLocalDate,
  localDaysRange,
  localToInstant,
  parseLocalTime,
  startOfWeek,
  toLocalDate,
  toLocalMinutes,
  weekdayOf,
} from './zoned';

describe('zoned time helpers (America/Sao_Paulo)', () => {
  it('converts local wall-clock time to UTC and back', () => {
    const instant = localToInstant('2026-12-07', 9 * 60);
    expect(instant.toISOString()).toBe('2026-12-07T12:00:00.000Z');
    expect(toLocalDate(instant)).toBe('2026-12-07');
    expect(toLocalMinutes(instant)).toBe(9 * 60);
    expect(formatDateTime(instant)).toBe('07/12/2026 às 09:00');
  });

  it('treats 1440 minutes as the next local midnight', () => {
    expect(localToInstant('2026-12-07', 1440).toISOString()).toBe('2026-12-08T03:00:00.000Z');
  });

  it('gives the local date of a late-evening instant, not the UTC date', () => {
    expect(toLocalDate(new Date('2026-12-08T02:30:00Z'))).toBe('2026-12-07');
  });

  it('computes the local day range in UTC', () => {
    expect(localDaysRange('2026-12-07', '2026-12-13')).toEqual({
      start: new Date('2026-12-07T03:00:00Z'),
      end: new Date('2026-12-14T03:00:00Z'),
    });
  });

  it('knows weekdays and weeks (Monday first)', () => {
    expect(weekdayOf('2026-12-06')).toBe(0); // Sunday
    expect(weekdayOf('2026-12-07')).toBe(1);
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30');
    expect(startOfWeek('2026-12-09')).toBe('2026-12-07');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('parses and formats HH:MM', () => {
    expect(parseLocalTime('08:30')).toBe(510);
    expect(parseLocalTime('24:00')).toBeNull();
    expect(parseLocalTime('8h')).toBeNull();
    expect(formatMinutes(510)).toBe('08:30');
    expect(formatMinutes(1440)).toBe('24:00');
  });

  it('validates local dates strictly', () => {
    expect(isLocalDate('2026-02-28')).toBe(true);
    expect(isLocalDate('2026-02-30')).toBe(false);
    expect(isLocalDate('07/12/2026')).toBe(false);
  });
});
