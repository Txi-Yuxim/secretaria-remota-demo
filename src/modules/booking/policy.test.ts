import { describe, expect, it } from 'vitest';
import { linkPermissions, startsInsideChangeDeadline } from './policy';

const settings = { cancelDeadlineHours: 24, maxReschedules: 2 };
const startsAt = new Date('2026-12-10T12:00:00Z');
const before = (hours: number) => new Date(startsAt.getTime() - hours * 3600_000);
const subject = (over: Partial<Parameters<typeof linkPermissions>[0]> = {}) => ({
  status: 'scheduled' as const,
  startsAt,
  patientRescheduleCount: 0,
  ...over,
});

describe('linkPermissions', () => {
  it('allows everything well before the deadline', () => {
    const p = linkPermissions(subject(), settings, before(48));
    expect(p).toMatchObject({ confirm: null, cancel: null, reschedule: null, reschedulesLeft: 2 });
    expect(p.deadline).toEqual(before(24));
  });

  it('still allows changes exactly at the deadline, not after', () => {
    expect(linkPermissions(subject(), settings, before(24)).cancel).toBeNull();
    const late = linkPermissions(subject(), settings, new Date(before(24).getTime() + 1));
    expect(late).toMatchObject({
      confirm: null,
      cancel: 'deadline_passed',
      reschedule: 'deadline_passed',
    });
  });

  it('stops rescheduling after the allowed number, but still allows cancelling', () => {
    const p = linkPermissions(subject({ patientRescheduleCount: 2 }), settings, before(48));
    expect(p).toMatchObject({ cancel: null, reschedule: 'reschedule_limit', reschedulesLeft: 0 });
  });

  it('with 0 reschedules allowed, the link never reschedules', () => {
    const p = linkPermissions(subject(), { ...settings, maxReschedules: 0 }, before(48));
    expect(p.reschedule).toBe('reschedule_limit');
  });

  it('a confirmed appointment is not confirmed twice, but can still be changed', () => {
    const p = linkPermissions(subject({ status: 'confirmed' }), settings, before(48));
    expect(p).toMatchObject({ confirm: 'already_confirmed', cancel: null, reschedule: null });
  });

  it.each(['cancelled', 'completed', 'no_show'] as const)('%s allows nothing', (status) => {
    const p = linkPermissions(subject({ status }), settings, before(48));
    expect(p).toMatchObject({ confirm: 'not_open', cancel: 'not_open', reschedule: 'not_open' });
  });

  it('after the start nothing is possible, even with no deadline', () => {
    const p = linkPermissions(subject(), { ...settings, cancelDeadlineHours: 0 }, startsAt);
    expect(p).toMatchObject({ confirm: 'started', cancel: 'started', reschedule: 'started' });
  });
});

describe('startsInsideChangeDeadline', () => {
  it('flags a new time that starts within the deadline, so the page can warn', () => {
    // 24 h deadline: from 2026-12-09 12:00 on, a time at 2026-12-10 12:00 can no longer change.
    expect(startsInsideChangeDeadline(startsAt, settings, before(23))).toBe(true);
    expect(startsInsideChangeDeadline(startsAt, settings, before(24))).toBe(false);
    expect(startsInsideChangeDeadline(startsAt, settings, before(48))).toBe(false);
  });

  it('agrees with linkPermissions once the appointment is moved there', () => {
    for (const hours of [1, 23, 24, 25, 72]) {
      const now = before(hours);
      const inside = startsInsideChangeDeadline(startsAt, settings, now);
      expect(linkPermissions(subject(), settings, now).cancel === 'deadline_passed').toBe(inside);
    }
  });

  it('with no deadline, never warns', () => {
    expect(startsInsideChangeDeadline(startsAt, { cancelDeadlineHours: 0 }, before(1))).toBe(false);
  });
});
