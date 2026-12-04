import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/shared/db/client';
import { DEMO_REPEAT_VIEW_WINDOW_MS, recordViewAudit, type AuditActor } from './audit';
import { auditLog } from './schema';

const at = new Date('2026-12-07T12:00:00Z');
const later = (ms: number) => new Date(at.getTime() + ms);
const entity = '3f0c2a4e-1d2b-4c5a-9e8f-0a1b2c3d4e5f';
const view = (actor: AuditActor, when: Date, entityId = entity) => ({
  actor,
  action: 'appointment.read',
  entityType: 'appointment',
  entityId,
  at: when,
});

async function views() {
  return getDb().select().from(auditLog).where(eq(auditLog.action, 'appointment.read'));
}

const doctor: AuditActor = { type: 'user', userId: '00000000-0000-4000-8000-000000000001' };
const secretary: AuditActor = { type: 'user', userId: '00000000-0000-4000-8000-000000000002' };

describe('recordViewAudit', () => {
  it('in the demo, skips a repeated view of the same record within the window', async () => {
    await recordViewAudit(view(doctor, at), { demoMode: true });
    await recordViewAudit(view(doctor, later(60_000)), { demoMode: true });
    await recordViewAudit(view(doctor, later(DEMO_REPEAT_VIEW_WINDOW_MS - 1)), { demoMode: true });
    expect(await views()).toHaveLength(1);
    // Once the window has passed since the last written entry, the next view is written.
    await recordViewAudit(view(doctor, later(DEMO_REPEAT_VIEW_WINDOW_MS)), { demoMode: true });
    expect(await views()).toHaveLength(2);
  });

  it('in the demo, still writes views by another actor or of another record', async () => {
    await recordViewAudit(view(doctor, at), { demoMode: true });
    await recordViewAudit(view(secretary, at), { demoMode: true });
    await recordViewAudit(view({ type: 'public' }, at), { demoMode: true });
    await recordViewAudit(view(doctor, at, '00000000-0000-4000-8000-0000000000ff'), {
      demoMode: true,
    });
    expect(await views()).toHaveLength(4);
  });

  it('outside the demo, writes every view', async () => {
    for (const ms of [0, 1000, 2000]) {
      await recordViewAudit(view(doctor, later(ms)), { demoMode: false });
    }
    expect(await views()).toHaveLength(3);
  });
});
