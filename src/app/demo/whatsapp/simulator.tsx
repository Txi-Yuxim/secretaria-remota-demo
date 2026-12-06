'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MessageText } from '../../_ui/message-text';
import { postPublic } from '../../_ui/public-post';
import { ui } from '../../_ui/styles';

interface ChatMessage {
  id: number;
  from: 'patient' | 'practice';
  byBot: boolean;
  body: string;
  createdAt: string;
}

type ChatAnswer = { ok: true; messages: ChatMessage[] } | { ok: false; message: string };

const PHONE_KEY = 'demo-whatsapp-phone';
const POLL_MS = 5_000;
/** The longest WhatsApp text. Longer than 1000 is kept cut, after the emergency search. */
const TYPED_MAX = 4096;

const SUGGESTIONS = [
  'Oi',
  'Quero marcar uma consulta',
  'Qual o endereço?',
  'Posso tomar remédio antes?',
  'Quero falar com uma pessoa',
  'Estou com dor no peito',
];

const time = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** A new fictitious number for each visitor: area code 00, which does not exist. */
function randomDemoPhone(): string {
  const digits = () => String(Math.floor(Math.random() * 10_000)).padStart(4, '0');
  return `+55 00 9${digits()}-${digits()}`;
}

function readStoredPhone(): string {
  let phone = window.localStorage.getItem(PHONE_KEY);
  if (!phone) {
    phone = randomDemoPhone();
    window.localStorage.setItem(PHONE_KEY, phone);
  }
  return phone;
}

function subscribeStorage(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
}

async function post(path: string, body: unknown): Promise<ChatAnswer> {
  const result = (await postPublic(path, body)) as unknown as ChatAnswer;
  return result;
}

/**
 * The patient's side of a WhatsApp chat, talking to the real chatbot (CLAUDE.md, section 15).
 * Nothing is sent to any phone. The page polls for answers written by the team in the panel.
 */
export function WhatsAppSimulator() {
  // The visitor's number lives in the browser (localStorage); the server render has none yet.
  const storedPhone = useSyncExternalStore(subscribeStorage, readStoredPhone, () => '');
  const [chosenPhone, setChosenPhone] = useState<string | null>(null);
  const phone = chosenPhone ?? storedPhone;
  const [draftPhone, setDraftPhone] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!phone) return;
    let active = true;
    const poll = async () => {
      if (document.visibilityState !== 'visible') return;
      const answer = await post('/api/demo/whatsapp/conversation', { phone });
      if (active && answer.ok) setMessages(answer.messages);
    };
    const first = setTimeout(poll, 0);
    const timer = setInterval(poll, POLL_MS);
    return () => {
      active = false;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [phone]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  async function send(body: string) {
    const message = body.trim();
    if (!message || sending) return;
    setSending(true);
    setError(null);
    const answer = await post('/api/demo/whatsapp/messages', {
      phone,
      text: message,
      messageId: crypto.randomUUID(),
    });
    setSending(false);
    if (!answer.ok) {
      setError(answer.message);
      return;
    }
    setMessages(answer.messages);
    setText('');
  }

  function changePhone(event: React.FormEvent) {
    event.preventDefault();
    const next = (draftPhone ?? phone).trim();
    if (!next) return;
    window.localStorage.setItem(PHONE_KEY, next);
    setChosenPhone(next);
    setMessages([]);
    setError(null);
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={changePhone} aria-label="Número do paciente" className="flex items-end gap-2">
        <label className={`${ui.label} grow`}>
          <span className={ui.labelText}>Seu número (fictício, DDD 00)</span>
          <input
            className={ui.input}
            value={draftPhone ?? phone}
            onChange={(e) => setDraftPhone(e.target.value)}
            inputMode="tel"
            maxLength={30}
            // Enabled once the browser has loaded the saved number (after hydration).
            disabled={!phone}
          />
        </label>
        <button type="submit" className={ui.secondary} disabled={!phone}>
          Usar
        </button>
      </form>

      <section
        aria-label="Conversa no WhatsApp"
        className="flex flex-col overflow-hidden rounded-xl border border-slate-300"
      >
        <header className="bg-[#075e54] px-4 py-3 text-white">
          <p className="font-semibold">Consultório (simulação)</p>
          <p className="text-xs opacity-90">Nenhuma mensagem sai deste aparelho de mentira.</p>
        </header>
        <ol aria-label="Mensagens" className="flex min-h-72 flex-col gap-2 bg-[#e5ddd5] p-3">
          {messages.length === 0 && (
            <li className="self-center rounded-lg bg-white/80 px-3 py-2 text-sm text-slate-700">
              Escreva “oi” para começar.
            </li>
          )}
          {messages.map((m) => {
            const mine = m.from === 'patient';
            return (
              <li key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[85%] rounded-lg px-3 py-2 text-[15px] text-slate-900 shadow-sm ${
                    mine ? 'rounded-tr-none bg-[#dcf8c6]' : 'rounded-tl-none bg-white'
                  }`}
                >
                  {!mine && (
                    <p className="text-xs font-semibold text-[#075e54]">
                      {m.byBot ? 'Atendimento automático' : 'Equipe do consultório'}
                    </p>
                  )}
                  <MessageText body={m.body} />
                  <p className="mt-1 text-right text-xs text-slate-600">
                    {time.format(new Date(m.createdAt))}
                  </p>
                </div>
              </li>
            );
          })}
          <li ref={endRef} aria-hidden="true" />
        </ol>
        <form
          aria-label="Escrever mensagem"
          className="flex gap-2 border-t border-slate-300 bg-slate-100 p-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send(text);
          }}
        >
          <label className="sr-only" htmlFor="chat-text">
            Mensagem
          </label>
          <input
            id="chat-text"
            disabled={!phone}
            className={`${ui.input} grow`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={TYPED_MAX}
            placeholder="Mensagem"
            autoComplete="off"
          />
          <button type="submit" disabled={sending || !phone} className={ui.primary}>
            {sending ? 'Enviando…' : 'Enviar'}
          </button>
        </form>
      </section>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      <section aria-label="Sugestões" className="flex flex-col gap-2">
        <p className="text-sm font-medium">Sugestões para testar</p>
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="rounded-full border border-slate-300 bg-white px-3 py-2 text-sm"
              disabled={sending || !phone}
              onClick={() => void send(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
