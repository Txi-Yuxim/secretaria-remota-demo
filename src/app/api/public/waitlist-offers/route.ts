import { handleOfferAnswerPost } from '@/modules/waitlist/http';

export function POST(request: Request): Promise<Response> {
  return handleOfferAnswerPost(request);
}
