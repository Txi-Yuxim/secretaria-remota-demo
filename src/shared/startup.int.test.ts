import { describe, expect, it, vi } from 'vitest';
import { createUser } from '@/modules/auth/service';
import { DEMO_CHATBOT_SETTINGS } from '@/modules/chatbot/demo-content';
import { CHATBOT_SETTINGS_KEY, saveChatbotSettings } from '@/modules/chatbot/settings';
import { settings } from '@/modules/settings/schema';
import { getDb } from './db/client';
import { seedDemo } from './demo/seed';
import { logger } from './logger';
import { databaseStartupProblems } from './startup';

const email = { demoMode: false, messagingProvider: 'email' } as const;
const system = { type: 'system' } as const;

describe('databaseStartupProblems', () => {
  it('refuses to start outside demo mode while a fictitious user exists', async () => {
    await seedDemo(getDb(), { demoMode: true });
    // The seed also marked the database "demo", which production refuses too (mode.int.test.ts).
    expect(await databaseStartupProblems(email, getDb())).toEqual([
      expect.stringContaining('marcado como demonstração'),
      expect.stringContaining('usuário fictício'),
    ]);
  });

  it('accepts real users outside demo mode', async () => {
    await createUser({ email: 'medica.real@example.org', name: 'R', role: 'owner', password: 'x' });
    expect(await databaseStartupProblems(email, getDb())).toEqual([]);
  });

  it('accepts the fictitious users in demo mode', async () => {
    await seedDemo(getDb(), { demoMode: true });
    expect(
      await databaseStartupProblems({ demoMode: true, messagingProvider: 'demo' }, getDb()),
    ).toEqual([]);
  });
});

describe('emergency setup before WhatsApp (rule 4)', () => {
  const whatsapp = ['whatsapp-cloud', 'whatsapp-manual-link'] as const;

  it.each(whatsapp)('refuses %s while nothing is saved', async (messagingProvider) => {
    expect(await databaseStartupProblems({ demoMode: false, messagingProvider }, getDb())).toEqual([
      expect.stringContaining('urgência'),
    ]);
  });

  it.each([
    ['no emergency keywords', { enabled: false, emergencyText: 'Ligue 192.' }],
    ['keywords but no text', { enabled: false, emergencyKeywords: ['dor no peito'] }],
  ])('refuses WhatsApp with %s saved', async (_l, value) => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      await getDb().insert(settings).values({ key: CHATBOT_SETTINGS_KEY, value });
      expect(
        await databaseStartupProblems(
          { demoMode: false, messagingProvider: 'whatsapp-manual-link' },
          getDb(),
        ),
      ).toEqual([expect.stringContaining('urgência')]);
    } finally {
      warn.mockRestore();
    }
  });

  it('refuses a saved configuration that no longer validates, and logs it (fails closed)', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      await getDb()
        .insert(settings)
        .values({
          key: CHATBOT_SETTINGS_KEY,
          value: { ...DEMO_CHATBOT_SETTINGS, emergencyText: 42 },
        });
      expect(
        await databaseStartupProblems(
          { demoMode: false, messagingProvider: 'whatsapp-cloud' },
          getDb(),
        ),
      ).toEqual([expect.stringContaining('inválida')]);
      expect(warn).toHaveBeenCalledWith('chatbot settings discarded: invalid', {
        issues: ['emergencyText'],
      });
    } finally {
      warn.mockRestore();
    }
  });

  it('starts with WhatsApp once the emergency keywords and text are saved', async () => {
    await saveChatbotSettings({ ...DEMO_CHATBOT_SETTINGS, enabled: false }, system);
    expect(
      await databaseStartupProblems(
        { demoMode: false, messagingProvider: 'whatsapp-cloud' },
        getDb(),
      ),
    ).toEqual([]);
  });

  it('starts without WhatsApp even with nothing saved (the panel shows a notice)', async () => {
    expect(await databaseStartupProblems(email, getDb())).toEqual([]);
  });
});
