import {
  addDays,
  formatDateTime,
  formatLocalDate,
  formatTime,
  toLocalDate,
  weekdayName,
  weekdayOf,
} from '@/shared/time/zoned';

/**
 * Texts of the messages the practice sends. Discreet by rule (CLAUDE.md, section 3, rule 2):
 * only date, time, the professional's name and a link. Never the patient's name, the service
 * type, a specialty or any clinical hint. Default texts until the doctor approves her own
 * (and, for WhatsApp, until the templates are approved by Meta: `message_templates`, M4).
 */

export const APPOINTMENT_MESSAGE_KINDS = [
  'booking_confirmation',
  'reschedule_notice',
  'cancellation_notice',
  'reminder_day_before',
  'reminder_hours_before',
] as const;
export type AppointmentMessageKind = (typeof APPOINTMENT_MESSAGE_KINDS)[number];

export const REMINDER_KINDS = ['reminder_day_before', 'reminder_hours_before'] as const;

export function isAppointmentMessageKind(value: unknown): value is AppointmentMessageKind {
  return (APPOINTMENT_MESSAGE_KINDS as readonly unknown[]).includes(value);
}

export const WAITLIST_OFFER_TEMPLATE = 'waitlist_offer';

/** What the panel shows for each template, e.g. in the simulated outbox. */
export const TEMPLATE_LABELS: Record<string, string> = {
  booking_confirmation: 'Consulta marcada',
  reschedule_notice: 'Consulta remarcada',
  cancellation_notice: 'Consulta cancelada',
  reminder_day_before: 'Lembrete da véspera',
  reminder_hours_before: 'Lembrete do dia',
  [WAITLIST_OFFER_TEMPLATE]: 'Lista de espera: horário oferecido',
};

/** "hoje, às 14:00", "amanhã (terça, 08/12), às 14:00" or "quarta, 09/12/2026, às 14:00". */
export function describeWhen(startsAt: Date, now: Date): string {
  const day = toLocalDate(startsAt);
  const today = toLocalDate(now);
  const time = formatTime(startsAt);
  const weekday = weekdayName(weekdayOf(day));
  if (day === today) return `hoje, às ${time}`;
  if (day === addDays(today, 1)) return `amanhã (${weekday}, ${formatLocalDate(day)}), às ${time}`;
  return `${weekday}, ${formatLocalDate(day)}, às ${time}`;
}

export interface AppointmentMessageData {
  startsAt: Date;
  professionalName: string;
  /** The patient's secure link (confirm, reschedule, cancel). */
  linkUrl: string;
  /** The public booking page, for the cancellation notice. */
  bookingUrl: string;
  confirmed: boolean;
  now: Date;
}

export function renderAppointmentMessage(
  kind: AppointmentMessageKind,
  data: AppointmentMessageData,
): string {
  const when = describeWhen(data.startsAt, data.now);
  const who = data.professionalName;
  const manage = `Para confirmar, remarcar ou cancelar: ${data.linkUrl}`;
  switch (kind) {
    case 'booking_confirmation':
      return `Consulta marcada com ${who}: ${when}. ${manage}`;
    case 'reschedule_notice':
      return `Sua consulta com ${who} foi remarcada para ${when}. ${manage}`;
    case 'cancellation_notice':
      return `Sua consulta com ${who} de ${when} foi cancelada. Para marcar outro horário: ${data.bookingUrl}`;
    case 'reminder_day_before':
    case 'reminder_hours_before':
      return data.confirmed
        ? `Lembrete: consulta com ${who} ${when}. Presença confirmada. Para remarcar ou cancelar: ${data.linkUrl}`
        : `Lembrete: consulta com ${who} ${when}. Confirme sua presença: ${data.linkUrl}`;
  }
}

export interface WaitlistOfferMessageData {
  startsAt: Date;
  professionalName: string;
  offerUrl: string;
  expiresAt: Date;
  now: Date;
}

export function renderWaitlistOfferMessage(data: WaitlistOfferMessageData): string {
  return (
    `Abriu um horário com ${data.professionalName}: ${describeWhen(data.startsAt, data.now)}. ` +
    `Se quiser ficar com ele, responda pelo link até ${formatDateTime(data.expiresAt)}: ${data.offerUrl}. ` +
    'Depois disso, ele é oferecido à próxima pessoa da lista de espera.'
  );
}
