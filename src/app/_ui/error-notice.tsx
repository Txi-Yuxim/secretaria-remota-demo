'use client';

import Link from 'next/link';
import { digestCode } from '@/shared/logger';

/**
 * What an error page shows: a fixed text, never the error's message (a server error's message
 * never reaches the browser in production, but a client error's could), and the short code that
 * the server log also carries, so a report can be matched with it.
 */
export function ErrorNotice({
  error,
  reset,
  title = 'Algo deu errado',
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  title?: string;
}) {
  const code = digestCode(error.digest);
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-10 text-center">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p role="alert" className="text-slate-800">
        Não foi possível carregar esta tela. Tente de novo em instantes.
      </p>
      {code && <p className="text-sm text-slate-600">Código do erro: {code}</p>}
      {reset && (
        <button
          type="button"
          onClick={reset}
          className="mx-auto rounded-lg border border-slate-300 bg-white px-4 py-3 font-medium"
        >
          Tentar de novo
        </button>
      )}
      <Link href="/" className="text-brand-700 underline">
        Voltar ao início
      </Link>
    </main>
  );
}
