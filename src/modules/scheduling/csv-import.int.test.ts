import { beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { patients } from '@/modules/patients/schema';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus } from '@/shared/events/bus';
import { createAppointment, type AppointmentContext } from './appointments';
import { createServiceType } from './availability';
import { commitImport, previewImport } from './csv-import';
import { appointments } from './schema';

const actor = { type: 'user' as const, userId: '00000000-0000-4000-8000-000000000001' };
const ctx: AppointmentContext = {
  actor,
  now: new Date('2026-12-01T12:00:00Z'),
  config: {
    demoMode: true,
    encryptionKey: Buffer.alloc(32, 3).toString('base64'),
    encryptionPreviousKeys: [],
    meetingLinkProvider: 'none',
    staticMeetingUrl: undefined,
  },
  events: createEventBus(),
};

let typeId: string;

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  typeId = (
    await createServiceType(
      {
        name: 'Consulta',
        durationMinutes: 60,
        modality: 'in_person',
        priceCents: null,
        showPrice: false,
        active: true,
      },
      actor,
    )
  ).id;
});

const csv = (...lines: string[]) => ['data;hora;paciente;telefone;tipo', ...lines].join('\n');

describe('CSV import', () => {
  it('previews without writing anything but the audit entry', async () => {
    const preview = await previewImport(csv('07/12/2026;09:00;Ana;(00) 90000-0001;Consulta'), ctx);
    expect(preview.valid).toEqual([
      {
        line: 2,
        when: '07/12/2026 às 09:00',
        patientName: 'Ana',
        serviceTypeName: 'Consulta',
        modality: 'in_person',
        newPatient: true,
      },
    ]);
    expect(await getDb().select().from(appointments)).toEqual([]);
    expect(await getDb().select().from(patients)).toEqual([]);
  });

  it('flags lines that clash with appointments already in the agenda', async () => {
    await createAppointment(
      {
        patient: {
          create: {
            name: 'Zé',
            phone: '+5500900000009',
            email: null,
            cpf: null,
            preferredChannel: 'whatsapp',
          },
        },
        serviceTypeId: typeId,
        startsAt: new Date('2026-12-07T12:00:00Z'),
        source: 'panel',
      },
      ctx,
    );
    const preview = await previewImport(csv('07/12/2026;09:30;Ana;(00) 90000-0001;Consulta'), ctx);
    expect(preview.valid).toEqual([]);
    expect(preview.errors).toEqual([
      { line: 2, messages: ['Horário ocupado por uma consulta já marcada (07/12/2026 às 09:00).'] },
    ]);
  });

  it('imports the valid lines, reuses patients by phone and name, and reports the rest', async () => {
    const result = await commitImport(
      csv(
        '07/12/2026;09:00;Ana;(00) 90000-0001;Consulta',
        '08/12/2026;09:00;ana;+55 00 90000-0001;Consulta', // same patient
        '09/12/2026;09:00;Pedro;(00) 90000-0001;Consulta', // same phone, other person
        '10/12/2026;09:00;Caio;(11) 91234-5678;Consulta', // real-looking phone: refused in demo
      ),
      ctx,
    );
    expect(result).toEqual({
      fileError: null,
      imported: 3,
      createdPatients: 2,
      errors: [{ line: 5, messages: [expect.stringMatching(/DDD 00/)] }],
    });
    const rows = await getDb().select().from(appointments);
    expect(rows.every((r) => r.source === 'import')).toBe(true);
    expect((await getDb().select().from(patients)).map((p) => p.name).sort()).toEqual([
      'Ana',
      'Pedro',
    ]);

    const actions = (await getDb().select().from(auditLog)).map((r) => r.action);
    expect(actions).toContain('appointment.import.committed');
    expect(actions.filter((a) => a === 'patient.created')).toHaveLength(2);
  });

  it('re-checks at import time: a slot taken after the preview is reported, nothing half-done', async () => {
    const text = csv('07/12/2026;09:00;Ana;(00) 90000-0001;Consulta');
    expect((await previewImport(text, ctx)).valid).toHaveLength(1);
    await createAppointment(
      {
        patient: {
          create: {
            name: 'Zé',
            phone: '+5500900000009',
            email: null,
            cpf: null,
            preferredChannel: 'whatsapp',
          },
        },
        serviceTypeId: typeId,
        startsAt: new Date('2026-12-07T12:30:00Z'),
        source: 'panel',
      },
      ctx,
    );
    const result = await commitImport(text, ctx);
    expect(result.imported).toBe(0);
    expect(result.errors[0]!.messages[0]).toMatch(/ocupado/);
    expect((await getDb().select().from(patients)).map((p) => p.name)).toEqual(['Zé']);
  });
});
