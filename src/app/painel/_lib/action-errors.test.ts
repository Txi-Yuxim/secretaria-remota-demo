import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_ERROR_MESSAGES, ChatError } from '@/modules/chatbot/conversations';
import { logger } from '@/shared/logger';
import { chatActionFailure, UNEXPECTED_ERROR } from './action-errors';

afterEach(() => vi.restoreAllMocks());

describe('chatActionFailure', () => {
  it('turns a known chat error into its message, without logging', () => {
    const error = vi.spyOn(logger, 'error');
    expect(chatActionFailure('reply', new ChatError('window_closed'))).toEqual({
      error: CHAT_ERROR_MESSAGES.window_closed,
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('never lets an unexpected error reach the Next.js log: class and code only, generic answer', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = Object.assign(new Error('insert failed: params Resposta secreta da equipe'), {
      name: 'DrizzleQueryError',
      cause: { code: '23503' },
    });
    expect(chatActionFailure('reply', failure)).toEqual({ error: UNEXPECTED_ERROR });
    const lines = logged.mock.calls.map((call) => call.join(' '));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('DrizzleQueryError (23503)');
    expect(lines[0]).not.toContain('Resposta secreta');
  });
});
