import { handleDemoReset } from '@/shared/demo/reset-http';

/** Truncate and seed again: a few seconds on a sleeping free database. */
export const maxDuration = 30;

export function GET(request: Request): Promise<Response> {
  return handleDemoReset(request);
}

export function POST(request: Request): Promise<Response> {
  return handleDemoReset(request);
}
