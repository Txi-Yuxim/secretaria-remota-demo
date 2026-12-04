import { handleBookingPost } from '@/modules/booking/http';

/** Online booking from the public page. Origin, rate limit and size checks: see publicPost. */
export async function POST(request: Request): Promise<Response> {
  return handleBookingPost(request);
}
