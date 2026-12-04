import type { Metadata } from 'next';
import Link from 'next/link';
import { BOOKING_ERROR_MESSAGES } from '@/modules/booking/service';
import { MODALITY_LABELS } from '@/modules/scheduling/availability-input';
import type { AppointmentStatus } from '@/modules/scheduling/schema';
import { formatDateTime, formatLongDate, formatTime, toLocalDate } from '@/shared/time/zoned';
import { getConfig } from '@/shared/config/env';
import { loadLink, param, publicPageAllowed } from '../../_lib/public';
import { LinkProblem, PublicMain, TooManyRequests } from '../../_ui/public-notices';
import { ui } from '../../_ui/styles';
import { CancelButton, ConfirmButton, CopyLink } from './link-actions';

/** The link is a key to the appointment: never indexed, never sent on as a referrer. */
export const metadata: Metadata = {
  title: 'Sua consulta',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

const STATUS_TEXT: Record<AppointmentStatus, string> = {
  scheduled: 'Marcada, aguardando sua confirmação',
  confirmed: 'Presença confirmada',
  cancelled: 'Cancelada',
  completed: 'Realizada',
  no_show: 'Encerrada',
};

const NOTICES = {
  marcada: 'Consulta marcada.',
  confirmada: 'Presença confirmada. Obrigado!',
  remarcada: 'Consulta remarcada.',
  cancelada: 'Consulta cancelada. O horário ficou livre para outra pessoa.',
} as const;

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function AppointmentLinkPage({ params, searchParams }: Props) {
  if (!(await publicPageAllowed())) return <TooManyRequests />;
  const { token } = await params;
  const query = await searchParams;
  const view = await loadLink(token);
  if (typeof view === 'string') return <LinkProblem message={view} />;

  const config = getConfig();
  const notice = (Object.keys(NOTICES) as (keyof typeof NOTICES)[]).find((key) =>
    param(query[key]),
  );
  const { permissions } = view;
  const day = toLocalDate(view.startsAt);
  const open = view.status === 'scheduled' || view.status === 'confirmed';

  return (
    <PublicMain>
      {notice && (
        <p role="status" className="rounded-lg bg-green-100 px-3 py-2 text-green-900">
          {NOTICES[notice]}
        </p>
      )}

      <section className={`${ui.card} flex flex-col gap-2`} aria-labelledby="appointment-title">
        <h1 id="appointment-title" className={ui.h1}>
          Sua consulta
        </h1>
        <p className="text-lg font-medium capitalize">{formatLongDate(day)}</p>
        <p className="text-lg">
          {formatTime(view.startsAt)} às {formatTime(view.endsAt)} (horário de Brasília)
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-600">Com</dt>
          <dd>{view.professionalName}</dd>
          <dt className="text-slate-600">Modalidade</dt>
          <dd>{MODALITY_LABELS[view.modality]}</dd>
          {view.meetingUrl && (
            <>
              <dt className="text-slate-600">Link da chamada</dt>
              <dd className="break-all">
                <a href={view.meetingUrl} rel="noreferrer" className="text-brand-700 underline">
                  {view.meetingUrl}
                </a>
                {config.demoMode && (
                  <span className="block text-slate-600">(link simulado na demonstração)</span>
                )}
              </dd>
            </>
          )}
          <dt className="text-slate-600">Situação</dt>
          <dd>{STATUS_TEXT[view.status]}</dd>
        </dl>
      </section>

      {open && (
        <section className={ui.section} aria-labelledby="actions-title">
          <h2 id="actions-title" className={ui.h2}>
            O que você quer fazer?
          </h2>
          {permissions.confirm === null && <ConfirmButton token={token} />}

          {permissions.reschedule === null ? (
            <Link href={`/consulta/${token}/remarcar`} className={ui.secondary}>
              Remarcar
            </Link>
          ) : (
            permissions.reschedule !== 'started' && (
              <p className={ui.hint}>Remarcar: {BOOKING_ERROR_MESSAGES[permissions.reschedule]}</p>
            )
          )}

          {permissions.cancel === null ? (
            <details>
              <summary className={`${ui.danger} block cursor-pointer list-none`}>
                Cancelar consulta
              </summary>
              <div className="mt-3 flex flex-col gap-2">
                <p className="text-sm text-slate-700">
                  O horário fica livre para outra pessoa. Isso não pode ser desfeito por aqui.
                </p>
                <CancelButton token={token} />
              </div>
            </details>
          ) : (
            permissions.cancel !== 'started' &&
            permissions.cancel !== permissions.reschedule && (
              <p className={ui.hint}>Cancelar: {BOOKING_ERROR_MESSAGES[permissions.cancel]}</p>
            )
          )}

          {permissions.cancel === null && (
            <p className={ui.hint}>
              Dá para cancelar ou remarcar por aqui até {formatDateTime(permissions.deadline)}.
              {permissions.reschedule === null &&
                ` Remarcações restantes: ${permissions.reschedulesLeft}.`}
            </p>
          )}
        </section>
      )}

      <section className={ui.section} aria-labelledby="keep-title">
        <h2 id="keep-title" className={ui.h2}>
          Guarde este link
        </h2>
        <p className="text-sm text-slate-700">
          É por ele que você confirma, remarca ou cancela, sem senha. Não compartilhe.
        </p>
        {config.demoMode && (
          <p className="text-sm text-slate-700">
            Na demonstração nenhuma mensagem real é enviada: a confirmação e os lembretes aparecem
            na{' '}
            <Link href="/demo/outbox" className="text-brand-700 underline">
              caixa de saída simulada
            </Link>
            .
          </p>
        )}
        <CopyLink url={`${config.appBaseUrl}/consulta/${token}`} />
      </section>
    </PublicMain>
  );
}
