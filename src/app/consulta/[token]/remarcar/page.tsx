import type { Metadata } from 'next';
import Link from 'next/link';
import { startsInsideChangeDeadline } from '@/modules/booking/policy';
import { BOOKING_ERROR_MESSAGES, freeSlotsByDay, visibleDays } from '@/modules/booking/service';
import { getSchedulingSettings } from '@/modules/settings/scheduling-settings';
import { formatLongDate, formatTime, toLocalDate } from '@/shared/time/zoned';
import { bookingContext, loadLink, param, publicPageAllowed } from '../../../_lib/public';
import { DayStrip } from '../../../_ui/day-strip';
import { backLinkClass } from '../../../_ui/home-link';
import { LinkProblem, PublicMain, TooManyRequests } from '../../../_ui/public-notices';
import { ui } from '../../../_ui/styles';
import { RescheduleForm } from '../link-actions';

export const metadata: Metadata = {
  title: 'Remarcar consulta',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** New time for the same appointment: same type and length, only the free times. */
export default async function ReschedulePage({ params, searchParams }: Props) {
  if (!(await publicPageAllowed())) return <TooManyRequests />;
  const { token } = await params;
  const query = await searchParams;
  const view = await loadLink(token);
  if (typeof view === 'string') return <LinkProblem message={view} />;

  const back = (
    <Link href={`/consulta/${token}`} className={backLinkClass}>
      ← Voltar para a consulta
    </Link>
  );
  if (view.permissions.reschedule) {
    return (
      <PublicMain>
        {back}
        <h1 className={ui.h1}>Remarcar consulta</h1>
        <p role="alert">{BOOKING_ERROR_MESSAGES[view.permissions.reschedule]}</p>
      </PublicMain>
    );
  }

  const ctx = await bookingContext();
  const settings = await getSchedulingSettings();
  const range = visibleDays(param(query.de) || null, ctx.now, settings);
  const byDay = await freeSlotsByDay(
    {
      serviceType: {
        id: view.serviceTypeId,
        durationMinutes: (view.endsAt.getTime() - view.startsAt.getTime()) / 60_000,
      },
      from: range.from,
      to: range.to,
      excludeAppointmentId: view.appointmentId,
      settings,
    },
    ctx,
  );
  const requested = param(query.data);
  const day = byDay.has(requested) ? requested : null;
  const current = toLocalDate(view.startsAt);
  const href = ({ de, data }: { de?: string; data?: string }) =>
    `/consulta/${token}/remarcar?${new URLSearchParams({
      ...(de ? { de } : {}),
      ...(data ? { data } : {}),
    })}`;

  return (
    <PublicMain>
      {back}
      <h1 className={ui.h1}>Remarcar consulta</h1>
      <p className="text-slate-700">
        Hoje marcada para <span className="capitalize">{formatLongDate(current)}</span>, às{' '}
        {formatTime(view.startsAt)}. Escolha o novo dia e horário.
      </p>
      <section className={ui.section} aria-labelledby="day-title">
        <h2 id="day-title" className={ui.h2}>
          Dia
        </h2>
        {byDay.size === 0 && (
          <p className="text-slate-700">Nenhum horário livre nestes dias. Veja os próximos.</p>
        )}
        <DayStrip
          days={new Map([...byDay].map(([d, slots]) => [d, slots.length]))}
          selected={day}
          range={range}
          href={href}
        />
      </section>
      {day && (
        <section className={ui.section} aria-labelledby="time-title">
          <h2 id="time-title" className="font-medium capitalize">
            {formatLongDate(day)}
          </h2>
          <RescheduleForm
            key={day}
            token={token}
            slots={byDay.get(day)!.map((slot) => ({
              iso: slot.toISOString(),
              label: formatTime(slot),
              insideDeadline: startsInsideChangeDeadline(slot, settings, ctx.now),
            }))}
            deadlineHours={settings.cancelDeadlineHours}
          />
        </section>
      )}
    </PublicMain>
  );
}
