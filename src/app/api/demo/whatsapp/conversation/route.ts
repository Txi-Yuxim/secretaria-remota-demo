import { handleSimulatorRead } from '@/modules/chatbot/http';

/** The demo simulator reads the conversation of its fictitious number. Only with DEMO_MODE=true. */
export async function POST(request: Request): Promise<Response> {
  return handleSimulatorRead(request);
}
