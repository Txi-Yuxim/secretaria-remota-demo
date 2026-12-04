import type { Metadata } from 'next';
import Link from 'next/link';
import { BOOKING_ERROR_MESSAGES, BookingError } from '@/modules/booking/service';
import { getOfferView, type OfferView } from '@/modules/waitlist/service';
import { formatDateTime, formatLongDate, formatTime, toLocalDate } from '@/shared/time/zoned';
import { bookingContext, param, publicPageAllowed } from '../../_lib/public';
import { LinkProblem, PublicMain, TooManyRequests } from '../../_ui/public-notices';
import { ui } from '../../_ui/styles';
import { OfferButtons } from './offer-actions';

/** The link is a key to the offer: never indexed, never sent on as a referrer. */
export const metadata: Metadata = {
  title: 'Horário disponível',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

const CLOSED_TEXT: Record<Exclude<OfferView['status'], 'pending'>, string> = {
  accepted: 'Você já ficou com este horário. O link da consulta chegou na mensagem de confirmação.',
  declined: 'Você recusou este horário. Você continua na lista de espera.',
  expired: BOOKING_ERROR_MESSAGES.offer_expired,
  withdrawn: 'Este horário não está mais disponível.',
};

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function WaitlistOfferPage({ params, searchParams }: Props) {
  if (!(await publicPageAllowed())) return <TooManyRequests />;
  const { token } = await params;
  const query = await searchParams;
  let view: OfferView;
  try {
    view = await getOfferView(token, await bookingContext());
  } catch (error) {
    if (error instanceof BookingError)
      return <LinkProblem message={BOOKING_ERROR_MESSAGES[error.code]} />;
    throw error;
  }
  const open = view.status === 'pending' && !view.expired;
  const closedText =
    view.status === 'pending' ? BOOKING_ERROR_MESSAGES.offer_expired : CLOSED_TEXT[view.status];

  return (
    <PublicMain>
      {param(query.recusada) && (
        <p role="status" className="rounded-lg bg-green-100 px-3 py-2 text-green-900">
          Tudo certo. O horário vai para a próxima pessoa da lista.
        </p>
      )}
      <section className={`${ui.card} flex flex-col gap-2`} aria-labelledby="offer-title">
        <h1 id="offer-title" className={ui.h1}>
          Abriu um horário
        </h1>
        <p className="text-lg font-medium capitalize">
          {formatLongDate(toLocalDate(view.startsAt))}
        </p>
        <p className="text-lg">
          {formatTime(view.startsAt)} às {formatTime(view.endsAt)} (horário de Brasília)
        </p>
        <p className="text-sm text-slate-700">Com {view.professionalName}</p>
      </section>
      {open ? (
        <section className={ui.section} aria-labelledby="answer-title">
          <h2 id="answer-title" className={ui.h2}>
            Você quer este horário?
          </h2>
          <p className={ui.hint}>
            Responda até {formatDateTime(view.expiresAt)}. Depois disso, ele é oferecido à próxima
            pessoa da lista de espera.
          </p>
          <OfferButtons token={token} />
        </section>
      ) : (
        !param(query.recusada) && <p role="alert">{closedText}</p>
      )}
      <Link href="/agendar" className="text-brand-700 underline">
        Ver outros horários livres
      </Link>
    </PublicMain>
  );
}
