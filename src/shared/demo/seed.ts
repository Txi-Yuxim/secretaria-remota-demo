import { DEMO_USERS } from '@/modules/auth/demo-users';
import { hashPassword } from '@/modules/auth/password';
import { users, type UserRole } from '@/modules/auth/schema';
import type { AppConfig } from '../config/env';
import type { DbOrTx } from '../db/types';

/** Creates (or refreshes) the fictitious demo data. Refuses to run outside DEMO_MODE. */
export async function seedDemo(db: DbOrTx, config: Pick<AppConfig, 'demoMode'>): Promise<void> {
  if (!config.demoMode) {
    throw new Error('The demo seed only runs with DEMO_MODE=true');
  }
  for (const role of Object.keys(DEMO_USERS) as UserRole[]) {
    const demoUser = DEMO_USERS[role];
    const passwordHash = await hashPassword(demoUser.password);
    await db
      .insert(users)
      .values({ email: demoUser.email, name: demoUser.name, role, passwordHash })
      .onConflictDoUpdate({
        target: users.email,
        set: { name: demoUser.name, role, passwordHash, disabledAt: null, updatedAt: new Date() },
      });
  }
}
