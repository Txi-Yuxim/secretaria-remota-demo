import { getConfig } from '@/shared/config/env';
import { appNow } from '@/shared/demo/clock';
import {
  clientIpFrom,
  isSameOriginRequest,
  jsonResponse,
  readJsonBody,
} from '@/shared/http/request';
import { logger } from '@/shared/logger';
import { hitRateLimit, type RateLimitScope } from '@/shared/rate-limit/policies';
import {
  applyLinkAction,
  BOOKING_ERROR_MESSAGES,
  bookAppointment,
  BookingError,
  linkActionRequestSchema,
  linkUrlFor,
  type BookingContext,
  type BookingErrorCode,
} from './service';

/**
 * The public API routes (not server actions, so Next.js does not check their origin):
 * every one goes through `publicPost`, which refuses other origins, limits requests per IP,
 * accepts only small JSON bodies and turns booking errors into short pt-BR answers.
 */

/** Largest body any public route accepts. A booking is well under 1 KB. */
export const PUBLIC_BODY_MAX_BYTES = 4 * 1024;

const ERROR_STATUS: Record<BookingErrorCode, number> = {
  closed: 503,
  invalid_input: 422,
  consent_required: 422,
  rejected: 400,
  inactive_type: 422,
  slot_unavailable: 409,
  link_invalid: 404,
  link_expired: 410,
  rate_limited: 429,
  offer_unavailable: 409,
  offer_expired: 410,
  not_open: 409,
  started: 409,
  already_confirmed: 409,
  deadline_passed: 409,
  reschedule_limit: 409,
};

const REQUEST_ERRORS = {
  403: 'Pedido recusado: ele não veio desta página.',
  413: 'Pedido grande demais.',
  415: 'Formato de pedido não aceito.',
  400: 'Pedido inválido.',
} as const;

export interface PublicErrorBody {
  ok: false;
  error: string;
  message: string;
  fieldErrors?: Record<string, string>;
}

function errorResponse(
  status: number,
  error: string,
  message: string,
  extra = {},
  headers: HeadersInit = {},
): Response {
  return jsonResponse(
    status,
    { ok: false, error, message, ...extra } satisfies PublicErrorBody,
    headers,
  );
}

export async function publicPost(
  request: Request,
  scope: RateLimitScope,
  handler: (body: unknown, ctx: BookingContext) => Promise<Response>,
  options: { maxBodyBytes?: number } = {},
): Promise<Response> {
  const config = getConfig();
  // Origin first: a cross-site request is refused before it touches the database.
  if (!isSameOriginRequest(request.headers, config.appBaseUrl)) {
    return errorResponse(403, 'forbidden_origin', REQUEST_ERRORS[403]);
  }
  // Request limits count in real time; the agenda runs on business time (simulated in the demo).
  const systemNow = new Date();
  const limit = await hitRateLimit(scope, clientIpFrom(request.headers), systemNow, config);
  if (!limit.allowed) {
    return jsonResponse(
      429,
      {
        ok: false,
        error: 'rate_limited',
        message: BOOKING_ERROR_MESSAGES.rate_limited,
      } satisfies PublicErrorBody,
      { 'Retry-After': String(limit.retryAfterSeconds) },
    );
  }
  const body = await readJsonBody(request, options.maxBodyBytes ?? PUBLIC_BODY_MAX_BYTES);
  if (!body.ok) return errorResponse(body.status, 'bad_request', REQUEST_ERRORS[body.status]);

  try {
    const now = await appNow(config, undefined, systemNow);
    return await handler(body.value, { now, config });
  } catch (error) {
    if (error instanceof BookingError) {
      return errorResponse(
        ERROR_STATUS[error.code],
        error.code,
        BOOKING_ERROR_MESSAGES[error.code],
        error.fieldErrors ? { fieldErrors: error.fieldErrors } : {},
        error.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : {},
      );
    }
    logger.error('public request failed', { scope, error });
    return errorResponse(500, 'internal', 'Algo deu errado. Tente de novo em instantes.');
  }
}

/** POST /api/public/bookings */
export function handleBookingPost(request: Request): Promise<Response> {
  return publicPost(request, 'publicBooking', async (body, ctx) => {
    const result = await bookAppointment(body, ctx);
    return jsonResponse(201, { ok: true, url: `${linkUrlFor(result.token)}?marcada=1` });
  });
}

const DONE_PARAM = { confirm: 'confirmada', cancel: 'cancelada', reschedule: 'remarcada' } as const;

/** POST /api/public/appointment-links */
export function handleLinkActionPost(request: Request): Promise<Response> {
  return publicPost(request, 'publicLinkAction', async (body, ctx) => {
    const parsed = linkActionRequestSchema.safeParse(body);
    if (!parsed.success) throw new BookingError('invalid_input');
    const input = parsed.data;
    const { token } = await applyLinkAction(
      input.token,
      input.action === 'reschedule'
        ? { action: 'reschedule', startsAt: new Date(input.startsAt) }
        : { action: input.action },
      ctx,
    );
    return jsonResponse(200, {
      ok: true,
      url: `${linkUrlFor(token)}?${DONE_PARAM[input.action]}=1`,
    });
  });
}
