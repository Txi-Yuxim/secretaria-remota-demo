import { z } from 'zod';
import { publicPost } from '@/modules/booking/http';
import { BookingError } from '@/modules/booking/service';
import { jsonResponse } from '@/shared/http/request';
import { SIGNED_TOKEN_MAX_LENGTH } from '@/shared/signed-token';
import { respondToOffer } from './service';

const offerAnswerSchema = z.object({
  token: z.string().max(SIGNED_TOKEN_MAX_LENGTH),
  answer: z.enum(['accept', 'decline']),
});

/** POST /api/public/waitlist-offers: same origin, per-IP limit and small JSON as the other public routes. */
export function handleOfferAnswerPost(request: Request): Promise<Response> {
  return publicPost(request, 'publicLinkAction', async (body, ctx) => {
    const parsed = offerAnswerSchema.safeParse(body);
    if (!parsed.success) throw new BookingError('invalid_input');
    const { path } = await respondToOffer(parsed.data.token, parsed.data.answer, ctx);
    return jsonResponse(200, { ok: true, url: path });
  });
}
