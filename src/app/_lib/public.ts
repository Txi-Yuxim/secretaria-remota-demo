import { headers } from 'next/headers';
import {
  BOOKING_ERROR_MESSAGES,
  BookingError,
  getLinkView,
  type BookingContext,
  type LinkView,
} from '@/modules/booking/service';
import { getConfig } from '@/shared/config/env';
import { systemClock } from '@/shared/clock';
import { appNow } from '@/shared/demo/clock';
import { clientIpFrom } from '@/shared/http/request';
import { hitRateLimit } from '@/shared/rate-limit/policies';

/** Business time (the simulated clock in the demo); request limits keep real time. */
export async function bookingContext(): Promise<BookingContext> {
  const config = getConfig();
  return { now: await appNow(config), config };
}

/** Per-IP limit for public page views (CLAUDE.md, section 7). False: show the "wait" notice. */
export async function publicPageAllowed(): Promise<boolean> {
  const ip = clientIpFrom(await headers());
  return (await hitRateLimit('publicPage', ip, systemClock.now(), getConfig())).allowed;
}

/** First value of a search param. */
export function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** The view behind an appointment link, or the message to show instead. */
export async function loadLink(token: string): Promise<LinkView | string> {
  try {
    return await getLinkView(token, await bookingContext());
  } catch (error) {
    if (error instanceof BookingError) return BOOKING_ERROR_MESSAGES[error.code];
    throw error;
  }
}
