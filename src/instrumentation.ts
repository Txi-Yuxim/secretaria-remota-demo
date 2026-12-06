export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  // Unsafe config: the process ends with an error (Next.js alone would keep it up).
  const { runStartupChecks } = await import('./shared/startup');
  await runStartupChecks();
}
