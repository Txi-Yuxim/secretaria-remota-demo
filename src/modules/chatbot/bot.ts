import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { users } from '@/modules/auth/schema';
import { linkPermissions, type LinkRefusal } from '@/modules/booking/policy';
import {
  applyPatientAction,
  BOOKING_ERROR_MESSAGES,
  bookAppointment,
  BookingError,
  freeSlotsByDay,
  linkUrlFor,
  listPublicServiceTypes,
  visibleDays,
  type BookingContext,
} from '@/modules/booking/service';
import { patientLinkUrl } from '@/modules/booking/tokens';
import { describeWhen } from '@/modules/notifications/templates';
import { currentBookingConsent } from '@/modules/patients/consent';
import { patients } from '@/modules/patients/schema';
import { getProfessionalId } from '@/modules/scheduling/availability';
import { appointments } from '@/modules/scheduling/schema';
import { getSchedulingSettings } from '@/modules/settings/scheduling-settings';
import type { AppConfig } from '@/shared/config/env';
import type { DbOrTx } from '@/shared/db/types';
import type { EventBus } from '@/shared/events/bus';
import {
  formatDayMonth,
  formatTime,
  weekdayName,
  weekdayOf,
  type LocalDate,
} from '@/shared/time/zoned';
import { listFaqEntries, matchFaq } from './faq';
import type { HandoffReason } from './schema';
import type { ChatbotSettings } from './settings';
import {
  choiceNumber,
  containsKeyword,
  isConsent,
  isNo,
  isYes,
  matchedKeywords,
  matchesAny,
  matchesEmergency,
  normalizeText,
} from './text';

/**
 * The chatbot (CLAUDE.md, rules 3 to 5 and section 8): a menu and keywords, no generative AI.
 * Everything it says is one of three things: its own fixed menu and flow texts (which never
 * talk about health), an FAQ answer the doctor approved, or the emergency text from settings.
 * A question about health never reaches the FAQ: it goes to a person.
 *
 * Order, for every message: emergency keywords (always, even while a person has the chat);
 * then, only while the bot has the chat: words that go straight to a person, "menu" and
 * "falar com uma pessoa", the current flow step, the menu numbers, the agendar/remarcar/cancelar
 * words, the FAQ. Anything else is not understood; twice in a row hands the chat to a person.
 */

export type ChatConfig = BookingContext['config'] & Pick<AppConfig, 'appBaseUrl'>;

export interface BotContext {
  tx: DbOrTx;
  /** The WhatsApp number (E.164). On WhatsApp it is proven by the platform itself. */
  phone: string;
  now: Date;
  config: ChatConfig;
  settings: ChatbotSettings;
  /** Deferred: events go out after the conversation's transaction commits. */
  events: EventBus;
}

export interface BotState {
  /** Only `bot` gets automatic answers (besides the emergency text). */
  state: 'bot' | 'waiting_human' | 'human';
  flow: unknown;
  missCount: number;
  /** The patient's last message before this one: a flow idle for too long is dropped. */
  lastInboundAt: Date | null;
}

/** A flow left without an answer this long is dropped: the next message starts over. */
export const FLOW_IDLE_MS = 30 * 60_000;

/** Whether a flow stopped this long ago no longer holds (the patient may not remember it). */
export function flowIsIdle(lastInboundAt: Date | null, now: Date): boolean {
  return !lastInboundAt || now.getTime() - lastInboundAt.getTime() > FLOW_IDLE_MS;
}

/** One word of a name: letters, maybe joined by an apostrophe or a hyphen (D'Ávila, Souza-Lima). */
const NAME_WORD = /^\p{L}+(?:['’-]\p{L}+)*$/u;

/** A name: two or more words of letters only (no digits, no question, no other data). */
export function isPersonName(name: string): boolean {
  const words = name.split(' ');
  return words.length >= 2 && words.every((w) => NAME_WORD.test(w));
}

export interface BotOutcome {
  replies: string[];
  flow: Flow | null;
  missCount: number;
  /** Hand the conversation to a person, for this reason. */
  handoff: HandoffReason | null;
}

/** Messages in a row the bot did not understand before it calls a person (section 8). */
export const MAX_MISSES = 2;

/** How many days and times one message lists. */
const DAYS_SHOWN = 6;
const TIMES_SHOWN = 12;
/** Open appointments listed for remarcar or cancelar. */
const APPOINTMENTS_SHOWN = 5;

const MENU_WORDS = ['menu', 'inicio', 'voltar', 'oi', 'ola', 'bom dia', 'boa tarde', 'boa noite'];
const HUMAN_WORDS = [
  'atendente',
  'humano',
  'pessoa',
  'secretaria',
  'falar com alguem',
  'falar com a medica',
  'falar com a doutora',
];
const RESCHEDULE_WORDS = ['remarcar', 'reagendar', 'trocar horario', 'mudar horario'];
const CANCEL_WORDS = ['cancelar', 'desmarcar'];
const BOOK_WORDS = ['marcar', 'agendar', 'agendamento', 'nova consulta'];

// --- Fixed texts -------------------------------------------------------------------------

const NOT_EMERGENCY_CHANNEL =
  'Este canal não substitui atendimento de emergência. Em uma emergência, ligue para o SAMU (192). ' +
  'Se precisar conversar com alguém agora, ligue para o CVV (188).';

export const TEXTS = {
  menu: (who: string) =>
    `Olá! Este é o atendimento automático do consultório de ${who}. Responda com o número:\n` +
    '1. Marcar consulta\n2. Remarcar consulta\n3. Cancelar consulta\n4. Dúvidas frequentes\n' +
    '5. Falar com uma pessoa\n\n' +
    'Não respondo perguntas sobre saúde: para isso, peça para falar com uma pessoa.\n\n' +
    NOT_EMERGENCY_CHANNEL,
  /** In the menu and in the bot's first answer of each conversation (rule 4). */
  notEmergencyChannel: NOT_EMERGENCY_CHANNEL,
  notUnderstood: 'Desculpe, não entendi.',
  menuHint: 'Digite MENU para ver as opções.',
  handoffRequested:
    'Certo, chamei uma pessoa da equipe. Assim que possível, alguém responde por aqui.',
  handoffNotUnderstood:
    'Não consegui entender. Chamei uma pessoa da equipe, que vai responder por aqui assim que possível.',
  handoffError:
    'Não consegui responder agora. Chamei uma pessoa da equipe, que vai responder por aqui assim que possível.',
  handoffClinical:
    'Essa pergunta precisa ser respondida por uma pessoa da equipe, não pelo atendimento automático. ' +
    'Já avisei; aguarde a resposta por aqui.',
  faqMenu: 'Dúvidas frequentes. Responda com o número:',
  faqEmpty: 'Ainda não há dúvidas frequentes cadastradas. Digite 5 para falar com uma pessoa.',
  bookClosed:
    'O agendamento por aqui ainda não está disponível. Digite 5 para falar com uma pessoa.',
  pickType: 'Qual tipo de consulta? Responda com o número:',
  pickDay: 'Escolha o dia. Responda com o número:',
  pickTime: (day: string) => `Horários livres em ${day}. Responda com o número:`,
  noDays: (url: string) =>
    `Não encontrei horários livres nos próximos dias. Veja outras datas em ${url} ou digite 5 para falar com uma pessoa.`,
  moreDays: (url: string) => `Outros dias: ${url}`,
  askName: 'Qual o nome completo de quem vai ser atendido?',
  badName: 'Digite o nome completo (só o nome, sem outros dados).',
  consent: (text: string, when: string) =>
    `Antes de marcar (${when}), leia: ${text}\n\nResponda SIM para concordar e marcar, ou NÃO para desistir.`,
  gaveUp: 'Tudo bem, não marquei nada. Digite MENU para ver as opções.',
  booked: (who: string, when: string, url: string) =>
    `Pronto! Consulta marcada com ${who}: ${when}. Para confirmar, remarcar ou cancelar: ${url}`,
  slotGone: 'Esse horário acabou de ser ocupado.',
  noAppointments:
    'Não encontrei consulta marcada para este número. Digite 1 para marcar ou 5 para falar com uma pessoa.',
  pickAppointment: (verb: string) => `Qual consulta você quer ${verb}? Responda com o número:`,
  confirmCancel: (when: string) =>
    `Cancelar a consulta de ${when}? Responda SIM para cancelar ou NÃO para manter.`,
  keptAppointment: 'Certo, a consulta continua marcada. Digite MENU para ver as opções.',
  cancelled: (when: string) =>
    `Consulta de ${when} cancelada. Para marcar outra, digite 1. Para ver as opções, MENU.`,
  rescheduled: (who: string, when: string, url: string) =>
    `Pronto! Sua consulta com ${who} foi remarcada para ${when}. Para confirmar, remarcar ou cancelar: ${url}`,
  talkToPerson: 'Digite 5 para falar com uma pessoa.',
} as const;

// --- Flow state (kept in conversations.flow) -----------------------------------------------

const isoList = z.array(z.iso.datetime()).max(TIMES_SHOWN);
const dayList = z.array(z.iso.date()).max(DAYS_SHOWN);
const uuidList = z.array(z.uuid()).max(30);

const flowSchema = z.discriminatedUnion('step', [
  z.object({ step: z.literal('faq'), faqIds: uuidList }),
  z.object({ step: z.literal('book_type'), typeIds: uuidList }),
  z.object({ step: z.literal('book_day'), typeId: z.uuid(), days: dayList }),
  z.object({ step: z.literal('book_time'), typeId: z.uuid(), day: z.iso.date(), times: isoList }),
  z.object({ step: z.literal('book_name'), typeId: z.uuid(), startsAt: z.iso.datetime() }),
  z.object({
    step: z.literal('book_consent'),
    typeId: z.uuid(),
    startsAt: z.iso.datetime(),
    name: z.string().max(240),
  }),
  z.object({
    step: z.literal('change_pick'),
    action: z.enum(['reschedule', 'cancel']),
    appointmentIds: uuidList,
  }),
  z.object({ step: z.literal('cancel_confirm'), appointmentId: z.uuid() }),
  z.object({ step: z.literal('resched_day'), appointmentId: z.uuid(), days: dayList }),
  z.object({
    step: z.literal('resched_time'),
    appointmentId: z.uuid(),
    day: z.iso.date(),
    times: isoList,
  }),
]);
export type Flow = z.infer<typeof flowSchema>;

/** The stored flow, or null when there is none or it no longer parses. */
export function readFlow(value: unknown): Flow | null {
  const parsed = flowSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// --- Helpers -------------------------------------------------------------------------------

function numbered(lines: readonly string[]): string {
  return lines.map((line, i) => `${i + 1}. ${line}`).join('\n');
}

/** The item a menu number picks, or null. */
function pick<T>(text: string, items: readonly T[]): T | null {
  const n = choiceNumber(text);
  return n !== null && n >= 1 && n <= items.length ? items[n - 1]! : null;
}

function dayLabel(day: LocalDate): string {
  return `${weekdayName(weekdayOf(day))}, ${formatDayMonth(day)}`;
}

function bookingCtx(ctx: BotContext): BookingContext {
  return { now: ctx.now, config: ctx.config, events: ctx.events };
}

function bookingUrl(ctx: BotContext): string {
  return new URL('/agendar', ctx.config.appBaseUrl).toString();
}

async function professionalName(ctx: BotContext): Promise<string> {
  const id = await getProfessionalId(ctx.tx);
  const [row] = await ctx.tx.select({ name: users.name }).from(users).where(eq(users.id, id));
  return row?.name ?? 'a profissional';
}

function said(replies: string[], flow: Flow | null): BotOutcome {
  return { replies, flow, missCount: 0, handoff: null };
}

function handoff(reason: HandoffReason, replies: string[]): BotOutcome {
  return { replies, flow: null, missCount: 0, handoff: reason };
}

function refusalText(code: LinkRefusal | BookingError['code']): string {
  return `${BOOKING_ERROR_MESSAGES[code]} ${TEXTS.talkToPerson}`;
}

/** The prompt of a flow step, to repeat it after a message that did not fit. */
async function promptFor(flow: Flow, ctx: BotContext): Promise<string> {
  switch (flow.step) {
    case 'faq':
      return `${TEXTS.faqMenu}\n${numbered(await faqQuestions(flow.faqIds, ctx))}`;
    case 'book_type':
      return `${TEXTS.pickType}\n${numbered(await typeLabels(flow.typeIds, ctx))}`;
    case 'book_day':
    case 'resched_day':
      return `${TEXTS.pickDay}\n${numbered(flow.days.map(dayLabel))}`;
    case 'book_time':
    case 'resched_time':
      return `${TEXTS.pickTime(dayLabel(flow.day))}\n${numbered(flow.times.map((t) => formatTime(new Date(t))))}`;
    case 'book_name':
      return TEXTS.askName;
    case 'book_consent':
      return TEXTS.consent(
        currentBookingConsent(ctx.config)?.text ?? '',
        describeWhen(new Date(flow.startsAt), ctx.now),
      );
    case 'change_pick':
      return `${TEXTS.pickAppointment(flow.action === 'cancel' ? 'cancelar' : 'remarcar')}\n${numbered(
        await appointmentLabels(flow.appointmentIds, ctx),
      )}`;
    case 'cancel_confirm': {
      const [a] = await openAppointments(ctx, [flow.appointmentId]);
      return TEXTS.confirmCancel(a ? describeWhen(a.startsAt, ctx.now) : '');
    }
  }
}

// --- FAQ ----------------------------------------------------------------------------------

async function activeFaqs(ctx: BotContext) {
  return listFaqEntries({ activeOnly: true }, ctx.tx);
}

async function faqQuestions(ids: readonly string[], ctx: BotContext): Promise<string[]> {
  const byId = new Map((await activeFaqs(ctx)).map((f) => [f.id, f.question]));
  return ids.map((id) => byId.get(id) ?? '(pergunta retirada)');
}

async function startFaqMenu(ctx: BotContext): Promise<BotOutcome> {
  const faqs = (await activeFaqs(ctx)).slice(0, 30);
  if (faqs.length === 0) return said([TEXTS.faqEmpty], null);
  const flow: Flow = { step: 'faq', faqIds: faqs.map((f) => f.id) };
  return said([`${TEXTS.faqMenu}\n${numbered(faqs.map((f) => f.question))}`], flow);
}

// --- Booking --------------------------------------------------------------------------------

async function typeLabels(ids: readonly string[], ctx: BotContext): Promise<string[]> {
  const types = new Map((await listPublicServiceTypes(ctx.tx)).map((t) => [t.id, t]));
  return ids.map((id) => {
    const t = types.get(id);
    if (!t) return '(indisponível)';
    return `${t.name} (${t.durationMinutes} min${t.priceLabel ? `, ${t.priceLabel}` : ''})`;
  });
}

async function startBooking(ctx: BotContext): Promise<BotOutcome> {
  if (!currentBookingConsent(ctx.config)) return said([TEXTS.bookClosed], null);
  const types = await listPublicServiceTypes(ctx.tx);
  if (types.length === 0) return said([TEXTS.bookClosed], null);
  if (types.length === 1) return offerDays(types[0]!.id, ctx);
  const flow: Flow = { step: 'book_type', typeIds: types.map((t) => t.id).slice(0, 30) };
  return said([await promptFor(flow, ctx)], flow);
}

/** Days with free times, for a new booking or for moving an appointment. */
async function freeDays(
  serviceType: { id: string; durationMinutes: number },
  ctx: BotContext,
  excludeAppointmentId?: string,
): Promise<Map<LocalDate, Date[]>> {
  const settings = await getSchedulingSettings(ctx.tx);
  const range = visibleDays(null, ctx.now, settings);
  return freeSlotsByDay(
    { serviceType, from: range.from, to: range.to, excludeAppointmentId, settings },
    bookingCtx(ctx),
    ctx.tx,
  );
}

async function serviceTypeOf(typeId: string, ctx: BotContext) {
  return (await listPublicServiceTypes(ctx.tx)).find((t) => t.id === typeId) ?? null;
}

async function offerDays(typeId: string, ctx: BotContext, prefix: string[] = []) {
  const type = await serviceTypeOf(typeId, ctx);
  if (!type) return said([...prefix, TEXTS.bookClosed], null);
  const days = [...(await freeDays(type, ctx)).keys()].slice(0, DAYS_SHOWN);
  if (days.length === 0) return said([...prefix, TEXTS.noDays(bookingUrl(ctx))], null);
  const flow: Flow = { step: 'book_day', typeId, days };
  return said(
    [...prefix, `${await promptFor(flow, ctx)}\n${TEXTS.moreDays(bookingUrl(ctx))}`],
    flow,
  );
}

async function offerTimes(typeId: string, day: LocalDate, ctx: BotContext): Promise<BotOutcome> {
  const type = await serviceTypeOf(typeId, ctx);
  if (!type) return said([TEXTS.bookClosed], null);
  const times = ((await freeDays(type, ctx)).get(day) ?? []).slice(0, TIMES_SHOWN);
  if (times.length === 0) return offerDays(typeId, ctx, [TEXTS.slotGone]);
  const flow: Flow = { step: 'book_time', typeId, day, times: times.map((t) => t.toISOString()) };
  return said([await promptFor(flow, ctx)], flow);
}

async function book(flow: Extract<Flow, { step: 'book_consent' }>, ctx: BotContext) {
  try {
    const result = await bookAppointment(
      {
        serviceTypeId: flow.typeId,
        startsAt: flow.startsAt,
        name: flow.name,
        phone: ctx.phone,
        email: '',
        consent: true,
        website: '',
      },
      bookingCtx(ctx),
      ctx.tx,
    );
    const url = new URL(linkUrlFor(result.token), ctx.config.appBaseUrl).toString();
    const when = describeWhen(new Date(flow.startsAt), ctx.now);
    return said([TEXTS.booked(await professionalName(ctx), when, url)], null);
  } catch (error) {
    if (!(error instanceof BookingError)) throw error;
    if (error.code === 'slot_unavailable') return offerDays(flow.typeId, ctx, [TEXTS.slotGone]);
    if (error.code === 'invalid_input' && error.fieldErrors?.name) {
      const back: Flow = { step: 'book_name', typeId: flow.typeId, startsAt: flow.startsAt };
      return said([TEXTS.badName], back);
    }
    return said([refusalText(error.code)], null);
  }
}

// --- Remarcar and cancelar ------------------------------------------------------------------

/** Open, future appointments of the patients registered with this number. */
async function openAppointments(ctx: BotContext, onlyIds?: readonly string[]) {
  return ctx.tx
    .select({
      id: appointments.id,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      status: appointments.status,
      serviceTypeId: appointments.serviceTypeId,
      patientRescheduleCount: appointments.patientRescheduleCount,
    })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .where(
      and(
        eq(patients.phone, ctx.phone),
        inArray(appointments.status, ['scheduled', 'confirmed']),
        gt(appointments.startsAt, ctx.now),
        onlyIds ? inArray(appointments.id, [...onlyIds]) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt))
    .limit(APPOINTMENTS_SHOWN);
}

/** Only date and time: never the patient's name or the service type (rule 2). */
async function appointmentLabels(ids: readonly string[], ctx: BotContext): Promise<string[]> {
  const byId = new Map((await openAppointments(ctx, ids)).map((a) => [a.id, a]));
  return ids.map((id) => {
    const a = byId.get(id);
    return a ? describeWhen(a.startsAt, ctx.now) : '(não está mais marcada)';
  });
}

async function startChange(action: 'reschedule' | 'cancel', ctx: BotContext) {
  const found = await openAppointments(ctx);
  if (found.length === 0) return said([TEXTS.noAppointments], null);
  if (found.length === 1) return chooseAppointment(action, found[0]!.id, ctx);
  const flow: Flow = { step: 'change_pick', action, appointmentIds: found.map((a) => a.id) };
  return said([await promptFor(flow, ctx)], flow);
}

async function chooseAppointment(
  action: 'reschedule' | 'cancel',
  appointmentId: string,
  ctx: BotContext,
): Promise<BotOutcome> {
  const [a] = await openAppointments(ctx, [appointmentId]);
  if (!a) return said([TEXTS.noAppointments], null);
  const permissions = linkPermissions(a, await getSchedulingSettings(ctx.tx), ctx.now);
  const refusal = action === 'cancel' ? permissions.cancel : permissions.reschedule;
  if (refusal) return said([refusalText(refusal)], null);
  if (action === 'cancel') {
    const flow: Flow = { step: 'cancel_confirm', appointmentId };
    return said([await promptFor(flow, ctx)], flow);
  }
  return offerRescheduleDays(appointmentId, ctx);
}

async function durationOf(appointmentId: string, ctx: BotContext) {
  const [a] = await openAppointments(ctx, [appointmentId]);
  if (!a) return null;
  return {
    id: a.serviceTypeId,
    durationMinutes: (a.endsAt.getTime() - a.startsAt.getTime()) / 60_000,
  };
}

async function offerRescheduleDays(appointmentId: string, ctx: BotContext, prefix: string[] = []) {
  const type = await durationOf(appointmentId, ctx);
  if (!type) return said([...prefix, TEXTS.noAppointments], null);
  const days = [...(await freeDays(type, ctx, appointmentId)).keys()].slice(0, DAYS_SHOWN);
  if (days.length === 0) return said([...prefix, TEXTS.noDays(bookingUrl(ctx))], null);
  const flow: Flow = { step: 'resched_day', appointmentId, days };
  return said([...prefix, await promptFor(flow, ctx)], flow);
}

async function offerRescheduleTimes(appointmentId: string, day: LocalDate, ctx: BotContext) {
  const type = await durationOf(appointmentId, ctx);
  if (!type) return said([TEXTS.noAppointments], null);
  const times = ((await freeDays(type, ctx, appointmentId)).get(day) ?? []).slice(0, TIMES_SHOWN);
  if (times.length === 0) return offerRescheduleDays(appointmentId, ctx, [TEXTS.slotGone]);
  const flow: Flow = {
    step: 'resched_time',
    appointmentId,
    day,
    times: times.map((t) => t.toISOString()),
  };
  return said([await promptFor(flow, ctx)], flow);
}

async function changeAppointment(
  appointmentId: string,
  request: { action: 'cancel' } | { action: 'reschedule'; startsAt: Date },
  ctx: BotContext,
): Promise<BotOutcome> {
  // The appointment must still be one of this number's: checked again, now.
  const [a] = await openAppointments(ctx, [appointmentId]);
  if (!a) return said([TEXTS.noAppointments], null);
  try {
    const result = await applyPatientAction(appointmentId, request, bookingCtx(ctx), ctx.tx);
    if (request.action === 'cancel') {
      return said([TEXTS.cancelled(describeWhen(a.startsAt, ctx.now))], null);
    }
    const url = patientLinkUrl(result, ctx.config);
    const when = describeWhen(result.startsAt, ctx.now);
    return said([TEXTS.rescheduled(await professionalName(ctx), when, url)], null);
  } catch (error) {
    if (!(error instanceof BookingError)) throw error;
    if (error.code === 'slot_unavailable' && request.action === 'reschedule') {
      return offerRescheduleDays(appointmentId, ctx, [TEXTS.slotGone]);
    }
    return said([refusalText(error.code)], null);
  }
}

// --- One step of a flow -----------------------------------------------------------------

/** The answer to the current step, or null when the message does not fit it. */
async function continueFlow(flow: Flow, text: string, ctx: BotContext): Promise<BotOutcome | null> {
  switch (flow.step) {
    case 'faq': {
      const id = pick(text, flow.faqIds);
      if (!id) return null;
      const entry = (await activeFaqs(ctx)).find((f) => f.id === id);
      if (!entry) return startFaqMenu(ctx);
      return said([entry.answer, TEXTS.menuHint], null);
    }
    case 'book_type': {
      const typeId = pick(text, flow.typeIds);
      return typeId ? offerDays(typeId, ctx) : null;
    }
    case 'book_day': {
      const day = pick(text, flow.days);
      return day ? offerTimes(flow.typeId, day, ctx) : null;
    }
    case 'book_time': {
      const startsAt = pick(text, flow.times);
      if (!startsAt) return null;
      return said([TEXTS.askName], { step: 'book_name', typeId: flow.typeId, startsAt });
    }
    case 'book_name': {
      const name = text.trim().replace(/\s+/g, ' ');
      // Not a name (one word, digits, a question): not understood, and the question again.
      if (name.length > 120 || !isPersonName(name)) return null;
      const consent = currentBookingConsent(ctx.config);
      if (!consent) return said([TEXTS.bookClosed], null);
      const next: Flow = {
        step: 'book_consent',
        typeId: flow.typeId,
        startsAt: flow.startsAt,
        name,
      };
      return said([await promptFor(next, ctx)], next);
    }
    case 'book_consent':
      if (isConsent(text)) return book(flow, ctx);
      if (isNo(text)) return said([TEXTS.gaveUp], null);
      return null;
    case 'change_pick': {
      const id = pick(text, flow.appointmentIds);
      return id ? chooseAppointment(flow.action, id, ctx) : null;
    }
    case 'cancel_confirm':
      if (isYes(text)) return changeAppointment(flow.appointmentId, { action: 'cancel' }, ctx);
      if (isNo(text)) return said([TEXTS.keptAppointment], null);
      return null;
    case 'resched_day': {
      const day = pick(text, flow.days);
      return day ? offerRescheduleTimes(flow.appointmentId, day, ctx) : null;
    }
    case 'resched_time': {
      const startsAt = pick(text, flow.times);
      if (!startsAt) return null;
      return changeAppointment(
        flow.appointmentId,
        { action: 'reschedule', startsAt: new Date(startsAt) },
        ctx,
      );
    }
  }
}

// --- The bot --------------------------------------------------------------------------------

function isMenuCommand(text: string): boolean {
  const normalized = normalizeText(text);
  return MENU_WORDS.includes(normalized) || matchesAny(text, ['menu']);
}

/**
 * "Posso", "preciso", "devo": common in plain questions ("Posso pagar com pix?"), so alone they
 * never block an FAQ answer; only next to a health word (the words that go straight to a person).
 */
const MODAL_WORDS = ['posso', 'podemos', 'devo', 'deve', 'devemos', 'preciso', 'precisa'];

/**
 * Words of a request for advice ("é perigoso?", "devo parar?", "posso comer antes?"). An FAQ
 * answer only fits such a message if its approved question has the same word; otherwise a person
 * answers. Eating, drinking, fasting and driving before or after are advice too.
 */
const ADVICE_WORDS = [
  'comer',
  'beber',
  'jejum',
  'dirigir',
  'tomar',
  'tomo',
  'tomando',
  'parar',
  'suspender',
  'normal',
  'grave',
  'perigoso',
  'faz mal',
];

/**
 * Whether a message the FAQ matched asks for advice the approved question was not written for,
 * so a person answers instead (rule 3): a modal word together with a health word, or an advice
 * word the question does not have. Today a health word already hands over before the FAQ (step
 * 4); this keeps the FAQ safe even if that order changes.
 */
export function asksBeyond(
  text: string,
  faq: { question: string; keywords: readonly string[] },
  healthWords: readonly string[],
): boolean {
  if (matchesAny(text, MODAL_WORDS) && matchesAny(text, healthWords)) return true;
  const approved = normalizeText([faq.question, ...faq.keywords].join(' '));
  return matchedKeywords(text, ADVICE_WORDS).some((word) => !containsKeyword(approved, word));
}

/** Whether the message carries an emergency keyword (rule 4). */
export function isEmergency(text: string, settings: ChatbotSettings): boolean {
  return (
    settings.emergencyKeywords.length > 0 && matchesEmergency(text, settings.emergencyKeywords)
  );
}

/** The fixed emergency text and an immediate alert, whoever has the chat (rule 4). */
export function emergencyOutcome(settings: ChatbotSettings): BotOutcome {
  return handoff('emergency', settings.emergencyText ? [settings.emergencyText] : []);
}

/**
 * WhatsApp is on but the emergency setup did not load (missing or invalid): no message can be
 * checked for an emergency, so each one opens the hand-off as a possible emergency, in red. There
 * is no emergency text to send: while the bot had the chat, the patient hears a person was called
 * and the fixed "not an emergency channel" notice (SAMU 192, CVV 188).
 */
export function emergencySetupUnavailableOutcome(state: BotState['state']): BotOutcome {
  return handoff(
    'emergency',
    state === 'bot' ? [TEXTS.handoffError, TEXTS.notEmergencyChannel] : [],
  );
}

/** The bot failed: a person takes over. The patient hears it only while the bot had the chat. */
export function failureOutcome(state: BotState['state']): BotOutcome {
  return handoff('error', state === 'bot' ? [TEXTS.handoffError] : []);
}

/**
 * What the bot does with one message from the patient. Reads the agenda and may book, move or
 * cancel through the booking module (same rules as the public page and the secure link), all in
 * the caller's transaction.
 */
export async function runBot(
  text: string,
  current: BotState,
  ctx: BotContext,
): Promise<BotOutcome> {
  const { settings } = ctx;
  const flow = flowIsIdle(current.lastInboundAt, ctx.now) ? null : readFlow(current.flow);

  // 1. Risk: the fixed text and an immediate alert, whoever has the chat (rule 4).
  if (isEmergency(text, settings)) return emergencyOutcome(settings);
  // 2. A person has the chat (or is about to): the bot stays quiet.
  if (current.state !== 'bot') {
    return { replies: [], flow, missCount: current.missCount, handoff: null };
  }
  // 3. Bot switched off: straight to a person, without an automatic answer.
  if (!settings.enabled) return handoff('bot_off', []);
  // 4. A health question never gets an automatic answer (rule 3).
  if (matchesAny(text, settings.humanKeywords)) return handoff('clinical', [TEXTS.handoffClinical]);
  // 5. Commands that work anywhere.
  if (isMenuCommand(text)) return said([TEXTS.menu(await professionalName(ctx))], null);
  if (matchesAny(text, HUMAN_WORDS)) return handoff('requested', [TEXTS.handoffRequested]);
  // 6. The step the patient is in.
  if (flow) {
    const next = await continueFlow(flow, text, ctx);
    if (next) return next;
  }
  // 7. Menu numbers (outside a flow) and words.
  if (!flow) {
    switch (choiceNumber(text)) {
      case 1:
        return startBooking(ctx);
      case 2:
        return startChange('reschedule', ctx);
      case 3:
        return startChange('cancel', ctx);
      case 4:
        return startFaqMenu(ctx);
      case 5:
        return handoff('requested', [TEXTS.handoffRequested]);
    }
  }
  if (matchesAny(text, RESCHEDULE_WORDS)) return startChange('reschedule', ctx);
  if (matchesAny(text, CANCEL_WORDS)) return startChange('cancel', ctx);
  if (matchesAny(text, BOOK_WORDS)) return startBooking(ctx);
  // 8. An approved answer, unless the message asks for advice its question does not ask.
  const faq = matchFaq(text, await activeFaqs(ctx));
  if (faq && asksBeyond(text, faq, settings.humanKeywords))
    return handoff('clinical', [TEXTS.handoffClinical]);
  if (faq) return said([faq.answer, TEXTS.menuHint], null);

  // 9. Not understood. Twice in a row: a person takes over (section 8).
  const misses = current.missCount + 1;
  if (misses >= MAX_MISSES) return handoff('not_understood', [TEXTS.handoffNotUnderstood]);
  const again = flow ? await promptFor(flow, ctx) : `${TEXTS.menu(await professionalName(ctx))}`;
  return { replies: [TEXTS.notUnderstood, again], flow, missCount: misses, handoff: null };
}
