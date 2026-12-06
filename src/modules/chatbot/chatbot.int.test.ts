import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { users } from '@/modules/auth/schema';
import { consents, patients } from '@/modules/patients/schema';
import { createPatient } from '@/modules/patients/service';
import { createAppointment } from '@/modules/scheduling/appointments';
import { appointments, serviceTypes } from '@/modules/scheduling/schema';
import { getConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus } from '@/shared/events/bus';
import { logger } from '@/shared/logger';
import { TEXTS } from './bot';
import {
  ChatError,
  clearIdleFlows,
  CUT_MARK,
  MESSAGE_MAX,
  getConversation,
  getInboxAlerts,
  getPatientSideMessages,
  listConversations,
  receiveMessage,
  releaseConversation,
  replyAsTeam,
  takeConversation,
  type TeamContext,
} from './conversations';
import { DEMO_CHATBOT_SETTINGS, DEMO_FAQ } from './demo-content';
import { createFaqEntry, deleteFaqEntry, listFaqEntries, updateFaqEntry } from './faq';
import { conversationMessages, conversations, handoffs } from './schema';
import { settings as settingsTable } from '@/modules/settings/schema';
import {
  CHATBOT_SETTINGS_KEY,
  getChatbotSettings,
  getEmergencySetupStatus,
  saveChatbotSettings,
} from './settings';

// Monday 2026-12-07, 09:00 in São Paulo. The seed opens Mon–Fri 08–12 and 14–18.
const now = new Date('2026-12-07T12:00:00Z');
const PHONE = '+5500900000001';
const OTHER_PHONE = '+5500900000002';
const system = { type: 'system' as const };

const chatCtx = (at: Date = now) => ({ now: at, config: getConfig(), events: createEventBus() });

async function say(text: string, phone = PHONE, at: Date = now) {
  return receiveMessage({ phone, text, externalId: randomUUID() }, chatCtx(at));
}

async function conversationOf(phone = PHONE) {
  const [row] = await getDb().select().from(conversations).where(eq(conversations.phone, phone));
  return row!;
}

async function activeHandoff(phone = PHONE) {
  const c = await conversationOf(phone);
  const rows = await getDb().select().from(handoffs).where(eq(handoffs.conversationId, c.id));
  return rows.find((h) => h.status !== 'closed') ?? null;
}

/** The first answer of the bot in a conversation ends with the "not an emergency channel" notice. */
const firstAnswer = (...replies: string[]) => [...replies, TEXTS.notEmergencyChannel];

let team: TeamContext;

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  const [doctor] = await getDb().select().from(users).where(eq(users.role, 'staff'));
  team = { actor: { type: 'user', userId: doctor!.id }, now };
});

describe('not an emergency channel (item 6)', () => {
  const samuAndCvv = (text: string) => text.includes('192') && text.includes('188');

  it('the menu always says the channel does not replace emergency care (SAMU 192, CVV 188)', async () => {
    await say('oi');
    const { replies } = await say('menu');
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain(TEXTS.notEmergencyChannel);
    expect(samuAndCvv(TEXTS.notEmergencyChannel)).toBe(true);
  });

  it('the first answer of the bot carries it, whatever it is, and only the first', async () => {
    const first = await say('Qual é o endereço de vocês?');
    expect(first.replies.at(-1)).toBe(TEXTS.notEmergencyChannel);
    expect(first.replies).toContain(DEMO_FAQ[0]!.answer);
    const second = await say('Qual é o endereço de vocês?');
    expect(second.replies).toEqual([DEMO_FAQ[0]!.answer, TEXTS.menuHint]);
  });

  it('also on a first answer that hands the chat to a person', async () => {
    const { replies } = await say('quero falar com uma pessoa');
    expect(replies).toEqual([TEXTS.handoffRequested, TEXTS.notEmergencyChannel]);
  });
});

describe('menu and FAQ', () => {
  it('answers a greeting with the menu, which says it does not answer health questions', async () => {
    const { replies } = await say('Oi');
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain('1. Marcar consulta');
    expect(replies[0]).toContain('5. Falar com uma pessoa');
    expect(replies[0]).toContain('Não respondo perguntas sobre saúde');
  });

  it('answers a frequent question with the approved text only', async () => {
    const { replies } = await say('Qual é o endereço de vocês?');
    expect(replies).toEqual(firstAnswer(DEMO_FAQ[0]!.answer, TEXTS.menuHint));
  });

  it('lists the questions and answers the one picked by number', async () => {
    const list = await say('4');
    expect(list.replies[0]).toContain(`1. ${DEMO_FAQ[0]!.question}`);
    const { replies } = await say('3');
    expect(replies[0]).toBe(DEMO_FAQ[2]!.answer);
  });

  it('follows the FAQ the doctor edits: new, changed, switched off and deleted entries', async () => {
    const entry = await createFaqEntry(
      {
        question: 'Tem acessibilidade?',
        keywords: ['acessibilidade', 'cadeira de rodas'],
        answer: 'Resposta de teste sobre acesso.',
        active: true,
        position: 9,
      },
      system,
    );
    expect((await say('vocês tem acessibilidade?')).replies[0]).toBe(
      'Resposta de teste sobre acesso.',
    );
    await updateFaqEntry(
      entry.id,
      { ...entry, answer: 'Outra resposta de teste.', keywords: entry.keywords },
      system,
    );
    expect((await say('cadeira de rodas')).replies[0]).toBe('Outra resposta de teste.');
    await updateFaqEntry(entry.id, { ...entry, active: false }, system);
    expect((await say('cadeira de rodas')).replies[0]).toBe(TEXTS.notUnderstood);
    await deleteFaqEntry(entry.id, system);
    expect((await listFaqEntries()).map((e) => e.id)).not.toContain(entry.id);
  });
});

describe('emergency (rule 4)', () => {
  it('answers with the fixed text from settings and alerts the team at once', async () => {
    expect(await getInboxAlerts()).toEqual({ waiting: 0, emergencies: 0 });
    const { replies } = await say('Estou com DOR NO PEITO agora');
    expect(replies).toEqual([DEMO_CHATBOT_SETTINGS.emergencyText]);
    expect(replies[0]).toContain('192');
    expect(replies[0]).toContain('188');
    expect((await conversationOf()).state).toBe('waiting_human');
    expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
  });

  it('uses the text the doctor saved, not one from the code', async () => {
    await saveChatbotSettings(
      { ...DEMO_CHATBOT_SETTINGS, emergencyText: 'Texto de urgência de teste: ligue 192.' },
      system,
    );
    expect((await say('falta de ar')).replies).toEqual(['Texto de urgência de teste: ligue 192.']);
  });

  it('still answers and raises the alert while a person has the conversation', async () => {
    await say('oi');
    const c = await conversationOf();
    await takeConversation(c.id, team);
    expect(await getInboxAlerts()).toEqual({ waiting: 0, emergencies: 0 });
    const { replies } = await say('quero morrer');
    expect(replies).toEqual([DEMO_CHATBOT_SETTINGS.emergencyText]);
    expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
    // Taking it again clears the alert.
    await takeConversation(c.id, team);
    expect(await getInboxAlerts()).toEqual({ waiting: 0, emergencies: 0 });
  });

  it('alerts again on every new emergency, even after the team took an earlier one', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const later = new Date(now.getTime() + 2 * 24 * 3_600_000);
    try {
      await say('dor no peito');
      const c = await conversationOf();
      await replyAsTeam(c.id, 'Estamos ligando para você.', { ...team, demoMode: true });
      expect(await getInboxAlerts()).toEqual({ waiting: 0, emergencies: 0 });
      expect((await conversationOf()).state).toBe('human');

      const { replies } = await say('quero morrer', PHONE, later);
      expect(replies).toEqual([DEMO_CHATBOT_SETTINGS.emergencyText]);
      expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
      expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
      expect((await conversationOf()).state).toBe('waiting_human');
      const audits = await getDb()
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'conversation.handoff'), eq(auditLog.entityId, c.id)));
      expect(audits.map((a) => a.metadata)).toEqual([
        { reason: 'emergency' },
        { reason: 'emergency' },
      ]);
      const emergencyLogs = warn.mock.calls.filter(([m]) => String(m).startsWith('chat emergency'));
      expect(emergencyLogs).toHaveLength(2);
      // When the latest one came in, for the inbox.
      expect(c.lastEmergencyAt).toEqual(now);
      expect((await conversationOf()).lastEmergencyAt).toEqual(later);
    } finally {
      warn.mockRestore();
    }
  });

  it('records each emergency even while the earlier one is still waiting', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      await say('dor no peito');
      await say('falta de ar');
      expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
      const c = await conversationOf();
      const audits = await getDb()
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'conversation.handoff'), eq(auditLog.entityId, c.id)));
      expect(audits).toHaveLength(2);
      expect(warn.mock.calls.filter(([m]) => String(m).startsWith('chat emergency'))).toHaveLength(
        2,
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('in a conversation someone took, clears who has it: nobody looks after it until taken again', async () => {
    await say('oi');
    const c = await conversationOf();
    await takeConversation(c.id, team);
    expect((await conversationOf()).takenBy).toBe(team.actor.userId);
    await say('dor no peito');
    expect(await conversationOf()).toMatchObject({ state: 'waiting_human', takenBy: null });
    const [summary] = await listConversations({ actor: system });
    expect(summary).toMatchObject({ id: c.id, takenByName: null, handoffReason: 'emergency' });
    // Taking it again works as usual.
    await takeConversation(c.id, team);
    expect(await conversationOf()).toMatchObject({ state: 'human', takenBy: team.actor.userId });
  });

  it('an overdose of medicines raises the red alert, not a plain clinical hand-off', async () => {
    const { replies } = await say('tomei todos os remédios');
    expect(replies).toEqual([DEMO_CHATBOT_SETTINGS.emergencyText]);
    expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
  });

  it('turns any hand-off in progress into an open emergency, whatever its reason', async () => {
    await say('quero falar com uma pessoa');
    expect(await activeHandoff()).toMatchObject({ reason: 'requested', status: 'open' });
    const c = await conversationOf();
    await takeConversation(c.id, team);
    expect(await activeHandoff()).toMatchObject({ reason: 'requested', status: 'taken' });
    await say('dor no peito');
    expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
  });

  it.each([
    ['bot', async () => {}],
    ['waiting_human', async () => void (await say('5'))],
    [
      'human',
      async () => {
        await say('oi');
        await takeConversation((await conversationOf()).id, team);
      },
    ],
  ])('reopens the hand-off as an emergency from state %s', async (_state, setup) => {
    await setup();
    await say('sangramento');
    expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
  });

  it('matches without accents or case, by the start of the word and with one typo', async () => {
    expect((await say('nao consigo respirar')).replies).toEqual([
      DEMO_CHATBOT_SETTINGS.emergencyText,
    ]);
    // Wider on purpose: a false alarm only calls a person; a missed emergency is worse.
    expect((await say('Vocês atendem urgências?', OTHER_PHONE)).replies).toEqual([
      DEMO_CHATBOT_SETTINGS.emergencyText,
    ]);
    expect((await say('DOR NO PIETO', '+5500900000003')).replies).toEqual([
      DEMO_CHATBOT_SETTINGS.emergencyText,
    ]);
  });
});

describe('not understood and hand-off (rule 5, section 8)', () => {
  it('says it did not understand once, and calls a person the second time in a row', async () => {
    const first = await say('xpto qwerty');
    expect(first.replies[0]).toBe(TEXTS.notUnderstood);
    expect(first.replies[1]).toContain('1. Marcar consulta');
    expect((await conversationOf()).state).toBe('bot');
    expect(await activeHandoff()).toBeNull();

    const second = await say('asdf zxcv');
    expect(second.replies).toEqual([TEXTS.handoffNotUnderstood]);
    expect((await conversationOf()).state).toBe('waiting_human');
    expect(await activeHandoff()).toMatchObject({ reason: 'not_understood', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 0 });

    // While waiting for a person, the bot stays quiet; the message is kept for the team.
    expect((await say('alô?')).replies).toEqual([]);
    const view = await getConversation((await conversationOf()).id, {
      actor: system,
      demoMode: true,
    });
    expect(view!.messages.at(-1)).toMatchObject({ author: 'patient', body: 'alô?' });
  });

  it('only counts misses in a row: an understood message starts over', async () => {
    await say('xpto qwerty');
    await say('oi');
    await say('asdf zxcv');
    expect((await conversationOf()).state).toBe('bot');
  });

  it('a wrong answer inside a flow repeats the question and counts as a miss', async () => {
    await say('1');
    const typeList = await say('9');
    expect(typeList.replies[0]).toBe(TEXTS.notUnderstood);
    expect(typeList.replies[1]).toContain(TEXTS.pickType);
    expect((await say('99')).replies).toEqual([TEXTS.handoffNotUnderstood]);
  });

  it.each(['5', 'quero falar com uma pessoa', 'Atendente, por favor'])(
    'hands over when the patient asks for a person: %s',
    async (text) => {
      expect((await say(text)).replies).toEqual(firstAnswer(TEXTS.handoffRequested));
      expect(await activeHandoff()).toMatchObject({ reason: 'requested' });
    },
  );

  it('the team takes, answers and gives the conversation back to the bot', async () => {
    await say('5');
    const id = (await conversationOf()).id;
    await takeConversation(id, team);
    expect(await conversationOf()).toMatchObject({ state: 'human', takenBy: team.actor.userId });
    expect(await getInboxAlerts()).toEqual({ waiting: 0, emergencies: 0 });
    expect((await say('oi')).replies).toEqual([]);

    await replyAsTeam(id, 'Olá! Aqui é a equipe, como posso ajudar?', { ...team, demoMode: true });
    const side = await getPatientSideMessages(PHONE, { demoMode: true });
    expect(side.at(-1)).toMatchObject({
      from: 'practice',
      byBot: false,
      body: 'Olá! Aqui é a equipe, como posso ajudar?',
    });

    await releaseConversation(id, team);
    expect(await conversationOf()).toMatchObject({ state: 'bot', takenBy: null });
    expect(await activeHandoff()).toBeNull();
    expect((await say('oi')).replies[0]).toContain('1. Marcar consulta');
  });

  it('answering takes a conversation that was waiting', async () => {
    await say('5');
    const id = (await conversationOf()).id;
    await replyAsTeam(id, 'Oi, pode falar.', { ...team, demoMode: true });
    expect(await conversationOf()).toMatchObject({ state: 'human', takenBy: team.actor.userId });
    expect(await activeHandoff()).toMatchObject({ status: 'taken', takenBy: team.actor.userId });
  });

  it('the team may take a conversation the bot is handling', async () => {
    await say('oi');
    await takeConversation((await conversationOf()).id, team);
    expect(await activeHandoff()).toMatchObject({ reason: 'team', status: 'taken' });
  });

  it('refuses free text from the team more than 24 h after the patient last wrote', async () => {
    await say('5');
    const id = (await conversationOf()).id;
    const later = new Date(now.getTime() + 25 * 60 * 60_000);
    await expect(
      replyAsTeam(id, 'Oi?', { ...team, now: later, demoMode: true }),
    ).rejects.toMatchObject({ code: 'window_closed' });
  });

  it('lists waiting conversations first, emergencies on top, with the patients of the number', async () => {
    await createPatient(
      {
        name: 'Paciente Teste',
        phone: OTHER_PHONE,
        email: null,
        cpf: null,
        preferredChannel: 'whatsapp',
      },
      { actor: system, config: getConfig() },
    );
    await say('oi', '+5500900000003');
    await say('5', PHONE);
    await say('sangramento', OTHER_PHONE);
    const list = await listConversations({ actor: system });
    expect(list.map((c) => c.phone)).toEqual([OTHER_PHONE, PHONE, '+5500900000003']);
    expect(list[0]).toMatchObject({ handoffReason: 'emergency', patientNames: ['Paciente Teste'] });
  });
});

describe('never clinical guidance (rule 3)', () => {
  it.each([
    'Posso tomar remédio antes da consulta?',
    'Qual a dose certa?',
    'Estou com febre desde ontem, o que faço?',
    'Quanto custa o exame?',
    'Saiu o resultado, está tudo bem?',
    'Preciso levar meus remédios no dia?',
    'Posso tomar dipirona antes da consulta online?',
    'tô com dores',
    'Quais exames devo fazer?',
  ])('hands "%s" to a person without trying the FAQ', async (text) => {
    const { replies } = await say(text);
    expect(replies).toEqual(firstAnswer(TEXTS.handoffClinical));
    expect(await activeHandoff()).toMatchObject({ reason: 'clinical' });
  });

  it('does not answer an FAQ when the message asks for advice ("perigoso", "grave") beyond its question', async () => {
    const { replies } = await say('É perigoso fazer a consulta online?');
    expect(replies).toEqual(firstAnswer(TEXTS.handoffClinical));
    expect(await activeHandoff()).toMatchObject({ reason: 'clinical' });
  });

  it.each([
    'Posso comer antes da consulta online?',
    'Preciso de jejum para a consulta online?',
    'Posso beber antes da consulta online?',
    'Posso dirigir depois da consulta online?',
  ])('food, drink, fasting or driving before or after goes to a person: "%s"', async (text) => {
    const { replies } = await say(text);
    expect(replies).toEqual(firstAnswer(TEXTS.handoffClinical));
    expect(await activeHandoff()).toMatchObject({ reason: 'clinical' });
  });

  it.each([
    ['Posso pagar com pix?', 3],
    ['Preciso pagar no cartão?', 3],
    ['Posso usar o celular na consulta online?', 4],
  ])('"posso", "preciso" or "devo" alone do not block the FAQ: "%s"', async (text, i) => {
    const { replies } = await say(text);
    expect(replies).toEqual(firstAnswer(DEMO_FAQ[i]!.answer, TEXTS.menuHint));
    expect(await activeHandoff()).toBeNull();
  });

  it('still answers an FAQ whose approved question has the same word', async () => {
    await createFaqEntry(
      {
        question: 'Posso levar acompanhante?',
        keywords: ['acompanhante'],
        answer: 'Resposta de teste sobre acompanhante.',
        active: true,
        position: 9,
      },
      system,
    );
    expect((await say('posso vir com acompanhante?')).replies[0]).toBe(
      'Resposta de teste sobre acompanhante.',
    );
  });

  it('a question nobody approved an answer for is never answered with one', async () => {
    const answers = new Set(DEMO_FAQ.map((f) => f.answer));
    for (const text of ['isso é grave?', 'devo me preocupar?']) {
      const { replies } = await say(text, `+55009000001${text.length}`);
      expect(replies.some((r) => answers.has(r))).toBe(false);
    }
  });

  it('with the bot switched off, everything goes to a person without an automatic answer', async () => {
    await saveChatbotSettings({ ...DEMO_CHATBOT_SETTINGS, enabled: false }, system);
    expect((await say('qual o endereço?')).replies).toEqual([]);
    expect(await activeHandoff()).toMatchObject({ reason: 'bot_off' });
    // The emergency answer does not depend on the switch.
    expect((await say('dor no peito')).replies).toEqual([DEMO_CHATBOT_SETTINGS.emergencyText]);
  });
});

describe('agendar, remarcar, cancelar through the agenda module', () => {
  async function firstType() {
    const [type] = await getDb()
      .select()
      .from(serviceTypes)
      .where(eq(serviceTypes.name, 'Consulta'));
    return type!;
  }

  it('books: type, day, time, name, consent, then the patient link', async () => {
    expect((await say('quero marcar uma consulta')).replies[0]).toContain(TEXTS.pickType);
    expect((await say('1')).replies[0]).toContain(TEXTS.pickDay);
    const times = await say('1');
    expect(times.replies[0]).toContain('Horários livres em segunda, 07/12');
    expect(times.replies[0]).toContain('1. 11:00');
    expect((await say('1')).replies).toEqual([TEXTS.askName]);
    const consent = await say('Paciente Teste');
    expect(consent.replies[0]).toContain('Texto fictício de demonstração');
    const done = await say('SIM');
    expect(done.replies[0]).toMatch(
      /^Pronto! Consulta marcada com Dra\. Marina Exemplo: hoje, às 11:00\. .*\/consulta\/[\w-]+\.[\w-]+$/,
    );
    expect(done.replies[0]).not.toContain('Paciente Teste');

    const [booked] = await getDb()
      .select({ a: appointments, phone: patients.phone, name: patients.name })
      .from(appointments)
      .innerJoin(patients, eq(patients.id, appointments.patientId));
    expect(booked).toMatchObject({ phone: PHONE, name: 'Paciente Teste' });
    expect(booked!.a).toMatchObject({ source: 'public', serviceTypeId: (await firstType()).id });
    expect(await getDb().select().from(consents)).toHaveLength(1);
    expect((await conversationOf()).flow).toBeNull();
  });

  async function atNameStep() {
    await say('1');
    await say('1');
    await say('1');
    expect((await say('1')).replies).toEqual([TEXTS.askName]);
  }

  it.each(['Maria', 'quero saber se é grave?', 'Ana 2', 'Ana @ Souza'])(
    'asks the name again for "%s": two or more words, letters only (item 9)',
    async (name) => {
      await atNameStep();
      const { replies } = await say(name);
      expect(replies[0]).toBe(TEXTS.notUnderstood);
      expect(replies[1]).toBe(TEXTS.askName);
      expect((await conversationOf()).flow).toMatchObject({ step: 'book_name' });
    },
  );

  it('accepts a name with accents, an apostrophe and a hyphen', async () => {
    await atNameStep();
    const { replies } = await say('Maria D\x27Ávila Souza-Lima');
    expect(replies[0]).toContain('Texto fictício de demonstração');
  });

  it('at the name step, a health question still goes to a person', async () => {
    await atNameStep();
    expect((await say('Posso tomar remédio antes?')).replies).toEqual([TEXTS.handoffClinical]);
    expect(await activeHandoff()).toMatchObject({ reason: 'clinical' });
  });

  it('drops a flow left idle for more than 30 minutes (item 9)', async () => {
    await say('1');
    await say('1');
    expect((await conversationOf()).flow).toMatchObject({ step: 'book_day' });
    // Within 30 minutes the step goes on; after that "2" is the menu again (remarcar).
    const later = new Date(now.getTime() + 31 * 60_000);
    expect((await say('2', PHONE, later)).replies).toEqual([TEXTS.noAppointments]);
  });

  it('the daily cleanup erases flows idle for more than 30 minutes, which may hold a name', async () => {
    await atNameStep();
    await say('Paciente Teste');
    await say('oi', OTHER_PHONE);
    await say('1', OTHER_PHONE, new Date(now.getTime() + 30 * 60_000));
    expect(await clearIdleFlows(new Date(now.getTime() + 31 * 60_000))).toBe(1);
    expect((await conversationOf()).flow).toBeNull();
    expect((await conversationOf(OTHER_PHONE)).flow).not.toBeNull();
  });

  it.each(['ok', 's', 'pode', 'quero', 'tá bom'])(
    'takes "%s" as no consent: books nothing and asks again (item 11)',
    async (answer) => {
      await atNameStep();
      await say('Paciente Teste');
      const { replies } = await say(answer);
      expect(replies[0]).toBe(TEXTS.notUnderstood);
      expect(replies[1]).toContain('Responda SIM para concordar');
      expect(await getDb().select().from(appointments)).toHaveLength(0);
      expect(await getDb().select().from(consents)).toHaveLength(0);
    },
  );

  it.each(['Concordo!', 'sim.', 'Sim, concordo'])(
    'takes "%s" as consent (item 11)',
    async (yes) => {
      await atNameStep();
      await say('Paciente Teste');
      expect((await say(yes)).replies[0]).toMatch(/^Pronto! Consulta marcada/);
      expect(await getDb().select().from(consents)).toHaveLength(1);
    },
  );

  it('saying no to the consent books nothing', async () => {
    await say('1');
    await say('1');
    await say('1');
    await say('1');
    await say('Paciente Teste');
    expect((await say('não')).replies).toEqual([TEXTS.gaveUp]);
    expect(await getDb().select().from(appointments)).toHaveLength(0);
  });

  async function bookedFor(phone: string, startsAt: Date) {
    const type = await firstType();
    return createAppointment(
      {
        patient: {
          create: {
            name: 'Paciente Teste',
            phone,
            email: null,
            cpf: null,
            preferredChannel: 'whatsapp',
          },
        },
        serviceTypeId: type.id,
        startsAt,
        source: 'panel',
      },
      { actor: system, now, config: getConfig(), events: createEventBus() },
    );
  }

  // Thursday 10/12 at 14:00 local.
  const thursday = new Date('2026-12-10T17:00:00Z');

  it('cancels an appointment of this number, after a yes', async () => {
    const a = await bookedFor(PHONE, thursday);
    const ask = await say('cancelar');
    expect(ask.replies[0]).toBe(TEXTS.confirmCancel('quinta, 10/12/2026, às 14:00'));
    expect((await say('sim')).replies[0]).toContain('cancelada');
    const [row] = await getDb().select().from(appointments).where(eq(appointments.id, a.id));
    expect(row!.status).toBe('cancelled');
  });

  it('reschedules within the same rules as the link', async () => {
    const a = await bookedFor(PHONE, thursday);
    expect((await say('2')).replies[0]).toContain(TEXTS.pickDay);
    await say('1');
    const done = await say('1');
    expect(done.replies[0]).toMatch(
      /^Pronto! Sua consulta com Dra\. Marina Exemplo foi remarcada para hoje, às 11:00/,
    );
    const [row] = await getDb().select().from(appointments).where(eq(appointments.id, a.id));
    expect(row).toMatchObject({ patientRescheduleCount: 1, status: 'scheduled' });
  });

  it('refuses to cancel after the deadline, like the link does', async () => {
    await bookedFor(PHONE, new Date('2026-12-07T19:00:00Z'));
    const { replies } = await say('3');
    expect(replies[0]).toContain('O prazo para cancelar ou remarcar por aqui já passou');
  });

  it("never shows or changes another number's appointments", async () => {
    await bookedFor(PHONE, thursday);
    expect((await say('3', OTHER_PHONE)).replies).toEqual(firstAnswer(TEXTS.noAppointments));
    expect((await say('2', OTHER_PHONE)).replies).toEqual([TEXTS.noAppointments]);
  });

  it('lists several appointments by date and time only', async () => {
    await bookedFor(PHONE, thursday);
    await bookedFor(PHONE, new Date('2026-12-11T17:00:00Z'));
    const { replies } = await say('3');
    expect(replies[0]).toContain('1. quinta, 10/12/2026, às 14:00');
    expect(replies[0]).toContain('2. sexta, 11/12/2026, às 14:00');
    expect(replies[0]).not.toContain('Paciente');
    expect(replies[0]).not.toContain('Consulta (');
  });
});

describe('a failure never swallows the message (item 4)', () => {
  async function storedPatientMessages() {
    const rows = await getDb()
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.author, 'patient'));
    return rows.map((r) => r.body);
  }

  it('stores the message and calls a person when the bot fails', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    // The FAQ lookup fails: a real database error inside the bot.
    await getDb().execute(sql`ALTER TABLE faq_entries RENAME TO faq_entries_off`);
    try {
      const { replies } = await say('Qual é o endereço de vocês?');
      expect(replies).toEqual(firstAnswer(TEXTS.handoffError));
      // Only the class and code of the error, never its message (section 9).
      expect(error).toHaveBeenCalledWith('chat bot failed: handed to a person', {
        conversationId: (await conversationOf()).id,
        error: 'DrizzleQueryError (42P01)',
      });
    } finally {
      await getDb().execute(sql`ALTER TABLE faq_entries_off RENAME TO faq_entries`);
      error.mockRestore();
    }
    expect(await storedPatientMessages()).toEqual(['Qual é o endereço de vocês?']);
    expect((await conversationOf()).state).toBe('waiting_human');
    expect(await activeHandoff()).toMatchObject({ reason: 'error', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 0 });
  });

  it('finds an emergency past the cut, and keeps a mark and the words around it', async () => {
    const text = `${'conta '.repeat(200)}estou com dor no peito desde cedo. ${'x'.repeat(500)}`;
    expect(text.indexOf('dor no peito')).toBeGreaterThan(MESSAGE_MAX);
    const { replies } = await say(text);
    expect(replies).toEqual([DEMO_CHATBOT_SETTINGS.emergencyText]);
    expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
    const [body] = await storedPatientMessages();
    expect(body!.length).toBeLessThanOrEqual(MESSAGE_MAX);
    // The start of the message, then the mark and why the team was alerted.
    expect(body).toMatch(/^conta conta /);
    expect(body).toContain(`
${CUT_MARK} `);
    expect(body!.slice(body!.indexOf(CUT_MARK))).toContain('estou com dor no peito desde cedo');
  });

  it('cuts without a mark when the emergency is before the cut', async () => {
    const text = `estou com dor no peito ${'conta '.repeat(300)}`;
    await say(text);
    const [body] = await storedPatientMessages();
    expect(body).toBe(text.slice(0, MESSAGE_MAX));
  });

  it('keeps a message too long truncated instead of refusing it', async () => {
    await say('a'.repeat(MESSAGE_MAX + 1));
    const [body] = await storedPatientMessages();
    expect(body).toBe('a'.repeat(MESSAGE_MAX));
  });

  it('in the demo, answers an emergency that carries a real phone, and stores it masked', async () => {
    const { replies } = await say('dor no peito, liga 11 91234-5678 ou a@gmail.com');
    expect(replies).toEqual([DEMO_CHATBOT_SETTINGS.emergencyText]);
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
    const [body] = await storedPatientMessages();
    expect(body).toContain('dor no peito');
    expect(body).not.toMatch(/91234|5678|gmail/);
  });
});

describe('emergency setup (item 3)', () => {
  it('is complete in the demo seed', async () => {
    expect(await getEmergencySetupStatus()).toBe('ok');
  });

  it('is missing with nothing saved: messages go straight to a person', async () => {
    await getDb().delete(settingsTable).where(eq(settingsTable.key, CHATBOT_SETTINGS_KEY));
    expect(await getEmergencySetupStatus()).toBe('missing');
    expect((await say('qual o endereço?')).replies).toEqual([]);
    expect(await activeHandoff()).toMatchObject({ reason: 'bot_off', status: 'open' });
  });

  it('is missing with the keywords cleared', async () => {
    await saveChatbotSettings(
      { enabled: false, emergencyKeywords: [], emergencyText: '', humanKeywords: [] },
      system,
    );
    expect(await getEmergencySetupStatus()).toBe('missing');
  });

  it('is invalid when the saved value no longer validates, which is logged, never silent', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      await getDb()
        .update(settingsTable)
        .set({ value: { ...DEMO_CHATBOT_SETTINGS, humanKeywords: 'remédio' } })
        .where(eq(settingsTable.key, CHATBOT_SETTINGS_KEY));
      expect(await getEmergencySetupStatus()).toBe('invalid');
      // The bot falls back to off (everything to a person), and says so in the log.
      expect((await getChatbotSettings()).enabled).toBe(false);
      expect(warn).toHaveBeenCalledWith('chatbot settings discarded: invalid', {
        issues: ['humanKeywords'],
      });
    } finally {
      warn.mockRestore();
    }
  });
});

describe('WhatsApp on without a usable emergency setup (fails closed)', () => {
  const whatsapp = () => ({
    now,
    config: { ...getConfig(), messagingProvider: 'whatsapp-cloud' as const },
    events: createEventBus(),
  });
  const sayOnWhatsApp = (text: string) =>
    receiveMessage({ phone: PHONE, text, externalId: randomUUID() }, whatsapp());

  it.each([
    [
      'missing',
      async () => {
        await getDb().delete(settingsTable).where(eq(settingsTable.key, CHATBOT_SETTINGS_KEY));
      },
    ],
    [
      'invalid',
      async () => {
        await getDb()
          .update(settingsTable)
          .set({ value: { ...DEMO_CHATBOT_SETTINGS, humanKeywords: 'remédio' } })
          .where(eq(settingsTable.key, CHATBOT_SETTINGS_KEY));
      },
    ],
  ])('setup %s: logs an error and opens the hand-off as an emergency', async (status, setup) => {
    await setup();
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      const { replies } = await sayOnWhatsApp('qual o endereço?');
      // No emergency text exists to send: the patient hears a person was called, and the
      // fixed SAMU 192 / CVV 188 notice.
      expect(replies).toEqual([TEXTS.handoffError, TEXTS.notEmergencyChannel]);
      const c = await conversationOf();
      expect(error).toHaveBeenCalledWith(
        'chat emergency setup unavailable: handed to a person as a possible emergency',
        { conversationId: c.id, status },
      );
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
    expect(await activeHandoff()).toMatchObject({ reason: 'emergency', status: 'open' });
    expect(await getInboxAlerts()).toEqual({ waiting: 1, emergencies: 1 });
    // Not a detected emergency: the time of the latest real one is untouched.
    expect((await conversationOf()).lastEmergencyAt).toBeNull();
  });

  it('without WhatsApp, the same message only goes to a person (bot off)', async () => {
    await getDb().delete(settingsTable).where(eq(settingsTable.key, CHATBOT_SETTINGS_KEY));
    expect((await say('qual o endereço?')).replies).toEqual([]);
    expect(await activeHandoff()).toMatchObject({ reason: 'bot_off', status: 'open' });
  });
});

describe('messages in, safely', () => {
  it('stores and answers the same message id once (repeated webhook event)', async () => {
    const input = { phone: PHONE, text: 'oi', externalId: 'wamid.teste-1' };
    const first = await receiveMessage(input, chatCtx());
    const again = await receiveMessage(input, chatCtx());
    expect(first.duplicate).toBe(false);
    expect(again).toMatchObject({ duplicate: true, replies: [] });
    expect(await getDb().select().from(conversationMessages)).toHaveLength(2);
  });

  it.each([
    ['a real phone number', { phone: '+5511912345678', text: 'oi' }, 'invalid_phone'],
    ['a real phone in the text', { phone: PHONE, text: 'me liga no (11) 91234-5678' }, 'real_data'],
    ['a CPF in the text', { phone: PHONE, text: 'meu cpf é 123.456.789-09' }, 'real_data'],
    ['a real e-mail', { phone: PHONE, text: 'paciente@gmail.com' }, 'real_data'],
    ['an empty message', { phone: PHONE, text: '   ' }, 'invalid_text'],
  ])('refuses %s in the demo and stores nothing', async (_l, input, code) => {
    const error = await receiveMessage({ ...input, externalId: randomUUID() }, chatCtx()).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ChatError);
    expect((error as ChatError).code).toBe(code);
    expect(await getDb().select().from(conversationMessages)).toHaveLength(0);
  });

  it('refuses real contact data in the team answer too', async () => {
    await say('5');
    const id = (await conversationOf()).id;
    await expect(
      replyAsTeam(id, 'Ligue para (11) 91234-5678', { ...team, demoMode: true }),
    ).rejects.toMatchObject({ code: 'real_data' });
  });
});
