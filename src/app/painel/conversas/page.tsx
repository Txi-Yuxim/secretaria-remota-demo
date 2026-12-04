import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { listConversations } from '@/modules/chatbot/conversations';
import { formatPhone } from '@/modules/patients/format';
import { getConfig } from '@/shared/config/env';
import { formatDateTime } from '@/shared/time/zoned';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { actorOf, PANEL_ROLES } from '../_lib/context';
import { panelPageLimited } from '../_lib/rate-limit';
import { AutoRefresh } from '../_ui/auto-refresh';
import { ui } from '../_ui/styles';
import { REASON_LABELS, STATE_BADGE, STATE_LABELS } from './labels';

export const metadata: Metadata = { title: 'Conversas' };

/** The WhatsApp inbox: conversations waiting for a person first, emergencies on top. */
export default async function ConversationsPage() {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const items = await listConversations({ actor: actorOf(user) });

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <AutoRefresh />
      <h1 className={ui.h1}>Conversas</h1>
      <p className="text-sm text-slate-700">
        Mensagens de WhatsApp. O atendimento automático responde dúvidas frequentes e marca, remarca
        ou cancela consultas; quando não entende, quando o paciente pede ou quando é urgência, a
        conversa vem para cá. Assuma para responder.
      </p>
      {getConfig().demoMode && (
        <p className="text-sm">
          <Link href="/demo/whatsapp" className="text-brand-700 underline">
            Abrir o simulador de WhatsApp (escreva como se fosse um paciente)
          </Link>
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-slate-600">Nenhuma conversa ainda.</p>
      ) : (
        <ul aria-label="Conversas" className="flex flex-col gap-2">
          {items.map((item) => {
            const urgent = item.handoffReason === 'emergency' && item.state === 'waiting_human';
            const who =
              item.patientNames.length > 0 ? item.patientNames.join(', ') : 'Sem cadastro';
            return (
              <li key={item.id}>
                <Link
                  href={`/painel/conversas/${item.id}`}
                  className={`${ui.card} flex flex-col gap-1 ${urgent ? 'border-red-400 bg-red-50' : ''}`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-medium">
                      {who} · {formatPhone(item.phone)}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATE_BADGE[item.state]}`}
                    >
                      {STATE_LABELS[item.state]}
                    </span>
                  </span>
                  {item.handoffReason && (
                    <span
                      className={`text-sm ${urgent ? 'font-semibold text-red-800' : 'text-slate-700'}`}
                    >
                      Motivo: {REASON_LABELS[item.handoffReason]}
                      {item.takenByName ? ` · com ${item.takenByName}` : ''}
                    </span>
                  )}
                  <span className="text-xs text-slate-600">
                    Última mensagem: {formatDateTime(item.lastMessageAt)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
