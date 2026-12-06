import type { Instrumentation } from 'next';

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // Next.js prints escaped errors whole (with a failed query's parameters): never let it.
  const { installSafeConsole } = await import('./shared/safe-console');
  installSafeConsole();
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  // Unsafe config: the process ends with an error (Next.js alone would keep it up).
  const { runStartupChecks } = await import('./shared/startup');
  await runStartupChecks();
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportRequestError } = await import('./shared/request-error');
  reportRequestError(error, request, context);
};
