import { describe, expect, it } from 'vitest';
import { DAYS_PER_PAGE, visibleDays } from './service';

// 2026-12-04 09:00 in São Paulo.
const now = new Date('2026-12-04T12:00:00Z');

describe('visibleDays', () => {
  it('starts today and shows one screen of days', () => {
    expect(visibleDays(null, now, { maxAdvanceDays: 60 })).toEqual({
      from: '2026-12-04',
      to: '2026-12-17',
      first: '2026-12-04',
      last: '2027-02-02',
    });
    expect(DAYS_PER_PAGE).toBe(14);
  });

  it('never goes before today nor past the maximum advance', () => {
    expect(visibleDays('2026-01-01', now, { maxAdvanceDays: 60 }).from).toBe('2026-12-04');
    const far = visibleDays('2030-01-01', now, { maxAdvanceDays: 60 });
    expect(far).toMatchObject({ from: '2027-02-02', to: '2027-02-02' });
    expect(visibleDays('2026-12-01', now, { maxAdvanceDays: 5 })).toMatchObject({
      from: '2026-12-04',
      to: '2026-12-09',
    });
  });

  it('ignores a malformed date', () => {
    expect(visibleDays('2026-13-45', now, { maxAdvanceDays: 60 }).from).toBe('2026-12-04');
    expect(visibleDays('<script>', now, { maxAdvanceDays: 60 }).from).toBe('2026-12-04');
  });
});
