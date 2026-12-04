import type { Appointment } from './schema';

/**
 * A change to an appointment, handed to the modules that must react inside the same
 * transaction (outbox, CLAUDE.md section 5): reminders and notices, the waiting list.
 * Types only, so those modules can depend on it without depending on the agenda's code.
 */
export type AppointmentChange =
  | { kind: 'created'; appointment: Appointment }
  | { kind: 'rescheduled'; appointment: Appointment; previous: Appointment }
  | { kind: 'cancelled'; appointment: Appointment }
  /** Completed or no-show: nothing more to remind. */
  | { kind: 'closed'; appointment: Appointment };

/** Subject of every job about one appointment, to cancel them together. */
export function appointmentSubject(appointmentId: string): string {
  return `appointment:${appointmentId}`;
}
