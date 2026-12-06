import { z } from 'zod';
import { publicPost } from '@/modules/booking/http';
import { BookingError } from '@/modules/booking/service';
import { getConfig } from '@/shared/config/env';
import { jsonResponse } from '@/shared/http/request';
import {
  CHAT_ERROR_MESSAGES,
  ChatError,
  getPatientSideMessages,
  receiveMessage,
} from './conversations';

/**
 * The demo's WhatsApp simulator (/demo/whatsapp) talks to the real chatbot through these two
 * public routes. They only exist with DEMO_MODE=true (404 otherwise), and go through the same
 * checks as every public route (origin, per-IP limit, small JSON body). The demo's guards apply:
 * only numbers with the area code 00, and no real contact data in the text.
 */

/**
 * A patient's message is never refused for its size before the emergency search (rule 4): the
 * body may hold the longest WhatsApp text (4096 letters, up to 4 bytes each) instead of the 4 KB
 * of the other public routes. Longer than MESSAGE_MAX is kept cut, after the search.
 */
export const SIMULATOR_SEND_BODY_MAX_BYTES = 20 * 1024;

const readSchema = z.object({ phone: z.string().max(40) });
const sendSchema = z.object({
  phone: z.string().max(40),
  /** No length limit here: the body limit bounds it, and receiveMessage cuts it. */
  text: z.string(),
  /** Chosen by the page for each message: a double click sends it once. */
  messageId: z.uuid(),
});

const notFound = () =>
  jsonResponse(404, { ok: false, error: 'not_found', message: 'Não encontrado.' });

function chatErrorResponse(error: ChatError): Response {
  return jsonResponse(422, {
    ok: false,
    error: error.code,
    message: CHAT_ERROR_MESSAGES[error.code],
  });
}

async function messagesResponse(phone: string, demoMode: boolean): Promise<Response> {
  const messages = await getPatientSideMessages(phone, { demoMode });
  return jsonResponse(200, {
    ok: true,
    messages: messages.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
  });
}

/** POST /api/demo/whatsapp/messages: the patient sends a message; answers with the chat. */
export function handleSimulatorSend(request: Request): Promise<Response> {
  if (!getConfig().demoMode) return Promise.resolve(notFound());
  return publicPost(
    request,
    'demoChatSend',
    async (body, ctx) => {
      const parsed = sendSchema.safeParse(body);
      if (!parsed.success) throw new BookingError('invalid_input');
      try {
        await receiveMessage(
          {
            phone: parsed.data.phone,
            text: parsed.data.text,
            externalId: `sim-${parsed.data.messageId}`,
          },
          { now: ctx.now, config: getConfig() },
        );
        return await messagesResponse(parsed.data.phone, true);
      } catch (error) {
        if (error instanceof ChatError) return chatErrorResponse(error);
        throw error;
      }
    },
    { maxBodyBytes: SIMULATOR_SEND_BODY_MAX_BYTES },
  );
}

/** POST /api/demo/whatsapp/conversation: the chat as the patient's phone shows it. */
export function handleSimulatorRead(request: Request): Promise<Response> {
  if (!getConfig().demoMode) return Promise.resolve(notFound());
  return publicPost(request, 'demoChatRead', async (body) => {
    const parsed = readSchema.safeParse(body);
    if (!parsed.success) throw new BookingError('invalid_input');
    try {
      return await messagesResponse(parsed.data.phone, true);
    } catch (error) {
      if (error instanceof ChatError) return chatErrorResponse(error);
      throw error;
    }
  });
}
