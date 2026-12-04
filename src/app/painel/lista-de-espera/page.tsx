import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { listServiceTypes } from '@/modules/scheduling/availability';
import { listWaitlist, MAX_WINDOW_DAYS } from '@/modules/waitlist/service';
import { getConfig } from '@/shared/config/env';
import { addDays, formatDateTime, formatLocalDate, toLocalDate } from '@/shared/time/zoned';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { runDueJobsInline } from '@/app/_lib/jobs';
import { actorOf, PANEL_ROLES, panelNow } from '../_lib/context';
import { panelPageLimited } from '../_lib/rate-limit';
import { ActionForm } from '../_ui/action-form';
import { Hidden, SelectField, TextField } from '../_ui/fields';
import { ui } from '../_ui/styles';
import { PatientPicker } from '../agenda/nova/patient-picker';
import { addToWaitlistAction, removeFromWaitlistAction } from './actions';

export const metadata: Metadata = { title: 'Lista de espera' };

export default async function WaitlistPage() {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const now = await panelNow();
  await runDueJobsInline(now);
  const today = toLocalDate(now);
  const items = await listWaitlist({ actor: actorOf(user) });
  const types = await listServiceTypes({ activeOnly: true });

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <h1 className={ui.h1}>Lista de espera</h1>
      <p className="text-sm text-slate-700">
        Quando uma consulta é cancelada ou remarcada, o horário é oferecido por mensagem ao primeiro
        da fila cujo período combina. Sem resposta no prazo (Configurações), ele vai para o próximo.
      </p>

      <section className={ui.section} aria-labelledby="queue-title">
        <h2 id="queue-title" className={ui.h2}>
          Na fila ({items.length})
        </h2>
        {items.length === 0 ? (
          <p className="text-slate-600">Ninguém na lista de espera.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {items.map((item, index) => (
              <li key={item.id} className={`${ui.card} flex flex-col gap-2`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">
                    {index + 1}.{' '}
                    <Link
                      href={`/painel/pacientes/${item.patientId}`}
                      className="text-brand-700 underline"
                    >
                      {item.patientName}
                    </Link>
                  </p>
                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-900">
                    {item.offer ? 'Horário oferecido' : 'Aguardando'}
                  </span>
                </div>
                <p className="text-sm text-slate-700">
                  {item.serviceTypeName} · de {formatLocalDate(toLocalDate(item.windowStart))} a{' '}
                  {formatLocalDate(toLocalDate(new Date(item.windowEnd.getTime() - 1)))}
                </p>
                {item.offer && (
                  <p className="text-sm text-slate-700">
                    Oferecido: {formatDateTime(item.offer.startsAt)} · responder até{' '}
                    {formatDateTime(item.offer.expiresAt)}
                  </p>
                )}
                <ActionForm
                  action={removeFromWaitlistAction}
                  submitLabel="Tirar da lista"
                  pendingLabel="Tirando…"
                  submitClassName={ui.danger}
                  ariaLabel={`Tirar ${item.patientName} da lista`}
                >
                  <Hidden name="id" value={item.id} />
                </ActionForm>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className={ui.section} aria-labelledby="add-title">
        <h2 id="add-title" className={ui.h2}>
          Colocar na lista
        </h2>
        {types.length === 0 ? (
          <p className="text-slate-600">Cadastre antes um tipo de consulta em Minha agenda.</p>
        ) : (
          <ActionForm
            action={addToWaitlistAction}
            submitLabel="Colocar na lista"
            ariaLabel="Colocar na lista de espera"
            resetOnSuccess
          >
            <PatientPicker demoMode={getConfig().demoMode} initial={null} allowNew={false} />
            <p className={ui.hint}>
              Paciente novo? Cadastre antes em{' '}
              <Link href="/painel/pacientes/novo" className="text-brand-700 underline">
                Pacientes
              </Link>
              .
            </p>
            <SelectField
              label="Tipo de consulta"
              name="serviceTypeId"
              options={types.map((t) => ({
                value: t.id,
                label: `${t.name} (${t.durationMinutes} min)`,
              }))}
            />
            <div className="grid grid-cols-2 gap-2">
              <TextField
                label="De (data)"
                name="from"
                type="date"
                required
                defaultValue={today}
                min={today}
              />
              <TextField
                label="Até (data)"
                name="to"
                type="date"
                required
                defaultValue={addDays(today, 14)}
                min={today}
                max={addDays(today, MAX_WINDOW_DAYS)}
              />
            </div>
          </ActionForm>
        )}
      </section>
    </main>
  );
}
