import { handleJobsRun } from '@/modules/jobs/http';

/** A short batch per call: the free Vercel plan cuts functions after a few seconds. */
export const maxDuration = 10;

export function GET(request: Request): Promise<Response> {
  return handleJobsRun(request);
}

export function POST(request: Request): Promise<Response> {
  return handleJobsRun(request);
}
