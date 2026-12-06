import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { getInboxAlerts } from '@/modules/chatbot/conversations';
import { listAppointments, listFollowUps } from '@/modules/scheduling/appointments';
import { getConfig } from '@/shared/config/env';
import { DEMO_CLOCK_STEPS, getDemoClockOffset } from '@/shared/demo/clock';
import { formatDateTime, formatLongDate, localDaysRange, toLocalDate } from '@/shared/time/zoned';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { runDueJobsInline } from '@/app/_lib/jobs';
import { actorOf, PANEL_ROLES, panelNow } from './_lib/context';
import { panelPageLimited } from './_lib/rate-limit';
import { AppointmentCard } from './_ui/appointment-card';
import { DemoClockForm } from './_ui/demo-clock-form';
import { ui } from './_ui/styles';
import { DemoResetForm } from './_ui/demo-reset-form';
import { changeDemoClockAction, resetDemoAction } from './actions';

export const metadata: Metadata = { title: 'Painel' };

function count(n: number, one: string, many: string): string {
  return n === 0 ? `nenhuma ${one}` : n === 1 ? `1 ${one}` : `${n} ${many}`;
}

// The layout's check is not enough: Next.js can render a page without re-running its layout.
export default async function PanelPage() {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const config = getConfig();
  const now = await panelNow();
  // Without a worker (demo), opening the panel runs what is due (CLAUDE.md, section 15).
  await runDueJobsInline(now);

  const today = toLocalDate(now);
  const actor = actorOf(user);
  const items = await listAppointments(localDaysRange(today, today), { actor });
  const active = items.filter((item) => item.status !== 'cancelled');
  const { pendingConfirmations, noShows } = await listFollowUps(now, { actor });
  const inbox = await getInboxAlerts();

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      {config.demoMode && <DemoClock now={now} offsetMs={await getDemoClockOffset()} />}

      <section className={ui.section} aria-labelledby="today-title">
        <h1 id="today-title" className={ui.h1}>
          Hoje
        </h1>
        <p className="text-slate-700">
          {formatLongDate(today)} · {count(active.length, 'consulta', 'consultas')}
        </p>
        {items.length > 0 && (
          <ul className="flex flex-col gap-2">
            {items.map((item) => (
              <li key={item.id}>
                <AppointmentCard item={item} />
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Link href={`/painel/agenda/nova?data=${today}`} className={ui.primary}>
            Nova consulta
          </Link>
          <Link href="/painel/agenda?visao=semana" className={ui.secondary}>
            Ver a semana
          </Link>
        </div>
      </section>

      <section className={ui.section} aria-labelledby="pending-title">
        <h2 id="pending-title" className={ui.h2}>
          Confirmações pendentes
        </h2>
        <p className={ui.hint}>
          Consultas das próximas 48 horas que o paciente ainda não confirmou.
        </p>
        {pendingConfirmations.length === 0 ? (
          <p className="text-slate-600">Nenhuma pendente.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pendingConfirmations.map((item) => (
              <li key={item.id}>
                <AppointmentCard item={item} showDate />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={ui.section} aria-labelledby="inbox-title">
        <h2 id="inbox-title" className={ui.h2}>
          Mensagens para a equipe
        </h2>
        <p className={ui.hint}>Conversas de WhatsApp que esperam uma pessoa responder.</p>
        {inbox.waiting === 0 ? (
          <p className="text-slate-600">Nenhuma esperando.</p>
        ) : (
          <p className={inbox.emergencies > 0 ? 'font-semibold text-red-800' : 'text-slate-800'}>
            {count(inbox.waiting, 'conversa esperando', 'conversas esperando')}
            {inbox.emergencies > 0 && ` (${count(inbox.emergencies, 'urgência', 'urgências')})`}
          </p>
        )}
        <Link href="/painel/conversas" className={ui.secondary}>
          Abrir conversas
        </Link>
      </section>

      <section className={ui.section} aria-labelledby="no-shows-title">
        <h2 id="no-shows-title" className={ui.h2}>
          Faltas
        </h2>
        <p className={ui.hint}>Últimos 30 dias.</p>
        {noShows.length === 0 ? (
          <p className="text-slate-600">Nenhuma falta.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {noShows.map((item) => (
              <li key={item.id}>
                <AppointmentCard item={item} showDate />
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav aria-label="Atalhos" className="flex flex-col gap-2 text-sm">
        <Link href="/painel/lista-de-espera" className="text-brand-700 underline">
          Lista de espera
        </Link>
        {config.demoMode && (
          <Link href="/demo/whatsapp" className="text-brand-700 underline">
            Simulador de WhatsApp (converse como paciente)
          </Link>
        )}
        {config.demoMode && (
          <Link href="/demo/outbox" className="text-brand-700 underline">
            Caixa de saída simulada (mensagens que seriam enviadas)
          </Link>
        )}
        <Link href="/agendar" className="text-brand-700 underline">
          Abrir a página de agendamento online (pública)
        </Link>
      </nav>
    </main>
  );
}

function DemoClock({ now, offsetMs }: { now: Date; offsetMs: number }) {
  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4"
      aria-labelledby="clock-title"
    >
      <h2 id="clock-title" className={ui.h2}>
        Relógio da demonstração
      </h2>
      <p className="text-sm text-slate-800">
        Agora é {formatDateTime(now)}
        {offsetMs > 0 ? ' (tempo simulado, à frente do real)' : ' (horário real)'}. Avance o tempo
        para ver lembretes, confirmações e a lista de espera acontecerem.
      </p>
      <DemoClockForm
        action={changeDemoClockAction}
        steps={Object.entries(DEMO_CLOCK_STEPS).map(([value, { label }]) => ({ value, label }))}
        canReset={offsetMs > 0}
      />
      <p className="text-sm text-slate-800">
        Os dados de exemplo voltam sozinhos uma vez por dia. Para recomeçar agora:
      </p>
      <DemoResetForm action={resetDemoAction} />
    </section>
  );
}
