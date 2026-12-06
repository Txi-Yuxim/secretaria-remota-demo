import { logger } from './logger';

/**
 * For processes we run ourselves (the worker): an unhandled rejection or uncaught exception goes
 * through the logger (class and code only, never the message, section 9) and ends the process
 * with code 1; Docker starts it again. Without this, Node prints the error itself, outside the
 * safe console, with `util.inspect`: message and every property (a failed query's parameters).
 * The Next.js server has its own handlers, which print through the safe console.
 */
export interface FatalErrorDeps {
  proc: Pick<NodeJS.EventEmitter, 'on'>;
  exit: (code: number) => void;
}

export function installFatalErrorHandlers(
  deps: FatalErrorDeps = { proc: process, exit: (code) => process.exit(code) },
): void {
  for (const kind of ['unhandledRejection', 'uncaughtException'] as const) {
    deps.proc.on(kind, (error: unknown) => {
      logger.error('fatal error', { kind, error });
      deps.exit(1);
    });
  }
}
