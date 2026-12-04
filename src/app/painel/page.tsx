import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { listAppointments } from '@/modules/scheduling/appointments';
import { systemClock } from '@/shared/clock';
import { formatLongDate, localDaysRange, toLocalDate } from '@/shared/time/zoned';
import { actorOf, PANEL_ROLES } from './_lib/context';
import { AppointmentCard } from './_ui/appointment-card';
import { ui } from './_ui/styles';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from './_lib/rate-limit';

export const metadata: Metadata = { title: 'Painel' };

// The layout's check is not enough: Next.js can render a page without re-running its layout.
export default async function PanelPage() {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const today = toLocalDate(systemClock.now());
  const items = await listAppointments(localDaysRange(today, today), { actor: actorOf(user) });
  const active = items.filter((item) => item.status !== 'cancelled');

  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <h1 className={ui.h1}>Hoje</h1>
      <p className="text-slate-700">
        {formatLongDate(today)} ·{' '}
        {active.length === 0
          ? 'nenhuma consulta'
          : active.length === 1
            ? '1 consulta'
            : `${active.length} consultas`}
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
      <Link href="/agendar" className="text-sm text-brand-700 underline">
        Abrir a página de agendamento online (pública)
      </Link>
    </main>
  );
}
