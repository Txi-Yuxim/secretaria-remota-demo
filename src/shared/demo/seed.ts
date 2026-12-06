import { count } from 'drizzle-orm';
import { DEMO_USERS } from '@/modules/auth/demo-users';
import { hashPassword } from '@/modules/auth/password';
import { users, type UserRole } from '@/modules/auth/schema';
import { DEMO_CHATBOT_SETTINGS, DEMO_FAQ } from '@/modules/chatbot/demo-content';
import { faqEntries } from '@/modules/chatbot/schema';
import { CHATBOT_SETTINGS_KEY } from '@/modules/chatbot/settings';
import { settings } from '@/modules/settings/schema';
import { availabilityRules, serviceTypes } from '@/modules/scheduling/schema';
import type { AppConfig } from '../config/env';
import { claimDemoDatabase } from '../db/mode';
import type { DbOrTx } from '../db/types';

/** Example agenda: Monday to Friday, 08:00–12:00 and 14:00–18:00 (local time). */
const EXAMPLE_HOURS = [1, 2, 3, 4, 5].flatMap((weekday) => [
  { weekday, startMinute: 8 * 60, endMinute: 12 * 60 },
  { weekday, startMinute: 14 * 60, endMinute: 18 * 60 },
]);

/**
 * Creates (or refreshes) the fictitious demo data. Refuses to run outside DEMO_MODE, and on a
 * database that is not a demo database (`claimDemoDatabase`: marked "production", or unmarked
 * with a user who is not fictitious); an unmarked database is marked "demo".
 */
export async function seedDemo(db: DbOrTx, config: Pick<AppConfig, 'demoMode'>): Promise<void> {
  if (!config.demoMode) {
    throw new Error('The demo seed only runs with DEMO_MODE=true');
  }
  await claimDemoDatabase(db);
  let doctorId: string | undefined;
  for (const role of Object.keys(DEMO_USERS) as UserRole[]) {
    const demoUser = DEMO_USERS[role];
    const passwordHash = await hashPassword(demoUser.password);
    const [row] = await db
      .insert(users)
      .values({ email: demoUser.email, name: demoUser.name, role, passwordHash })
      .onConflictDoUpdate({
        target: users.email,
        set: { name: demoUser.name, role, passwordHash, disabledAt: null, updatedAt: new Date() },
      })
      .returning({ id: users.id });
    if (role === 'owner') doctorId = row!.id;
  }

  // Example service types and opening hours, only on an empty agenda (never duplicated).
  const [types] = await db.select({ n: count() }).from(serviceTypes);
  if (doctorId && types!.n === 0) {
    await db.insert(serviceTypes).values([
      { name: 'Consulta', durationMinutes: 50, modality: 'in_person' },
      { name: 'Consulta online', durationMinutes: 50, modality: 'online' },
    ]);
    await db
      .insert(availabilityRules)
      .values(EXAMPLE_HOURS.map((rule) => ({ ...rule, professionalId: doctorId! })));
  }

  // Fictitious chatbot texts and FAQ, only when none exist yet (an edit in the demo is kept
  // until the next reset).
  await db
    .insert(settings)
    .values({ key: CHATBOT_SETTINGS_KEY, value: DEMO_CHATBOT_SETTINGS })
    .onConflictDoNothing();
  const [faqs] = await db.select({ n: count() }).from(faqEntries);
  if (faqs!.n === 0) await db.insert(faqEntries).values([...DEMO_FAQ]);
}
