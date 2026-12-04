import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SCHEDULING_SETTINGS,
  getSchedulingSettings,
  saveSchedulingSettings,
} from '@/modules/settings/scheduling-settings';
import { settings } from '@/modules/settings/schema';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus } from '@/shared/events/bus';
import { cancelAppointment, createAppointment, type AppointmentContext } from './appointments';
import {
  createException,
  createRule,
  createServiceType,
  findFreeSlots,
  getProfessionalId,
} from './availability';
import type { ServiceType } from './schema';

const actor = { type: 'user' as const, userId: '00000000-0000-4000-8000-000000000001' };
const now = new Date('2026-12-01T12:00:00Z');
const calendarConfig = { calendarProvider: 'internal' as const, demoMode: true };
const ctx: AppointmentContext = {
  actor,
  now,
  config: {
    demoMode: true,
    encryptionKey: Buffer.alloc(32, 3).toString('base64'),
    encryptionPreviousKeys: [],
    meetingLinkProvider: 'none',
    staticMeetingUrl: undefined,
  },
  events: createEventBus(),
};

let type: ServiceType;

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  // The seed already creates example types and hours; start from a clean slate here.
  await getDb().execute(
    sql.raw(
      'TRUNCATE availability_rules, availability_exceptions, appointments, service_types CASCADE',
    ),
  );
  type = await createServiceType(
    {
      name: 'Consulta',
      durationMinutes: 60,
      modality: 'in_person',
      priceCents: null,
      showPrice: false,
      active: true,
    },
    actor,
  );
  const professionalId = await getProfessionalId();
  // Monday 08:00–12:00 local.
  await createRule(
    { weekday: 1, startMinute: 480, endMinute: 720, serviceTypeId: null },
    { actor, professionalId },
  );
  await saveSchedulingSettings(
    { minAdvanceMinutes: 0, bufferMinutes: 0, slotStepMinutes: 60 },
    actor,
  );
});

const free = (excludeAppointmentId?: string) =>
  findFreeSlots(
    { serviceType: type, from: '2026-12-07', to: '2026-12-07', now, excludeAppointmentId },
    calendarConfig,
  ).then((slots) => slots.map((s) => s.toISOString()));

describe('findFreeSlots (with the database)', () => {
  it('combines rules, blocks, active appointments and stored settings', async () => {
    const professionalId = await getProfessionalId();
    await createException(
      {
        kind: 'block',
        startsAt: new Date('2026-12-07T14:00:00Z'),
        endsAt: new Date('2026-12-07T15:00:00Z'),
        label: 'Reunião',
        serviceTypeId: null,
      },
      { actor, professionalId },
    );
    const booked = await createAppointment(
      {
        patient: {
          create: {
            name: 'Ana',
            phone: '+5500900000001',
            email: null,
            cpf: null,
            preferredChannel: 'whatsapp',
          },
        },
        serviceTypeId: type.id,
        startsAt: new Date('2026-12-07T12:00:00Z'),
        source: 'panel',
      },
      ctx,
    );

    expect(await free()).toEqual(['2026-12-07T11:00:00.000Z', '2026-12-07T13:00:00.000Z']);
    // Rescheduling: the appointment's own time counts as free.
    expect(await free(booked.id)).toContain('2026-12-07T12:00:00.000Z');
    // Cancelled appointments free their time.
    await cancelAppointment(booked.id, ctx);
    expect(await free()).toContain('2026-12-07T12:00:00.000Z');
  });
});

describe('scheduling settings', () => {
  it('uses safe defaults when nothing is stored, and ignores a broken row', async () => {
    await getDb().delete(settings);
    expect(await getSchedulingSettings()).toEqual(DEFAULT_SCHEDULING_SETTINGS);
    await getDb()
      .insert(settings)
      .values({ key: 'scheduling', value: { bufferMinutes: -5 } });
    expect(await getSchedulingSettings()).toEqual(DEFAULT_SCHEDULING_SETTINGS);
  });

  it('saves a partial change on top of the current values', async () => {
    const saved = await saveSchedulingSettings({ maxReschedules: 1 }, actor);
    expect(saved).toMatchObject({ maxReschedules: 1, slotStepMinutes: 60 });
    expect(await getSchedulingSettings()).toEqual(saved);
  });
});
