import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 px-4 py-10">
      <h1 className="text-2xl font-semibold">Secretária Remota (DEMO)</h1>
      <p className="text-slate-700">
        Agenda do consultório, agendamento online, lembretes e atendimento de dúvidas frequentes.
      </p>
      <Link
        href="/agendar"
        className="rounded-lg bg-brand-600 px-4 py-3 text-center font-medium text-white hover:bg-brand-700"
      >
        Agendar consulta
      </Link>
      <Link
        href="/entrar"
        className="rounded-lg border border-slate-300 px-4 py-3 text-center font-medium text-slate-900 hover:bg-slate-100"
      >
        Entrar no painel
      </Link>
    </main>
  );
}
