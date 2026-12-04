import { describe, expect, it } from 'vitest';
import { stillRelevant } from './handlers';
import { reminderTimes } from './planner';
import {
  APPOINTMENT_MESSAGE_KINDS,
  describeWhen,
  renderAppointmentMessage,
  renderWaitlistOfferMessage,
} from './templates';

const now = new Date('2026-12-07T12:00:00Z'); // Monday 09:00 in São Paulo
const data = {
  startsAt: new Date('2026-12-08T17:00:00Z'), // Tuesday 14:00
  professionalName: 'Dra. Marina Exemplo',
  linkUrl: 'https://app.example.com/consulta/abc.def',
  bookingUrl: 'https://app.example.com/agendar',
  confirmed: false,
  now,
};

describe('message texts (rule 2: discreet)', () => {
  it('says when relative to now', () => {
    expect(describeWhen(new Date('2026-12-07T17:00:00Z'), now)).toBe('hoje, às 14:00');
    expect(describeWhen(data.startsAt, now)).toBe('amanhã (terça, 08/12/2026), às 14:00');
    expect(describeWhen(new Date('2026-12-10T17:00:00Z'), now)).toBe(
      'quinta, 10/12/2026, às 14:00',
    );
  });

  it.each(APPOINTMENT_MESSAGE_KINDS)('%s holds only time, professional and a link', (kind) => {
    const text = renderAppointmentMessage(kind, data);
    expect(text).toContain('Dra. Marina Exemplo');
    expect(text).toContain('14:00');
    expect(text).toMatch(/https:\/\/app\.example\.com\/(consulta\/abc\.def|agendar)/);
    // Only the words the templates use: nothing that could hint at a specialty or reason.
    expect(text).not.toMatch(/motivo|exame|tratamento|especialidade|diagn/i);
  });

  it('a reminder asks for confirmation, or says it is confirmed', () => {
    expect(renderAppointmentMessage('reminder_day_before', data)).toBe(
      'Lembrete: consulta com Dra. Marina Exemplo amanhã (terça, 08/12/2026), às 14:00. Confirme sua presença: https://app.example.com/consulta/abc.def',
    );
    expect(
      renderAppointmentMessage('reminder_hours_before', { ...data, confirmed: true }),
    ).toContain('Presença confirmada. Para remarcar ou cancelar:');
  });

  it('the waiting-list offer gives the deadline and the link', () => {
    expect(
      renderWaitlistOfferMessage({
        startsAt: data.startsAt,
        professionalName: data.professionalName,
        offerUrl: 'https://app.example.com/lista-de-espera/x.y',
        expiresAt: new Date('2026-12-07T14:00:00Z'),
        now,
      }),
    ).toBe(
      'Abriu um horário com Dra. Marina Exemplo: amanhã (terça, 08/12/2026), às 14:00. Se quiser ficar com ele, responda pelo link até 07/12/2026 às 11:00: https://app.example.com/lista-de-espera/x.y. Depois disso, ele é oferecido à próxima pessoa da lista de espera.',
    );
  });
});

describe('reminder times', () => {
  it('the day before at the set local hour, and some hours before', () => {
    expect(
      reminderTimes(data.startsAt, { reminderDayBeforeHour: 18, reminderHoursBefore: 3 }),
    ).toEqual({
      reminder_day_before: new Date('2026-12-07T21:00:00Z'),
      reminder_hours_before: new Date('2026-12-08T14:00:00Z'),
    });
  });

  it('for an early-morning appointment, "the day before" is still the previous local day', () => {
    // Tuesday 00:30 local = Tuesday 03:30 UTC.
    const early = new Date('2026-12-08T03:30:00Z');
    expect(
      reminderTimes(early, { reminderDayBeforeHour: 18, reminderHoursBefore: 2 })
        .reminder_day_before,
    ).toEqual(new Date('2026-12-07T21:00:00Z'));
  });
});

describe('stale messages are dropped', () => {
  const planned = data.startsAt.toISOString();
  const open = { status: 'scheduled', startsAt: data.startsAt };

  it('a reminder for an appointment that moved, closed or already started', () => {
    expect(stillRelevant('reminder_day_before', open, planned, now)).toBe(true);
    expect(
      stillRelevant('reminder_day_before', { ...open, startsAt: new Date(0) }, planned, now),
    ).toBe(false);
    expect(
      stillRelevant('reminder_hours_before', { ...open, status: 'cancelled' }, planned, now),
    ).toBe(false);
    expect(stillRelevant('reminder_hours_before', open, planned, data.startsAt)).toBe(false);
  });

  it('a cancellation notice only while the appointment is cancelled', () => {
    expect(
      stillRelevant('cancellation_notice', { ...open, status: 'cancelled' }, planned, now),
    ).toBe(true);
    expect(stillRelevant('cancellation_notice', open, planned, now)).toBe(false);
  });
});
