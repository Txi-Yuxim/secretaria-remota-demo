import type { Metadata } from 'next';
import Link from 'next/link';
import { freeSlotsByDay, listPublicServiceTypes, visibleDays } from '@/modules/booking/service';
import { currentBookingConsent } from '@/modules/patients/consent';
import { MODALITY_LABELS } from '@/modules/scheduling/availability-input';
import { getSchedulingSettings } from '@/modules/settings/scheduling-settings';
import { formatLongDate, formatTime, type LocalDate } from '@/shared/time/zoned';
import { bookingContext, param, publicPageAllowed } from '../_lib/public';
import { DayStrip } from '../_ui/day-strip';
import { PublicMain, TooManyRequests } from '../_ui/public-notices';
import { ui } from '../_ui/styles';
import { BookingForm } from './booking-form';

export const metadata: Metadata = { title: 'Agendar consulta' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Public booking: type → day → time → contact and consent. Everything is read on the server
 * from the URL (`tipo`, `de`, `data`); only free start times are shown, never whose the others are.
 */
export default async function BookingPage({ searchParams }: { searchParams: SearchParams }) {
  if (!(await publicPageAllowed())) return <TooManyRequests />;
  const params = await searchParams;
  const ctx = await bookingContext();
  const consent = currentBookingConsent(ctx.config);

  if (!consent) {
    return (
      <PublicMain>
        <h1 className={ui.h1}>Agendar consulta</h1>
        <p>O agendamento online ainda não está disponível. Fale com o consultório.</p>
      </PublicMain>
    );
  }

  const [types, settings] = await Promise.all([listPublicServiceTypes(), getSchedulingSettings()]);
  const type = types.find((t) => t.id === param(params.tipo)) ?? null;

  return (
    <PublicMain>
      <h1 className={ui.h1}>Agendar consulta</h1>

      <section className={ui.section} aria-labelledby="type-title">
        <h2 id="type-title" className={ui.h2}>
          Tipo de consulta
        </h2>
        {types.length === 0 && <p>Nenhum tipo de consulta disponível no momento.</p>}
        <ul className="flex flex-col gap-2">
          {types.map((t) => (
            <li key={t.id}>
              <Link
                href={`/agendar?tipo=${t.id}`}
                aria-current={t.id === type?.id ? 'true' : undefined}
                className={`${ui.card} block aria-[current=true]:border-brand-600 aria-[current=true]:bg-brand-50`}
              >
                <span className="font-medium">{t.name}</span>
                <span className="block text-sm text-slate-600">
                  {t.durationMinutes} min · {MODALITY_LABELS[t.modality]}
                  {t.priceLabel && ` · ${t.priceLabel}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {type && (
        <DayAndTime
          typeId={type.id}
          durationMinutes={type.durationMinutes}
          requestedFrom={param(params.de) || null}
          requestedDay={param(params.data) || null}
          settings={settings}
          consent={consent}
        />
      )}
    </PublicMain>
  );
}

async function DayAndTime({
  typeId,
  durationMinutes,
  requestedFrom,
  requestedDay,
  settings,
  consent,
}: {
  typeId: string;
  durationMinutes: number;
  requestedFrom: LocalDate | null;
  requestedDay: LocalDate | null;
  settings: Awaited<ReturnType<typeof getSchedulingSettings>>;
  consent: { version: string; text: string };
}) {
  const ctx = await bookingContext();
  const range = visibleDays(requestedFrom, ctx.now, settings);
  const byDay = await freeSlotsByDay(
    { serviceType: { id: typeId, durationMinutes }, from: range.from, to: range.to, settings },
    ctx,
  );
  const day = requestedDay && byDay.has(requestedDay) ? requestedDay : null;
  const counts = new Map([...byDay].map(([d, slots]) => [d, slots.length]));
  const href = ({ de, data }: { de?: string; data?: string }) =>
    `/agendar?tipo=${typeId}${de ? `&de=${de}` : ''}${data ? `&data=${data}` : ''}`;

  return (
    <>
      <section className={ui.section} aria-labelledby="day-title">
        <h2 id="day-title" className={ui.h2}>
          Dia
        </h2>
        {byDay.size === 0 && (
          <p className="text-slate-700">Nenhum horário livre nestes dias. Veja os próximos.</p>
        )}
        <DayStrip days={counts} selected={day} range={range} href={href} />
      </section>

      {day && (
        <section className={ui.section} aria-labelledby="form-title">
          <h2 id="form-title" className="font-medium capitalize">
            {formatLongDate(day)}
          </h2>
          <BookingForm
            key={`${typeId}-${day}`}
            serviceTypeId={typeId}
            slots={byDay.get(day)!.map((slot) => ({
              iso: slot.toISOString(),
              label: formatTime(slot),
            }))}
            demoMode={ctx.config.demoMode}
            consent={consent}
          />
        </section>
      )}
    </>
  );
}
