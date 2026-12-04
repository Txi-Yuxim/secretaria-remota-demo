import type { SchedulingSettings } from '@/modules/settings/scheduling-settings';
import type { AppointmentStatus } from '@/modules/scheduling/schema';

/**
 * What a patient may do through the secure link, from the doctor's rules (CLAUDE.md, section 7).
 * Pure, so the page (which buttons to show) and the action (which is allowed) use the same rule.
 *
 * After the deadline the link no longer cancels or reschedules: the patient talks to the
 * practice, and the team can still do it in the panel. No fee is applied here (the fee policy
 * is still an open decision).
 */
export type LinkRefusal =
  'not_open' | 'started' | 'already_confirmed' | 'deadline_passed' | 'reschedule_limit';

export interface LinkPermissions {
  confirm: LinkRefusal | null;
  cancel: LinkRefusal | null;
  reschedule: LinkRefusal | null;
  /** Last moment to cancel or reschedule through the link. */
  deadline: Date;
  reschedulesLeft: number;
}

export interface LinkSubject {
  status: AppointmentStatus;
  startsAt: Date;
  patientRescheduleCount: number;
}

/** Last moment the link may cancel or reschedule an appointment that starts at `startsAt`. */
export function changeDeadline(
  startsAt: Date,
  settings: Pick<SchedulingSettings, 'cancelDeadlineHours'>,
): Date {
  return new Date(startsAt.getTime() - settings.cancelDeadlineHours * 60 * 60 * 1000);
}

/**
 * Whether a time offered for rescheduling is already past its own deadline: once moved there,
 * the link can no longer cancel or reschedule it. The reschedule page warns about these times.
 */
export function startsInsideChangeDeadline(
  startsAt: Date,
  settings: Pick<SchedulingSettings, 'cancelDeadlineHours'>,
  now: Date,
): boolean {
  return now > changeDeadline(startsAt, settings);
}

export function linkPermissions(
  appointment: LinkSubject,
  settings: Pick<SchedulingSettings, 'cancelDeadlineHours' | 'maxReschedules'>,
  now: Date,
): LinkPermissions {
  const deadline = changeDeadline(appointment.startsAt, settings);
  const reschedulesLeft = Math.max(0, settings.maxReschedules - appointment.patientRescheduleCount);
  const open = appointment.status === 'scheduled' || appointment.status === 'confirmed';
  const started = appointment.startsAt <= now;

  const base: LinkRefusal | null = !open ? 'not_open' : started ? 'started' : null;
  const change = base ?? (now > deadline ? 'deadline_passed' : null);
  return {
    confirm: base ?? (appointment.status === 'confirmed' ? 'already_confirmed' : null),
    cancel: change,
    reschedule: change ?? (reschedulesLeft === 0 ? 'reschedule_limit' : null),
    deadline,
    reschedulesLeft,
  };
}
