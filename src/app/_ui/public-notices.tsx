import Link from 'next/link';
import { ui } from './styles';

export function PublicMain({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-6">{children}</main>;
}

export function TooManyRequests() {
  return (
    <PublicMain>
      <h1 className={ui.h1}>Muitas solicitações</h1>
      <p role="alert">
        Recebemos muitas solicitações seguidas. Aguarde alguns minutos e tente de novo.
      </p>
    </PublicMain>
  );
}

/** A link that cannot be used. Says nothing about whether the appointment exists. */
export function LinkProblem({ message }: { message: string }) {
  return (
    <PublicMain>
      <h1 className={ui.h1}>Link da consulta</h1>
      <p role="alert">{message}</p>
      <Link href="/agendar" className="text-brand-700 underline">
        Marcar uma nova consulta
      </Link>
    </PublicMain>
  );
}
