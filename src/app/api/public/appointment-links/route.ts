import { handleLinkActionPost } from '@/modules/booking/http';

/** Confirm, cancel or reschedule through the secure link. Checks: see publicPost. */
export async function POST(request: Request): Promise<Response> {
  return handleLinkActionPost(request);
}
