import { describe, expect, it } from 'vitest';
import {
  END_TIME_PATTERN,
  parseExceptionInput,
  parsePriceCents,
  parseRuleInput,
  parseServiceTypeInput,
} from './availability-input';
import { formatMinutes } from '@/shared/time/zoned';

describe('parsePriceCents', () => {
  it.each([
    ['', null],
    ['250', 25000],
    ['250,5', 25050],
    ['R$ 1.250,00', 125000],
  ])('%s → %s', (input, expected) => {
    expect(parsePriceCents(input)).toBe(expected);
  });

  it.each(['abc', '-10', '12,345', '1,2,3'])('rejects %s', (input) => {
    expect(parsePriceCents(input)).toBe('invalid');
  });
});

describe('parseServiceTypeInput', () => {
  const base = { name: 'Consulta', durationMinutes: '50', modality: 'in_person', price: '' };

  it('parses a valid type', () => {
    expect(parseServiceTypeInput({ ...base, active: 'on' })).toEqual({
      ok: true,
      value: {
        name: 'Consulta',
        durationMinutes: 50,
        modality: 'in_person',
        priceCents: null,
        showPrice: false,
        active: true,
      },
    });
  });

  it('refuses bad durations and showing a price that does not exist', () => {
    expect(parseServiceTypeInput({ ...base, durationMinutes: '0' }).ok).toBe(false);
    expect(parseServiceTypeInput({ ...base, durationMinutes: '50.5' }).ok).toBe(false);
    expect(parseServiceTypeInput({ ...base, showPrice: 'on' })).toEqual({
      ok: false,
      error: 'Para exibir o preço, informe o valor.',
    });
  });
});

describe('parseRuleInput', () => {
  it('parses a weekly rule, including a rule until midnight', () => {
    expect(parseRuleInput({ weekday: '1', start: '08:00', end: '12:30' })).toEqual({
      ok: true,
      value: { weekday: 1, startMinute: 480, endMinute: 750, serviceTypeId: null },
    });
    expect(parseRuleInput({ weekday: '5', start: '18:00', end: '24:00' })).toMatchObject({
      ok: true,
      value: { endMinute: 1440 },
    });
  });

  it('refuses an end before the start and unknown weekdays', () => {
    expect(parseRuleInput({ weekday: '1', start: '12:00', end: '08:00' }).ok).toBe(false);
    expect(parseRuleInput({ weekday: '7', start: '08:00', end: '12:00' }).ok).toBe(false);
  });
});

describe('parseExceptionInput', () => {
  it('turns a whole-day block into São Paulo midnight to midnight', () => {
    expect(
      parseExceptionInput({ kind: 'block', startDate: '2027-01-10', endDate: '2027-01-20' }),
    ).toEqual({
      ok: true,
      value: {
        kind: 'block',
        startsAt: new Date('2027-01-10T03:00:00Z'),
        endsAt: new Date('2027-01-21T03:00:00Z'),
        label: null,
        serviceTypeId: null,
      },
    });
  });

  it('reads times as local time', () => {
    const parsed = parseExceptionInput({
      kind: 'extra',
      startDate: '2026-12-12',
      startTime: '09:00',
      endTime: '12:00',
      label: 'Sábado extra',
    });
    expect(parsed).toMatchObject({
      ok: true,
      value: {
        startsAt: new Date('2026-12-12T12:00:00Z'),
        endsAt: new Date('2026-12-12T15:00:00Z'),
        label: 'Sábado extra',
      },
    });
  });

  it('refuses an end before the start', () => {
    expect(
      parseExceptionInput({
        kind: 'block',
        startDate: '2026-12-12',
        startTime: '12:00',
        endTime: '09:00',
      }).ok,
    ).toBe(false);
  });
});

describe('END_TIME_PATTERN (end field of a weekly period)', () => {
  // Same anchoring the browser applies to an HTML pattern.
  const field = new RegExp(`^(?:${END_TIME_PATTERN})$`, 'v');

  it.each(['24:00', '23:59', '12:30', '00:30'])('accepts %s', (value) => {
    expect(field.test(value)).toBe(true);
  });

  it.each(['24:01', '25:00', '9:00', '12h00', ''])('refuses %s', (value) => {
    expect(field.test(value)).toBe(false);
  });

  it('round-trips midnight: 24:00 is saved as 1440 and shown as 24:00 again', () => {
    const parsed = parseRuleInput({ weekday: '5', start: '18:00', end: '24:00' });
    expect(parsed.ok && formatMinutes(parsed.value.endMinute)).toBe('24:00');
  });
});
