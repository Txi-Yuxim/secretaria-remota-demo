import { describe, expect, it } from 'vitest';
import { conversations } from '@/modules/chatbot/schema';
import { patients } from '@/modules/patients/schema';
import { appointments } from '@/modules/scheduling/schema';
import { waitlistEntries } from '@/modules/waitlist/schema';
import { scheduledJobs } from '../jobs/schema';
import { getConfig } from '../config/env';
import { getDb } from '../db/client';
import { localToInstant, toLocalDate, toLocalMinutes } from '../time/zoned';
import { EXAMPLE_CHATS, exampleStarts, seedExampleData } from './example-data';
import { isDemoSafeEmail, isDemoSafePhone } from './guards';
import { seedDemo } from './seed';

const NOW = new Date('2026-12-08T13:00:00Z'); // a Tuesday, 10:00 in São Paulo

async function seedAll(now = NOW) {
  await seedDemo(getDb(), getConfig());
  await seedExampleData(getDb(), getConfig(), now);
}

describe('demo example data', () => {
  it('refuses to run outside demo mode', async () => {
    await seedDemo(getDb(), getConfig());
    await expect(
      seedExampleData(getDb(), { ...getConfig(), demoMode: false }, NOW),
    ).rejects.toThrow(/DEMO_MODE=true/);
    expect(await getDb().select().from(patients)).toEqual([]);
  });

  it('creates only fictitious patients, an upcoming agenda and recent history', async () => {
    await seedAll();
    const rows = await getDb().select().from(patients);
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const row of rows) {
      expect(isDemoSafePhone(row.phone)).toBe(true);
      expect(row.email === null || isDemoSafeEmail(row.email)).toBe(true);
      expect(row.cpfEncrypted).toBeNull();
      expect(row.name).toMatch(/Exemplo$/);
    }

    const agenda = await getDb().select().from(appointments);
    const future = agenda.filter((a) => a.startsAt > NOW);
    expect(future.length).toBe(5);
    expect(future.some((a) => a.status === 'confirmed')).toBe(true);
    expect(future.some((a) => a.status === 'scheduled')).toBe(true);
    expect(future.some((a) => a.modality === 'online' && a.meetingUrl)).toBe(true);
    // Something today, so the panel's "Hoje" is never empty right after a reset.
    expect(future.some((a) => toLocalDate(a.startsAt) === toLocalDate(NOW))).toBe(true);
    const past = agenda.filter((a) => a.startsAt < NOW).map((a) => a.status);
    expect(past.sort()).toEqual(['completed', 'no_show']);

    expect(await getDb().select().from(waitlistEntries)).toHaveLength(1);
    const chats = await getDb().select().from(conversations);
    expect(chats).toHaveLength(EXAMPLE_CHATS.length);
    expect(chats.map((c) => c.state).sort()).toEqual(['bot', 'waiting_human']);
    // The "booked" messages and reminders go through the outbox, like any booking.
    expect((await getDb().select().from(scheduledJobs)).length).toBeGreaterThan(0);
  });

  it('never duplicates anything when run again', async () => {
    await seedAll();
    const before = (await getDb().select().from(appointments)).length;
    await seedAll();
    expect(await getDb().select().from(appointments)).toHaveLength(before);
    expect(await getDb().select().from(patients)).toHaveLength(6);
  });
});

describe('exampleStarts', () => {
  it('starts at least one hour from now, today and tomorrow first, then weekdays only', () => {
    // Saturday 17:30 in São Paulo: 18:00 is too close, no slot is left today.
    const saturday = new Date('2026-12-12T20:30:00Z');
    const starts = exampleStarts(saturday, 8);
    expect(starts).toHaveLength(8);
    expect(starts.every((s) => s.getTime() >= saturday.getTime() + 3_600_000)).toBe(true);
    expect(toLocalDate(starts[0]!)).toBe('2026-12-13'); // Sunday (tomorrow) still counts
    const later = starts.filter((s) => toLocalDate(s) > '2026-12-13');
    expect(later.every((s) => ![0, 6].includes(new Date(toLocalDate(s)).getUTCDay()))).toBe(true);
    expect(starts.every((s) => toLocalMinutes(s) % 60 === 0)).toBe(true);
    expect(starts[0]).toEqual(localToInstant('2026-12-13', 9 * 60));
  });
});
