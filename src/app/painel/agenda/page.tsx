import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { listAppointments } from '@/modules/scheduling/appointments';
import {
  findFreeSlots,
  getProfessionalId,
  listExceptions,
  listServiceTypes,
} from '@/modules/scheduling/availability';
import { getConfig } from '@/shared/config/env';
import { systemClock } from '@/shared/clock';
import {
  addDays,
  formatDateTime,
  formatDayMonth,
  formatLongDate,
  formatTime,
  isLocalDate,
  localDaysRange,
  startOfWeek,
  toLocalDate,
  weekdayOf,
  weekdayShort,
} from '@/shared/time/zoned';
import { actorOf, PANEL_ROLES, param, uuidOrNull } from '../_lib/context';
import { AppointmentCard } from '../_ui/appointment-card';
import { ui } from '../_ui/styles';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../_lib/rate-limit';

export const metadata: Metadata = { title: 'Agenda' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AgendaPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const params = await searchParams;
  const now = systemClock.now();
  const today = toLocalDate(now);
  const date = isLocalDate(param(params.data)) ? param(params.data) : today;
  const week = param(params.visao) === 'semana';

  const from = week ? startOfWeek(date) : date;
  const to = week ? addDays(from, 6) : date;
  const range = localDaysRange(from, to);
  const step = week ? 7 : 1;
  const link = (d: string, w = week) => `/painel/agenda?data=${d}${w ? '&visao=semana' : ''}`;

  const [items, blocks] = await Promise.all([
    listAppointments(range, { actor: actorOf(user) }),
    getProfessionalId().then((id) => listExceptions(id, range)),
  ]);

  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <div className="flex items-center justify-between gap-2">
        <h1 className={ui.h1}>Agenda</h1>
        <Link href={`/painel/agenda/nova?data=${date}`} className={ui.primary}>
          Nova consulta
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Visão">
        <Link
          href={link(date, false)}
          aria-current={!week ? 'page' : undefined}
          className={`${ui.secondary} py-2 aria-[current=page]:border-brand-600 aria-[current=page]:bg-brand-50`}
        >
          Dia
        </Link>
        <Link
          href={link(date, true)}
          aria-current={week ? 'page' : undefined}
          className={`${ui.secondary} py-2 aria-[current=page]:border-brand-600 aria-[current=page]:bg-brand-50`}
        >
          Semana
        </Link>
        <span className="flex-1" />
        <Link
          href={link(addDays(date, -step))}
          className={`${ui.secondary} py-2`}
          aria-label="Anterior"
        >
          ←
        </Link>
        <Link href={link(today)} className={`${ui.secondary} py-2`}>
          Hoje
        </Link>
        <Link
          href={link(addDays(date, step))}
          className={`${ui.secondary} py-2`}
          aria-label="Próximo"
        >
          →
        </Link>
      </div>

      <h2 className="text-base font-medium text-slate-700">
        {week ? `Semana de ${formatDayMonth(from)} a ${formatDayMonth(to)}` : formatLongDate(date)}
      </h2>

      {blocks
        .filter((b) => b.kind === 'block')
        .map((b) => (
          <p key={b.id} className="rounded-lg bg-slate-200 px-3 py-2 text-sm text-slate-800">
            Bloqueado{b.label ? ` (${b.label})` : ''}: {formatDateTime(b.startsAt)} até{' '}
            {formatDateTime(b.endsAt)}
          </p>
        ))}

      {week ? (
        <WeekView from={from} items={items} today={today} />
      ) : (
        <>
          <DayList items={items} />
          <FreeSlots date={date} now={now} typeParam={param(params.tipo)} />
        </>
      )}
    </main>
  );
}

function DayList({ items }: { items: Awaited<ReturnType<typeof listAppointments>> }) {
  if (items.length === 0) return <p className="text-slate-600">Nenhuma consulta neste dia.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={item.id}>
          <AppointmentCard item={item} />
        </li>
      ))}
    </ul>
  );
}

function WeekView({
  from,
  items,
  today,
}: {
  from: string;
  items: Awaited<ReturnType<typeof listAppointments>>;
  today: string;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  return (
    <ol className="flex flex-col gap-4">
      {days.map((day) => {
        const dayItems = items.filter((item) => toLocalDate(item.startsAt) === day);
        const active = dayItems.filter((item) => item.status !== 'cancelled').length;
        return (
          <li key={day} className="flex flex-col gap-2">
            <Link
              href={`/painel/agenda?data=${day}`}
              className="flex items-baseline justify-between border-b border-slate-200 pb-1"
            >
              <span className={`font-medium ${day === today ? 'text-brand-700' : ''}`}>
                {weekdayShort(weekdayOf(day))} {formatDayMonth(day)}
                {day === today ? ' · hoje' : ''}
              </span>
              <span className="text-sm text-slate-600">
                {active === 0 ? 'livre' : active === 1 ? '1 consulta' : `${active} consultas`}
              </span>
            </Link>
            {dayItems.length > 0 && <DayList items={dayItems} />}
          </li>
        );
      })}
    </ol>
  );
}

/** Free start times of the day for one service type, each a shortcut to a new appointment. */
async function FreeSlots({ date, now, typeParam }: { date: string; now: Date; typeParam: string }) {
  const types = await listServiceTypes({ activeOnly: true });
  if (types.length === 0) {
    return (
      <p className={ui.hint}>
        Cadastre um tipo de consulta em <Link href="/painel/minha-agenda">Minha agenda</Link> para
        ver os horários livres.
      </p>
    );
  }
  const selectedId = uuidOrNull(typeParam);
  const type = types.find((t) => t.id === selectedId) ?? types[0]!;
  const slots = await findFreeSlots(
    { serviceType: type, from: date, to: date, now, settings: undefined },
    getConfig(),
  );
  return (
    <section className={ui.section} aria-labelledby="free-slots">
      <h2 id="free-slots" className={ui.h2}>
        Horários livres
      </h2>
      <form className="flex gap-2" aria-label="Tipo de consulta dos horários livres">
        <input type="hidden" name="data" value={date} />
        <select
          name="tipo"
          defaultValue={type.id}
          className={ui.input}
          aria-label="Tipo de consulta"
        >
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.durationMinutes} min)
            </option>
          ))}
        </select>
        <button className={ui.secondary}>Ver</button>
      </form>
      {slots.length === 0 ? (
        <p className="text-slate-600">Nenhum horário livre para este tipo neste dia.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {slots.map((slot) => (
            <li key={slot.toISOString()}>
              <Link
                href={`/painel/agenda/nova?data=${date}&tipo=${type.id}&hora=${formatTime(slot)}`}
                className="block rounded-lg border border-brand-600 px-3 py-2 font-mono text-brand-700 hover:bg-brand-50"
              >
                {formatTime(slot)}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className={ui.hint}>
        Os horários livres seguem as regras da agenda (antecedência mínima e intervalo entre
        consultas). No painel também dá para marcar um encaixe em outro horário.
      </p>
    </section>
  );
}
