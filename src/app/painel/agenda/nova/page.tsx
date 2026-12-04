import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { getPatient } from '@/modules/patients/service';
import { MODALITY_LABELS } from '@/modules/scheduling/availability-input';
import { findFreeSlots, listServiceTypes } from '@/modules/scheduling/availability';
import { getConfig } from '@/shared/config/env';
import { systemClock } from '@/shared/clock';
import { formatLongDate, isLocalDate, toLocalDate } from '@/shared/time/zoned';
import { PANEL_ROLES, param, patientContext, uuidOrNull } from '../../_lib/context';
import { ActionForm } from '../../_ui/action-form';
import { Hidden, SelectField } from '../../_ui/fields';
import { SlotPicker } from '../../_ui/slot-picker';
import { ui } from '../../_ui/styles';
import { createAppointmentAction } from '../actions';
import { PatientPicker } from './patient-picker';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../../_lib/rate-limit';

export const metadata: Metadata = { title: 'Nova consulta' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function NewAppointmentPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const params = await searchParams;
  const now = systemClock.now();
  const date = isLocalDate(param(params.data)) ? param(params.data) : toLocalDate(now);
  const types = await listServiceTypes({ activeOnly: true });

  if (types.length === 0) {
    return (
      <main className="flex flex-col gap-4 px-4 py-6">
        <h1 className={ui.h1}>Nova consulta</h1>
        <p>
          Antes, cadastre um tipo de consulta e os horários em{' '}
          <Link href="/painel/minha-agenda" className="text-brand-700 underline">
            Minha agenda
          </Link>
          .
        </p>
      </main>
    );
  }

  const type = types.find((t) => t.id === uuidOrNull(param(params.tipo))) ?? types[0]!;
  const config = getConfig();
  const slots = await findFreeSlots({ serviceType: type, from: date, to: date, now }, config);
  const patientId = uuidOrNull(param(params.paciente));
  const patient = patientId ? await getPatient(patientId, patientContext(user)) : null;

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <h1 className={ui.h1}>Nova consulta</h1>

      <form className="flex flex-col gap-3" aria-label="Data e tipo">
        {patient && <input type="hidden" name="paciente" value={patient.id} />}
        <label className={ui.label}>
          <span className={ui.labelText}>Data</span>
          <input type="date" name="data" defaultValue={date} required className={ui.input} />
        </label>
        <SelectField
          label="Tipo de consulta"
          name="tipo"
          defaultValue={type.id}
          options={types.map((t) => ({
            value: t.id,
            label: `${t.name} (${t.durationMinutes} min)`,
          }))}
        />
        <button className={ui.secondary}>Ver horários livres</button>
      </form>

      <ActionForm
        action={createAppointmentAction}
        submitLabel="Marcar consulta"
        pendingLabel="Marcando…"
        ariaLabel="Marcar consulta"
        className="flex flex-col gap-6"
      >
        <p className="font-medium">
          {formatLongDate(date)} · {type.name}
        </p>
        <Hidden name="date" value={date} />
        <Hidden name="serviceTypeId" value={type.id} />
        <SlotPicker slots={slots} selected={param(params.hora)} />
        <SelectField
          label="Modalidade"
          name="modality"
          defaultValue={type.modality}
          options={Object.entries(MODALITY_LABELS).map(([value, label]) => ({ value, label }))}
        />
        <PatientPicker
          demoMode={config.demoMode}
          initial={patient ? { id: patient.id, name: patient.name } : null}
        />
      </ActionForm>
    </main>
  );
}
