import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/modules/auth/next';
import { getConversation, MESSAGE_MAX } from '@/modules/chatbot/conversations';
import { serviceWindowOpen } from '@/modules/messaging/whatsapp-cloud/adapter';
import { formatPhone } from '@/modules/patients/format';
import { getConfig } from '@/shared/config/env';
import { formatDateTime } from '@/shared/time/zoned';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { actorOf, PANEL_ROLES, panelNow, uuidOrNull } from '../../_lib/context';
import { panelPageLimited } from '../../_lib/rate-limit';
import { ActionForm } from '../../_ui/action-form';
import { AutoRefresh } from '../../_ui/auto-refresh';
import { Hidden } from '../../_ui/fields';
import { ui } from '../../_ui/styles';
import {
  releaseConversationAction,
  replyConversationAction,
  takeConversationAction,
} from '../actions';
import { REASON_LABELS, STATE_BADGE, STATE_LABELS } from '../labels';

export const metadata: Metadata = { title: 'Conversa' };

type Props = { params: Promise<{ id: string }> };

const AUTHOR_LABELS = { patient: 'Paciente', bot: 'Atendimento automático', staff: 'Equipe' };

export default async function ConversationPage({ params }: Props) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const id = uuidOrNull((await params).id);
  const config = getConfig();
  const view = id
    ? await getConversation(id, { actor: actorOf(user), demoMode: config.demoMode })
    : null;
  if (!view) notFound();
  const now = await panelNow();
  const windowOpen = serviceWindowOpen(view.lastInboundAt, now);
  const mine = view.state === 'human' && view.takenBy === user.id;
  const urgent = view.handoffReason === 'emergency' && view.state === 'waiting_human';

  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <AutoRefresh />
      <Link href="/painel/conversas" className="text-sm text-brand-700 underline">
        ← Conversas
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className={ui.h1}>
          {view.patientNames.length > 0 ? view.patientNames.join(', ') : 'Sem cadastro'}
        </h1>
        <p className="text-slate-700">WhatsApp {formatPhone(view.phone)}</p>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_BADGE[view.state]}`}
          >
            {STATE_LABELS[view.state]}
          </span>
          {view.handoffReason && <span>Motivo: {REASON_LABELS[view.handoffReason]}</span>}
          {view.takenByName && view.state === 'human' && <span>· com {view.takenByName}</span>}
        </p>
      </div>
      {urgent && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-900">
          Palavra de risco nesta conversa. O texto de urgência já foi enviado. Assuma e entre em
          contato com o paciente agora.
        </p>
      )}

      <ol aria-label="Mensagens" className="flex flex-col gap-3 rounded-xl bg-[#e5ddd5] p-3">
        {view.messages.map((m) => {
          const patient = m.author === 'patient';
          return (
            <li
              key={m.id}
              className={`flex flex-col gap-1 ${patient ? 'items-start' : 'items-end'}`}
            >
              <p className="text-xs text-slate-700">
                {m.author === 'staff' && m.staffName
                  ? `Equipe: ${m.staffName}`
                  : AUTHOR_LABELS[m.author]}{' '}
                · {formatDateTime(m.createdAt)}
              </p>
              <p
                className={`max-w-[90%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-[15px] shadow-sm ${
                  patient ? 'rounded-tl-none bg-white' : 'rounded-tr-none bg-[#dcf8c6]'
                }`}
              >
                {m.body}
              </p>
            </li>
          );
        })}
      </ol>

      <section className={ui.section} aria-labelledby="reply-title">
        <h2 id="reply-title" className={ui.h2}>
          Responder
        </h2>
        {windowOpen ? (
          <ActionForm
            action={replyConversationAction}
            submitLabel="Enviar resposta"
            pendingLabel="Enviando…"
            ariaLabel="Responder ao paciente"
            resetOnSuccess
          >
            <Hidden name="id" value={view.id} />
            <label className={ui.label}>
              <span className={ui.labelText}>Mensagem</span>
              <textarea
                name="text"
                required
                maxLength={MESSAGE_MAX}
                rows={3}
                className={ui.input}
              />
              <span className={ui.hint}>
                {mine
                  ? 'O atendimento automático não responde enquanto a conversa estiver com você.'
                  : 'Ao responder, você assume a conversa e o atendimento automático para de responder.'}
                {config.demoMode && ' Na demonstração, a resposta aparece no simulador.'}
              </span>
            </label>
          </ActionForm>
        ) : (
          <p className="text-sm text-slate-700">
            Passaram mais de 24 horas desde a última mensagem do paciente: o WhatsApp só permite
            modelos aprovados. Ligue para ele ou aguarde uma nova mensagem.
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          {!mine && (
            <ActionForm
              action={takeConversationAction}
              submitLabel="Assumir conversa"
              pendingLabel="Assumindo…"
              submitClassName={ui.primary}
              ariaLabel="Assumir conversa"
            >
              <Hidden name="id" value={view.id} />
            </ActionForm>
          )}
          {view.state !== 'bot' && (
            <ActionForm
              action={releaseConversationAction}
              submitLabel="Devolver ao robô"
              pendingLabel="Devolvendo…"
              submitClassName={ui.secondary}
              ariaLabel="Devolver ao atendimento automático"
            >
              <Hidden name="id" value={view.id} />
            </ActionForm>
          )}
        </div>
      </section>
    </main>
  );
}
