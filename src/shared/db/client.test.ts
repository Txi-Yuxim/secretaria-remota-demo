import { describe, expect, it, vi } from 'vitest';
import { logger } from '../logger';
import { createPool } from './client';

describe('createPool', () => {
  it('logs an idle connection error (class and code only) instead of crashing the process', async () => {
    const pool = createPool('postgres://user@localhost:1/none_test');
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      const failure = Object.assign(new Error('terminating connection: +5511987654321'), {
        code: '57P01',
      });
      // Without a listener, EventEmitter throws an 'error' event: the process would end.
      expect(() => pool.emit('error', failure)).not.toThrow();
      expect(error).toHaveBeenCalledWith('database pool error', { error: failure });
      expect(pool.listenerCount('error')).toBe(1);
    } finally {
      error.mockRestore();
      await pool.end();
    }
  });
});
