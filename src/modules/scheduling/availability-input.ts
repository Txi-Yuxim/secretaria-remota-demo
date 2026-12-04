import { isLocalDate, localToInstant, parseLocalTime, type LocalDate } from '@/shared/time/zoned';
import type { AvailabilityExceptionKind, Modality } from './schema';

/**
 * Parsing of the "Minha agenda" forms. Pure: raw strings in, typed values or one pt-BR
 * error message out. The services trust only what comes out of here.
 */

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const fail = (error: string) => ({ ok: false as const, error });

export const MODALITY_LABELS: Record<Modality, string> = {
  in_person: 'Presencial',
  online: 'Online',
};

export interface ServiceTypeInput {
  name: string;
  durationMinutes: number;
  modality: Modality;
  priceCents: number | null;
  showPrice: boolean;
  active: boolean;
}

/** `150`, `150,00`, `R$ 1.250,50` → centavos. Blank → null. */
export function parsePriceCents(value: string): number | null | 'invalid' {
  const cleaned = value.replace(/R\$|\s/g, '');
  if (cleaned === '') return null;
  if (!/^\d{1,3}(\.?\d{3})*(,\d{1,2})?$/.test(cleaned)) return 'invalid';
  const [reais = '0', cents = ''] = cleaned.replace(/\./g, '').split(',');
  const total = Number(reais) * 100 + Number(cents.padEnd(2, '0'));
  return total <= 10_000_000 ? total : 'invalid';
}

export function formatPrice(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function parseServiceTypeInput(raw: Record<string, unknown>): Parsed<ServiceTypeInput> {
  const name = text(raw.name).replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) return fail('Nome do tipo com 2 a 80 caracteres.');

  const duration = Number(text(raw.durationMinutes));
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
    return fail('Duração entre 5 e 480 minutos.');
  }

  const modality = text(raw.modality);
  if (modality !== 'in_person' && modality !== 'online') return fail('Escolha a modalidade.');

  const price = parsePriceCents(text(raw.price));
  if (price === 'invalid') return fail('Preço inválido. Use, por exemplo, 250,00.');

  const showPrice = raw.showPrice === 'on' || raw.showPrice === true;
  if (showPrice && price === null) return fail('Para exibir o preço, informe o valor.');

  return {
    ok: true,
    value: {
      name,
      durationMinutes: duration,
      modality,
      priceCents: price,
      showPrice,
      active: raw.active === undefined ? true : raw.active === 'on' || raw.active === true,
    },
  };
}

/**
 * End of a weekly period as typed: `HH:MM`, or `24:00` for the end of the day. Used as the
 * HTML `pattern` of the field (a native time field cannot show 24:00).
 */
export const END_TIME_PATTERN = '([01][0-9]|2[0-3]):[0-5][0-9]|24:00';

export interface RuleInput {
  weekday: number;
  startMinute: number;
  endMinute: number;
  serviceTypeId: string | null;
}

export function parseRuleInput(raw: Record<string, unknown>): Parsed<RuleInput> {
  const weekday = Number(text(raw.weekday));
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return fail('Escolha o dia.');
  const start = parseLocalTime(text(raw.start));
  const end = text(raw.end) === '24:00' ? 1440 : parseLocalTime(text(raw.end));
  if (start === null || end === null) return fail('Use horários no formato HH:MM.');
  if (start >= end) return fail('O horário final precisa ser depois do inicial.');
  const serviceTypeId = text(raw.serviceTypeId) || null;
  return { ok: true, value: { weekday, startMinute: start, endMinute: end, serviceTypeId } };
}

export interface ExceptionInput {
  kind: AvailabilityExceptionKind;
  startsAt: Date;
  endsAt: Date;
  label: string | null;
  serviceTypeId: string | null;
}

/**
 * Local dates and times. A blank start time means the start of the day, a blank end time the
 * end of the end date, so "férias de 10/01 a 20/01" needs no times at all.
 */
export function parseExceptionInput(raw: Record<string, unknown>): Parsed<ExceptionInput> {
  const kind = text(raw.kind);
  if (kind !== 'block' && kind !== 'extra') return fail('Escolha bloqueio ou horário extra.');

  const startDate = text(raw.startDate);
  const endDate = text(raw.endDate) || startDate;
  if (!isLocalDate(startDate) || !isLocalDate(endDate)) return fail('Informe datas válidas.');

  const startTime = text(raw.startTime);
  const endTime = text(raw.endTime);
  const startMinute = startTime ? parseLocalTime(startTime) : 0;
  const endMinute = endTime ? parseLocalTime(endTime) : 1440;
  if (startMinute === null || endMinute === null) return fail('Use horários no formato HH:MM.');

  const startsAt = localToInstant(startDate as LocalDate, startMinute);
  const endsAt = localToInstant(endDate as LocalDate, endMinute);
  if (startsAt >= endsAt) return fail('O fim precisa ser depois do início.');
  if (endsAt.getTime() - startsAt.getTime() > 366 * 24 * 3600_000) {
    return fail('Período de no máximo um ano.');
  }

  const label = text(raw.label).slice(0, 60) || null;
  const serviceTypeId = kind === 'extra' ? text(raw.serviceTypeId) || null : null;
  return { ok: true, value: { kind, startsAt, endsAt, label, serviceTypeId } };
}
