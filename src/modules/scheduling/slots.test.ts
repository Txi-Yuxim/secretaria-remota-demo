import { describe, expect, it } from 'vitest';
import { computeFreeSlots, openingWindows, type SlotQuery } from './slots';

const MON = 1;
const TUE = 2;

/** 2026-12-07 is a Monday. São Paulo is UTC-3 all year since 2019. */
function query(overrides: Partial<SlotQuery> = {}): SlotQuery {
  return {
    from: '2026-12-07',
    to: '2026-12-07',
    now: new Date('2026-12-01T12:00:00Z'),
    serviceType: { id: 'consulta', durationMinutes: 60 },
    rules: [{ weekday: MON, startMinute: 8 * 60, endMinute: 12 * 60, serviceTypeId: null }],
    exceptions: [],
    busy: [],
    settings: { minAdvanceMinutes: 0, maxAdvanceDays: 60, bufferMinutes: 0, slotStepMinutes: 60 },
    ...overrides,
  };
}

const iso = (dates: Date[]) => dates.map((d) => d.toISOString());

describe('computeFreeSlots: time zone', () => {
  it('reads opening hours as São Paulo wall-clock time and returns UTC instants', () => {
    expect(iso(computeFreeSlots(query()))).toEqual([
      '2026-12-07T11:00:00.000Z',
      '2026-12-07T12:00:00.000Z',
      '2026-12-07T13:00:00.000Z',
      '2026-12-07T14:00:00.000Z',
    ]);
  });

  it('uses the local weekday, even when the UTC date is already the next day', () => {
    // Monday 22:00–23:00 in São Paulo is Tuesday 01:00–02:00 UTC.
    const slots = computeFreeSlots(
      query({
        rules: [{ weekday: MON, startMinute: 22 * 60, endMinute: 23 * 60, serviceTypeId: null }],
      }),
    );
    expect(iso(slots)).toEqual(['2026-12-08T01:00:00.000Z']);
    // The same rule does not open anything on the local Tuesday.
    const tuesday = computeFreeSlots(
      query({
        from: '2026-12-08',
        to: '2026-12-08',
        rules: [{ weekday: MON, startMinute: 22 * 60, endMinute: 23 * 60, serviceTypeId: null }],
      }),
    );
    expect(tuesday).toEqual([]);
  });

  it('follows the historical daylight-saving offset (UTC-2 in December 2018)', () => {
    // 2018-12-03 was a Monday during Brazilian summer time.
    const slots = computeFreeSlots(
      query({ from: '2018-12-03', to: '2018-12-03', now: new Date('2018-11-01T00:00:00Z') }),
    );
    expect(iso(slots)[0]).toBe('2018-12-03T10:00:00.000Z');
  });

  it('does not break on a night without midnight (start of daylight saving, 2018-11-04)', () => {
    // On that Sunday clocks jumped from 00:00 to 01:00; a rule from 00:00 starts at 01:00.
    const slots = computeFreeSlots(
      query({
        from: '2018-11-04',
        to: '2018-11-04',
        now: new Date('2018-10-01T00:00:00Z'),
        rules: [{ weekday: 0, startMinute: 0, endMinute: 3 * 60, serviceTypeId: null }],
      }),
    );
    expect(iso(slots)).toEqual(['2018-11-04T03:00:00.000Z', '2018-11-04T04:00:00.000Z']);
  });

  it('gives the same answer whatever the process time zone is', () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'Asia/Tokyo';
      expect(iso(computeFreeSlots(query()))[0]).toBe('2026-12-07T11:00:00.000Z');
    } finally {
      process.env.TZ = before;
    }
  });
});

describe('computeFreeSlots: busy time and buffer between appointments', () => {
  const booked = { start: new Date('2026-12-07T12:00:00Z'), end: new Date('2026-12-07T13:00:00Z') };

  it('skips slots taken by appointments', () => {
    expect(iso(computeFreeSlots(query({ busy: [booked] })))).toEqual([
      '2026-12-07T11:00:00.000Z',
      '2026-12-07T13:00:00.000Z',
      '2026-12-07T14:00:00.000Z',
    ]);
  });

  it('allows back-to-back appointments when there is no buffer', () => {
    const slots = computeFreeSlots(query({ busy: [booked] }));
    expect(iso(slots)).toContain('2026-12-07T11:00:00.000Z'); // ends exactly when the other starts
  });

  it('keeps the buffer free before and after every appointment', () => {
    const settings = { ...query().settings, bufferMinutes: 10, slotStepMinutes: 15 };
    const slots = computeFreeSlots(query({ busy: [booked], settings }));
    // 08:00–09:00 would end with no gap before 09:00; first slot after is 10:15 (10:00 + 10 min).
    expect(iso(slots)).toEqual([
      '2026-12-07T13:15:00.000Z',
      '2026-12-07T13:30:00.000Z',
      '2026-12-07T13:45:00.000Z',
      '2026-12-07T14:00:00.000Z',
    ]);
  });

  it('offers start times every slotStepMinutes', () => {
    const settings = { ...query().settings, slotStepMinutes: 30 };
    const slots = computeFreeSlots(
      query({
        settings,
        rules: [{ weekday: MON, startMinute: 8 * 60, endMinute: 10 * 60, serviceTypeId: null }],
      }),
    );
    expect(iso(slots)).toEqual([
      '2026-12-07T11:00:00.000Z',
      '2026-12-07T11:30:00.000Z',
      '2026-12-07T12:00:00.000Z',
    ]);
  });

  it('never offers a slot that would run past the end of the opening window', () => {
    const slots = computeFreeSlots(query({ serviceType: { id: 'longa', durationMinutes: 90 } }));
    expect(iso(slots).at(-1)).toBe('2026-12-07T13:00:00.000Z'); // 10:00–11:30 local, fits before 12:00
  });
});

describe('computeFreeSlots: minimum and maximum advance', () => {
  it('hides slots that start sooner than the minimum advance', () => {
    const now = new Date('2026-12-07T10:30:00Z'); // 07:30 local
    const settings = { ...query().settings, minAdvanceMinutes: 120 };
    expect(iso(computeFreeSlots(query({ now, settings })))).toEqual([
      '2026-12-07T13:00:00.000Z', // 10:00 local: first start ≥ 09:30 local on the hour grid
      '2026-12-07T14:00:00.000Z',
    ]);
  });

  it('keeps a slot that starts exactly at the minimum advance', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    const settings = { ...query().settings, minAdvanceMinutes: 120 };
    expect(iso(computeFreeSlots(query({ now, settings })))[0]).toBe('2026-12-07T12:00:00.000Z');
  });

  it('never offers slots in the past', () => {
    const now = new Date('2026-12-07T13:30:00Z');
    expect(iso(computeFreeSlots(query({ now })))).toEqual(['2026-12-07T14:00:00.000Z']);
  });

  it('hides slots beyond the maximum advance', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const settings = { ...query().settings, maxAdvanceDays: 5 };
    expect(computeFreeSlots(query({ now, settings }))).toEqual([]);
  });
});

describe('computeFreeSlots: rules and exceptions', () => {
  it('only uses rules for the requested service type or for any type', () => {
    const rules = [
      { weekday: MON, startMinute: 8 * 60, endMinute: 9 * 60, serviceTypeId: 'outra' },
      { weekday: MON, startMinute: 14 * 60, endMinute: 15 * 60, serviceTypeId: 'consulta' },
    ];
    expect(iso(computeFreeSlots(query({ rules })))).toEqual(['2026-12-07T17:00:00.000Z']);
  });

  it('removes blocked time (vacation, conferences)', () => {
    const exceptions = [
      {
        kind: 'block' as const,
        start: new Date('2026-12-07T11:30:00Z'),
        end: new Date('2026-12-07T13:00:00Z'),
        serviceTypeId: null,
      },
    ];
    expect(iso(computeFreeSlots(query({ exceptions })))).toEqual([
      '2026-12-07T13:00:00.000Z',
      '2026-12-07T14:00:00.000Z',
    ]);
  });

  it('adds extra openings outside the weekly rules', () => {
    const exceptions = [
      {
        kind: 'extra' as const,
        start: new Date('2026-12-08T12:00:00Z'), // Tuesday 09:00 local
        end: new Date('2026-12-08T14:00:00Z'),
        serviceTypeId: null,
      },
    ];
    const slots = computeFreeSlots(query({ from: '2026-12-08', to: '2026-12-08', exceptions }));
    expect(iso(slots)).toEqual(['2026-12-08T12:00:00.000Z', '2026-12-08T13:00:00.000Z']);
  });

  it('merges overlapping rules instead of offering duplicate slots', () => {
    const rules = [
      { weekday: MON, startMinute: 8 * 60, endMinute: 10 * 60, serviceTypeId: null },
      { weekday: MON, startMinute: 9 * 60, endMinute: 11 * 60, serviceTypeId: null },
    ];
    expect(iso(computeFreeSlots(query({ rules })))).toEqual([
      '2026-12-07T11:00:00.000Z',
      '2026-12-07T12:00:00.000Z',
      '2026-12-07T13:00:00.000Z',
    ]);
  });

  it('searches several days', () => {
    const rules = [
      { weekday: MON, startMinute: 8 * 60, endMinute: 9 * 60, serviceTypeId: null },
      { weekday: TUE, startMinute: 8 * 60, endMinute: 9 * 60, serviceTypeId: null },
    ];
    expect(iso(computeFreeSlots(query({ to: '2026-12-14', rules })))).toEqual([
      '2026-12-07T11:00:00.000Z',
      '2026-12-08T11:00:00.000Z',
      '2026-12-14T11:00:00.000Z',
    ]);
  });

  it('openingWindows clips extra openings to the searched days', () => {
    const windows = openingWindows({
      from: '2026-12-07',
      to: '2026-12-07',
      serviceType: { id: 'consulta', durationMinutes: 60 },
      rules: [],
      exceptions: [
        {
          kind: 'extra',
          start: new Date('2026-12-06T12:00:00Z'),
          end: new Date('2026-12-09T12:00:00Z'),
          serviceTypeId: null,
        },
      ],
    });
    expect(windows).toEqual([
      { start: new Date('2026-12-07T03:00:00Z'), end: new Date('2026-12-08T03:00:00Z') },
    ]);
  });
});
