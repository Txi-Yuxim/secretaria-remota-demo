import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatPhone } from '@/modules/patients/format';
import { listDemoOutbox } from '@/modules/notifications/send';
import { TEMPLATE_LABELS } from '@/modules/notifications/templates';
import { getConfig } from '@/shared/config/env';
import { appNow } from '@/shared/demo/clock';
import { formatDateTime } from '@/shared/time/zoned';
import { runDueJobsInline } from '../../_lib/jobs';
import { publicPageAllowed } from '../../_lib/public';
import { PublicMain, TooManyRequests } from '../../_ui/public-notices';
import { ui } from '../../_ui/styles';

export const metadata: Metadata = {
  title: 'Caixa de saída simulada',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/** How many messages the page shows (newest first). */
const SHOWN = 50;

const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

/** The message text with its links clickable (a trailing period is not part of the link). */
function MessageText({ body }: { body: string }) {
  return (
    <p className="whitespace-pre-wrap break-words">
      {body.split(URL_PATTERN).map((part, index) => {
        if (index % 2 === 0) return part;
        const url = part.replace(/[.,]$/, '');
        return (
          <span key={index}>
            <a href={url} className="text-sky-800 underline">
              {url}
            </a>
            {part.slice(url.length)}
          </span>
        );
      })}
    </p>
  );
}

/**
 * The demo's simulated outbox (CLAUDE.md, section 15): every message the system would have sent,
 * shown as it would look on the patient's phone. Nothing here was sent to anyone. Only exists
 * with DEMO_MODE=true, where every contact is fictitious.
 */
export default async function DemoOutboxPage() {
  const config = getConfig();
  if (!config.demoMode) notFound();
  if (!(await publicPageAllowed())) return <TooManyRequests />;
  const now = await appNow(config);
  await runDueJobsInline(now);
  const messages = await listDemoOutbox(SHOWN);

  return (
    <PublicMain>
      <h1 className={ui.h1}>Caixa de saída simulada</h1>
      <p className="text-sm text-slate-700">
        Mensagens que o sistema teria enviado por WhatsApp ou e-mail. Na demonstração nada sai
        daqui: nenhuma mensagem real é enviada. Relógio da demonstração: {formatDateTime(now)}.
      </p>
      <Link href="/painel" className="text-sm text-brand-700 underline">
        Voltar ao painel (botão “Avançar o tempo”)
      </Link>
      {messages.length === 0 ? (
        <p className="text-slate-600">
          Nenhuma mensagem ainda. Marque uma consulta para ver a primeira.
        </p>
      ) : (
        <ol aria-label="Mensagens" className="flex flex-col gap-4 rounded-xl bg-[#e5ddd5] p-3">
          {messages.map((message) => (
            <li key={message.id} className="flex flex-col items-end gap-1">
              <p className="text-xs text-slate-700">
                {message.channel === 'whatsapp'
                  ? `WhatsApp para ${formatPhone(message.recipient)}`
                  : `E-mail para ${message.recipient}`}{' '}
                · {TEMPLATE_LABELS[message.templateKey] ?? message.templateKey}
              </p>
              <article
                aria-label={TEMPLATE_LABELS[message.templateKey] ?? 'Mensagem'}
                className="max-w-[90%] rounded-lg rounded-tr-none bg-[#dcf8c6] px-3 py-2 text-[15px] text-slate-900 shadow-sm"
              >
                <MessageText body={message.body} />
                <p className="mt-1 text-right text-xs text-slate-600">
                  {formatDateTime(message.createdAt)}
                </p>
              </article>
            </li>
          ))}
        </ol>
      )}
    </PublicMain>
  );
}
