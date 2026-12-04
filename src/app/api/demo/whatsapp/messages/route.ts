import { handleSimulatorSend } from '@/modules/chatbot/http';

/** The demo simulator sends a message as the patient. Only with DEMO_MODE=true. */
export async function POST(request: Request): Promise<Response> {
  return handleSimulatorSend(request);
}
