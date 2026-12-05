import { CHAT_ERROR_MESSAGES, ChatError } from '@/modules/chatbot/conversations';
import { describeErrorSafely, logger } from '@/shared/logger';
import type { FormState } from './context';

export const UNEXPECTED_ERROR = 'Não foi possível concluir agora. Tente de novo em instantes.';

/**
 * What a conversation action answers when it fails. A known chat error becomes its message. Any
 * other is logged with its class and code only, and the form gets a generic message: rethrown,
 * Next.js would print its whole message, and a failed query's message carries its parameters
 * (the team's answer, the patient's text) (CLAUDE.md, section 9).
 */
export function chatActionFailure(action: string, error: unknown): FormState {
  if (error instanceof ChatError) return { error: CHAT_ERROR_MESSAGES[error.code] };
  logger.error('panel conversation action failed', { action, error: describeErrorSafely(error) });
  return { error: UNEXPECTED_ERROR };
}
