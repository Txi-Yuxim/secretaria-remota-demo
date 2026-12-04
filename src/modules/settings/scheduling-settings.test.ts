import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCHEDULING_SETTINGS,
  parseSchedulingSettingsForm,
  SCHEDULING_SETTING_FIELDS,
} from './scheduling-settings';

const valid = {
  minAdvanceMinutes: '60',
  maxAdvanceDays: '30',
  bufferMinutes: '0',
  slotStepMinutes: '15',
  cancelDeadlineHours: '12',
  maxReschedules: '1',
  reminderDayBeforeHour: '19',
  reminderHoursBefore: '2',
  waitlistOfferMinutes: '60',
};

describe('scheduling settings form', () => {
  it('has a field for every rule', () => {
    expect(SCHEDULING_SETTING_FIELDS.map((f) => f.key).sort()).toEqual(
      Object.keys(DEFAULT_SCHEDULING_SETTINGS).sort(),
    );
  });

  it.each(['reminderDayBeforeHour', 'reminderHoursBefore'])(
    '%s says a change only applies to appointments booked or moved after it',
    (key) => {
      const field = SCHEDULING_SETTING_FIELDS.find((f) => f.key === key)!;
      expect(field.hint).toContain('Vale para consultas marcadas ou remarcadas depois da mudança');
      expect(field.hint).toContain('os lembretes já programados não mudam');
    },
  );

  it('reads whole numbers within the limits', () => {
    expect(parseSchedulingSettingsForm(valid)).toEqual({
      ok: true,
      value: {
        minAdvanceMinutes: 60,
        maxAdvanceDays: 30,
        bufferMinutes: 0,
        slotStepMinutes: 15,
        cancelDeadlineHours: 12,
        maxReschedules: 1,
        reminderDayBeforeHour: 19,
        reminderHoursBefore: 2,
        waitlistOfferMinutes: 60,
      },
    });
  });

  it.each([
    ['maxAdvanceDays', '0', 'Antecedência máxima para marcar: use um número inteiro de 1 a 365'],
    ['slotStepMinutes', '2', 'Horários oferecidos a cada: use um número inteiro de 5 a 240'],
    [
      'maxReschedules',
      '11',
      'Remarcações permitidas pelo paciente: use um número inteiro de 0 a 10',
    ],
    ['bufferMinutes', '-5', 'Intervalo entre consultas'],
    ['cancelDeadlineHours', '1.5', 'Prazo para cancelar ou remarcar sem custo'],
    ['minAdvanceMinutes', '', 'Antecedência mínima para marcar'],
    ['minAdvanceMinutes', 'abc', 'Antecedência mínima para marcar'],
    ['reminderDayBeforeHour', '24', 'Lembrete da véspera, às: use um número inteiro de 0 a 23'],
    ['reminderHoursBefore', '0', 'Segundo lembrete, antes da consulta'],
    ['waitlistOfferMinutes', '10', 'Prazo para aceitar um horário da lista de espera'],
  ])('refuses %s = %j with a clear message', (key, value, message) => {
    const result = parseSchedulingSettingsForm({ ...valid, [key]: value });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(message);
  });
});
