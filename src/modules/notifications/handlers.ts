import { eq } from 'drizzle-orm';
import { users } from '@/modules/auth/schema';
import { patientLinkUrl } from '@/modules/booking/tokens';
import { patients } from '@/modules/patients/schema';
import { appointments } from '@/modules/scheduling/schema';
import type { AppConfig } from '@/shared/config/env';
import type { JobHandlers } from '@/shared/jobs/queue';
import { APPOINTMENT_MESSAGE_JOB } from './planner';
import { deliverMessage, pickChannel, type MessagingConfig } from './send';
import {
  isAppointmentMessageKind,
  renderAppointmentMessage,
  type AppointmentMessageKind,
} from './templates';

export type NotificationsConfig = MessagingConfig & Pick<AppConfig, 'sessionSecret' | 'appBaseUrl'>;

/**
 * Whether a planned message still makes sense for the appointment as it is now. A message planned
 * for an older time or state is dropped (the change that made it stale planned its own).
 */
export function stillRelevant(
  kind: AppointmentMessageKind,
  appointment: { status: string; startsAt: Date },
  plannedStartsAt: string,
  now: Date,
): boolean {
  const sameTime = appointment.startsAt.toISOString() === plannedStartsAt;
  const open = appointment.status === 'scheduled' || appointment.status === 'confirmed';
  switch (kind) {
    case 'cancellation_notice':
      return appointment.status === 'cancelled';
    case 'booking_confirmation':
    case 'reschedule_notice':
      return open && sameTime;
    case 'reminder_day_before':
    case 'reminder_hours_before':
      // A reminder that ran late (e.g. the demo clock jumped) is not sent after the start.
      return open && sameTime && appointment.startsAt > now;
  }
}

export function notificationHandlers(config: NotificationsConfig): JobHandlers {
  return {
    async [APPOINTMENT_MESSAGE_JOB](job, { tx, now }) {
      const { appointmentId, kind, startsAt } = job.payload;
      if (typeof appointmentId !== 'string' || typeof startsAt !== 'string') return;
      if (!isAppointmentMessageKind(kind)) return;

      const [row] = await tx
        .select({
          appointment: appointments,
          professionalName: users.name,
          phone: patients.phone,
          email: patients.email,
          preferredChannel: patients.preferredChannel,
        })
        .from(appointments)
        .innerJoin(users, eq(users.id, appointments.professionalId))
        .innerJoin(patients, eq(patients.id, appointments.patientId))
        .where(eq(appointments.id, appointmentId));
      if (!row || !stillRelevant(kind, row.appointment, startsAt, now)) return;

      const a = row.appointment;
      const body = renderAppointmentMessage(kind, {
        startsAt: a.startsAt,
        professionalName: row.professionalName,
        linkUrl: patientLinkUrl(a, config),
        bookingUrl: new URL('/agendar', config.appBaseUrl).toString(),
        confirmed: a.status === 'confirmed',
        now,
      });
      await deliverMessage(
        {
          patientId: a.patientId,
          ...pickChannel(row),
          templateKey: kind,
          body,
          idempotencyKey: job.idempotencyKey,
        },
        { config, now, tx },
      );
    },
  };
}
