import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus } from '@/shared/events/bus';
import { cancelAppointment, createAppointment, type AppointmentContext } from './appointments';
import { createException, getProfessionalId, listServiceTypes } from './availability';
import {
  countBlockConflicts,
  getBlock,
  listBlockConflicts,
  resolveBlockConflicts,
} from './block-conflicts';
import { appointments } from './schema';

const actor = { type: 'user' as const, userId: '00000000-0000-4000-8000-000000000001' };
const ctx: AppointmentContext = {
  actor,
  now: new Date('2026-12-01T12:00:00Z'),
  config: {
    demoMode: true,
    encryptionKey: Buffer.alloc(32, 5).toString('base64'),
    encryptionPreviousKeys: [],
    meetingLinkProvider: 'none',
    staticMeetingUrl: undefined,
  },
  events: createEventBus(),
};

let inside1: string;
let inside2: string;
let outside: string;
let blockId: string;

async function book(startsAt: string, phone: string) {
  const [type] = await listServiceTypes({ activeOnly: true });
  const created = await createAppointment(
    {
      patient: {
        create: {
          name: 'Paciente Exemplo',
          phone,
          email: null,
          cpf: null,
          preferredChannel: 'whatsapp',
        },
      },
      serviceTypeId: type!.id,
      startsAt: new Date(startsAt),
      source: 'panel',
    },
    ctx,
  );
  return created.id;
}

async function statusOf(id: string) {
  const [row] = await getDb().select().from(appointments).where(eq(appointments.id, id));
  return row!.status;
}

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  inside1 = await book('2026-12-07T12:00:00Z', '+5500900000001'); // 09:00 local
  inside2 = await book('2026-12-07T14:00:00Z', '+5500900000002'); // 11:00 local
  outside = await book('2026-12-08T12:00:00Z', '+5500900000003'); // next day
  const block = await createException(
    {
      kind: 'block',
      startsAt: new Date('2026-12-07T03:00:00Z'), // whole local day
      endsAt: new Date('2026-12-08T03:00:00Z'),
      label: 'Congresso',
      serviceTypeId: null,
    },
    { actor, professionalId: await getProfessionalId() },
  );
  blockId = block.id;
});

describe('appointments inside a new block', () => {
  it('are listed and counted, and none is cancelled on its own', async () => {
    const block = (await getBlock(blockId))!;
    const conflicts = await listBlockConflicts(block, { actor });
    expect(conflicts.map((c) => c.id).sort()).toEqual([inside1, inside2].sort());
    expect(await countBlockConflicts([block])).toEqual(new Map([[blockId, 2]]));
    expect(await statusOf(inside1)).toBe('scheduled');
    expect(await statusOf(inside2)).toBe('scheduled');
  });

  it('keeps one and cancels the other, as decided, and audits both', async () => {
    const result = await resolveBlockConflicts(
      blockId,
      new Map([
        [inside1, 'keep'],
        [inside2, 'cancel'],
      ]),
      ctx,
    );
    expect(result).toEqual({ kept: 1, cancelled: 1 });
    expect(await statusOf(inside1)).toBe('scheduled');
    expect(await statusOf(inside2)).toBe('cancelled');
    expect(await statusOf(outside)).toBe('scheduled');

    const rows = await getDb().select().from(auditLog);
    expect(rows.find((r) => r.action === 'appointment.kept_in_block')).toMatchObject({
      entityId: inside1,
      metadata: { blockId },
    });
    expect(rows.find((r) => r.action === 'appointment.cancelled')?.entityId).toBe(inside2);
    // After the decision only the kept one is still inside the block.
    expect(await countBlockConflicts([(await getBlock(blockId))!])).toEqual(
      new Map([[blockId, 1]]),
    );
  });

  it('keeps everything when the team keeps everything', async () => {
    const result = await resolveBlockConflicts(
      blockId,
      new Map([
        [inside1, 'keep'],
        [inside2, 'keep'],
      ]),
      ctx,
    );
    expect(result).toEqual({ kept: 2, cancelled: 0 });
    expect(await statusOf(inside1)).toBe('scheduled');
    expect(await statusOf(inside2)).toBe('scheduled');
  });

  it('refuses to apply anything until every appointment has a decision', async () => {
    await expect(
      resolveBlockConflicts(blockId, new Map([[inside2, 'cancel']]), ctx),
    ).rejects.toMatchObject({ code: 'missing_decision' });
    expect(await statusOf(inside2)).toBe('scheduled');
  });

  it('never cancels an appointment outside the block', async () => {
    await resolveBlockConflicts(
      blockId,
      new Map([
        [inside1, 'keep'],
        [inside2, 'keep'],
        [outside, 'cancel'],
      ]),
      ctx,
    );
    expect(await statusOf(outside)).toBe('scheduled');
  });

  it('skips an appointment cancelled by someone else in the meantime', async () => {
    const decisions = new Map([
      [inside1, 'cancel' as const],
      [inside2, 'keep' as const],
    ]);
    await cancelAppointment(inside1, ctx);
    await expect(resolveBlockConflicts(blockId, decisions, ctx)).resolves.toEqual({
      kept: 1,
      cancelled: 0,
    });
  });
});
