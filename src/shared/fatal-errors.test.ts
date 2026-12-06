import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { installFatalErrorHandlers } from './fatal-errors';
import { logger } from './logger';

describe('installFatalErrorHandlers', () => {
  it('logs an unhandled rejection or uncaught exception through the logger and exits with 1', () => {
    const proc = new EventEmitter();
    const exit = vi.fn();
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      installFatalErrorHandlers({ proc, exit });
      const failure = new Error('Failed query: select 1\nparams: +5511987654321');
      proc.emit('unhandledRejection', failure);
      proc.emit('uncaughtException', failure);
      expect(error).toHaveBeenNthCalledWith(1, 'fatal error', {
        kind: 'unhandledRejection',
        error: failure,
      });
      expect(error).toHaveBeenNthCalledWith(2, 'fatal error', {
        kind: 'uncaughtException',
        error: failure,
      });
      expect(exit.mock.calls).toEqual([[1], [1]]);
    } finally {
      error.mockRestore();
    }
  });

  it.each(['rejection', 'exception'])(
    'in a real process, an unhandled %s ends with 1 and prints neither message nor parameters',
    (kind) => {
      const raise =
        kind === 'rejection'
          ? 'Promise.reject(failure);'
          : 'setTimeout(() => { throw failure; }, 0);';
      const script = `
        import { installFatalErrorHandlers } from './src/shared/fatal-errors.ts';
        import { installSafeConsole } from './src/shared/safe-console.ts';
        installSafeConsole();
        installFatalErrorHandlers();
        const failure = Object.assign(
          new Error('Failed query: insert into patients values ($1) params: Ana Teste,+5511987654321'),
          { name: 'DrizzleQueryError', params: ['Ana Teste', '+5511987654321'] },
        );
        ${raise}`;
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script],
        { cwd: process.cwd(), encoding: 'utf8', timeout: 60_000 },
      );
      const output = result.stdout + result.stderr;
      expect(result.status, output).toBe(1);
      expect(output).toContain('"message":"fatal error"');
      expect(output).toContain('DrizzleQueryError');
      for (const marker of ['Failed query', 'Ana Teste', '987654321']) {
        expect(output).not.toContain(marker);
      }
    },
    60_000,
  );
});
