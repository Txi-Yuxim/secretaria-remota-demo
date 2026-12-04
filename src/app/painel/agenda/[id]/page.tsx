import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/modules/auth/next';
import { patientLinkUrl } from '@/modules/booking/tokens';
import { formatPhone } from '@/modules/patients/format';
import { getAppointment } from '@/modules/scheduling/appointments';
import { MODALITY_LABELS } from '@/modules/scheduling/availability-input';
import { findFreeSlots, getServiceType, listServiceTypes } from '@/modules/scheduling/availability';
import { getConfig } from '@/shared/config/env';
import {
  formatDateTime,
  formatLongDate,
  formatTime,
  isLocalDate,
  toLocalDate,
} from '@/shared/time/zoned';
import { actorOf, PANEL_ROLES, param, uuidOrNull, panelNow } from '../../_lib/context';
import { ActionForm } from '../../_ui/action-form';
import { StatusBadge } from '../../_ui/appointment-card';
import { Hidden, SelectField } from '../../_ui/fields';
import { SlotPicker } from '../../_ui/slot-picker';
import { ui } from '../../_ui/styles';
import {
  cancelAppointmentAction,
  rescheduleAppointmentAction,
  setAppointmentStatusAction,
  updateAppointmentAction,
} from '../actions';
import { CopyLink } from '@/app/_ui/copy-link';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../../_lib/rate-limit';

export const metadata: Metadata = { title: 'Consulta' };

const SOURCE_LABELS = {
  panel: 'painel',
  public: 'agendamento online',
  import: 'importação',
  google: 'Google Agenda',
} as const;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function AppointmentPage({ params, searchParams }: Props) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const id = uuidOrNull((await params).id);
  const query = await searchParams;
  const item = id
    ? await getAppointment(id, { actor: actorOf(user), demoMode: getConfig().demoMode })
    : null;
  if (!item) notFound();

  const now = await panelNow();
  const open = item.status === 'scheduled' || item.status === 'confirmed';
  const started = item.startsAt <= now;
  const day = toLocalDate(item.startsAt);
  const notice = param(query.criada)
    ? 'Consulta marcada.'
    : param(query.remarcada)
      ? 'Consulta remarcada.'
      : null;

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <Link href={`/painel/agenda?data=${day}`} className="text-sm text-brand-700 underline">
        ← Agenda de {formatLongDate(day)}
      </Link>
      {notice && (
        <p role="status" className="rounded-lg bg-green-100 px-3 py-2 text-green-900">
          {notice}
        </p>
      )}

      <section className={`${ui.card} flex flex-col gap-2`} aria-label="Consulta">
        <div className="flex items-center justify-between gap-2">
          <h1 className={ui.h1}>
            {formatTime(item.startsAt)}–{formatTime(item.endsAt)}
          </h1>
          <StatusBadge status={item.status} />
        </div>
        <p className="text-slate-700">{formatLongDate(day)}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-600">Paciente</dt>
          <dd>
            <Link href={`/painel/pacientes/${item.patientId}`} className="text-brand-700 underline">
              {item.patientName}
            </Link>
          </dd>
          <dt className="text-slate-600">Telefone</dt>
          <dd>{formatPhone(item.patientPhone)}</dd>
          <dt className="text-slate-600">Tipo</dt>
          <dd>{item.serviceTypeName}</dd>
          <dt className="text-slate-600">Modalidade</dt>
          <dd>{MODALITY_LABELS[item.modality]}</dd>
          {item.modality === 'online' && (
            <>
              <dt className="text-slate-600">Link</dt>
              <dd className="break-all">{item.meetingUrl ?? 'nenhum link configurado'}</dd>
            </>
          )}
          <dt className="text-slate-600">Origem</dt>
          <dd>{SOURCE_LABELS[item.source]}</dd>
          {item.rescheduleCount > 0 && (
            <>
              <dt className="text-slate-600">Remarcações</dt>
              <dd>{item.rescheduleCount}</dd>
            </>
          )}
        </dl>
      </section>

      {open && (
        <section className={ui.section} aria-labelledby="patient-link-title">
          <h2 id="patient-link-title" className={ui.h2}>
            Link do paciente
          </h2>
          <p className={ui.hint}>
            Por ele o paciente confirma, remarca ou cancela, sem senha. É o mesmo link das
            mensagens. Envie só para o próprio paciente.
          </p>
          <CopyLink url={patientLinkUrl(item, getConfig())} label="Link do paciente" />
        </section>
      )}

      {open && (
        <>
          <section className={ui.section} aria-labelledby="status-title">
            <h2 id="status-title" className={ui.h2}>
              Situação
            </h2>
            <div className="flex flex-wrap gap-2">
              {item.status === 'scheduled' && (
                <StatusButton id={item.id} status="confirmed" label="Confirmar presença" />
              )}
              {started && <StatusButton id={item.id} status="completed" label="Marcar realizada" />}
              {started && <StatusButton id={item.id} status="no_show" label="Marcar falta" />}
            </div>
          </section>

          {!started && (
            <Reschedule
              id={item.id}
              serviceTypeId={item.serviceTypeId}
              date={isLocalDate(param(query.data)) ? param(query.data) : day}
              now={now}
            />
          )}

          <EditForm id={item.id} serviceTypeId={item.serviceTypeId} modality={item.modality} />

          <section className={ui.section} aria-labelledby="cancel-title">
            <h2 id="cancel-title" className={ui.h2}>
              Cancelar
            </h2>
            <details className="flex flex-col gap-2">
              <summary className={`${ui.danger} cursor-pointer list-none`}>
                Cancelar consulta
              </summary>
              <div className="mt-3 flex flex-col gap-2">
                <p className="text-sm text-slate-700">
                  O horário de {formatDateTime(item.startsAt)} fica livre para outra pessoa.
                </p>
                <ActionForm
                  action={cancelAppointmentAction}
                  submitLabel="Confirmar cancelamento"
                  pendingLabel="Cancelando…"
                  submitClassName={ui.danger}
                >
                  <Hidden name="id" value={item.id} />
                </ActionForm>
              </div>
            </details>
          </section>
        </>
      )}
    </main>
  );
}

function StatusButton({ id, status, label }: { id: string; status: string; label: string }) {
  return (
    <ActionForm
      action={setAppointmentStatusAction}
      submitLabel={label}
      submitClassName={ui.secondary}
      className="flex flex-col gap-1"
    >
      <Hidden name="id" value={id} />
      <Hidden name="status" value={status} />
    </ActionForm>
  );
}

async function Reschedule({
  id,
  serviceTypeId,
  date,
  now,
}: {
  id: string;
  serviceTypeId: string;
  date: string;
  now: Date;
}) {
  const type = await getServiceType(serviceTypeId);
  const slots = type
    ? await findFreeSlots(
        { serviceType: type, from: date, to: date, now, excludeAppointmentId: id },
        getConfig(),
      )
    : [];
  return (
    <section className={ui.section} aria-labelledby="reschedule-title">
      <h2 id="reschedule-title" className={ui.h2}>
        Remarcar
      </h2>
      <form className="flex gap-2" aria-label="Data para remarcar">
        <input
          type="date"
          name="data"
          defaultValue={date}
          className={ui.input}
          aria-label="Nova data"
        />
        <button className={ui.secondary}>Ver</button>
      </form>
      <ActionForm
        action={rescheduleAppointmentAction}
        submitLabel="Remarcar"
        pendingLabel="Remarcando…"
        ariaLabel="Remarcar consulta"
      >
        <Hidden name="id" value={id} />
        <Hidden name="date" value={date} />
        <p className="font-medium">{formatLongDate(date)}</p>
        <SlotPicker slots={slots} />
      </ActionForm>
    </section>
  );
}

async function EditForm({
  id,
  serviceTypeId,
  modality,
}: {
  id: string;
  serviceTypeId: string;
  modality: string;
}) {
  // Active types, plus the current one even if it was deactivated meanwhile.
  const types = (await listServiceTypes()).filter((t) => t.active || t.id === serviceTypeId);
  return (
    <section className={ui.section} aria-labelledby="edit-title">
      <h2 id="edit-title" className={ui.h2}>
        Editar
      </h2>
      <ActionForm
        action={updateAppointmentAction}
        submitLabel="Salvar alterações"
        submitClassName={ui.secondary}
      >
        <Hidden name="id" value={id} />
        <SelectField
          label="Tipo de consulta"
          name="serviceTypeId"
          defaultValue={serviceTypeId}
          options={types.map((t) => ({
            value: t.id,
            label: `${t.name} (${t.durationMinutes} min)`,
          }))}
        />
        <SelectField
          label="Modalidade"
          name="modality"
          defaultValue={modality}
          options={Object.entries(MODALITY_LABELS).map(([value, label]) => ({ value, label }))}
        />
      </ActionForm>
    </section>
  );
}
