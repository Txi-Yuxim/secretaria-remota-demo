import Link from 'next/link';
import { demoModeFromEnv } from '@/shared/config/env';

export default function HomePage() {
  const demo = demoModeFromEnv();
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
      {demo && (
        <section
          aria-labelledby="demo-title"
          className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-slate-800"
        >
          <h2 id="demo-title" className="text-base font-semibold">
            Como usar a demonstração
          </h2>
          <p>
            Tudo aqui é fictício: pacientes, telefones (DDD 00) e mensagens. Nenhuma mensagem sai de
            verdade, e os dados voltam ao exemplo uma vez por dia.
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            <li>
              No painel, entre como médica ou secretária com um toque, sem senha para decorar.
            </li>
            <li>
              <Link href="/demo/whatsapp" className="text-brand-700 underline">
                Simulador de WhatsApp
              </Link>
              : converse como paciente com o atendimento automático.
            </li>
            <li>
              <Link href="/demo/outbox" className="text-brand-700 underline">
                Caixa de saída simulada
              </Link>
              : as mensagens que seriam enviadas (confirmações e lembretes).
            </li>
          </ul>
          <p>Não digite nome, telefone, e-mail ou CPF reais.</p>
        </section>
      )}
    </main>
  );
}
