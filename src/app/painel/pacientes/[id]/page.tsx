import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/modules/auth/next';
import { getPatient } from '@/modules/patients/service';
import { listPatientAppointments } from '@/modules/scheduling/appointments';
import { getConfig } from '@/shared/config/env';
import { systemClock } from '@/shared/clock';
import { formatLongDate, toLocalDate } from '@/shared/time/zoned';
import { PANEL_ROLES, patientContext, uuidOrNull } from '../../_lib/context';
import { ActionForm } from '../../_ui/action-form';
import { AppointmentCard } from '../../_ui/appointment-card';
import { Hidden } from '../../_ui/fields';
import { ui } from '../../_ui/styles';
import { updatePatientAction } from '../actions';
import { PatientFields } from '../_patient-fields';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../../_lib/rate-limit';

export const metadata: Metadata = { title: 'Paciente' };

export default async function PatientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const id = uuidOrNull((await params).id);
  // Audited as a read of patient data.
  const patient = id ? await getPatient(id, patientContext(user)) : null;
  if (!patient) notFound();
  const upcoming = await listPatientAppointments(patient.id, systemClock.now());

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <Link href="/painel/pacientes" className="text-sm text-brand-700 underline">
        ← Pacientes
      </Link>
      <h1 className={ui.h1}>{patient.name}</h1>

      <section className={ui.section} aria-labelledby="upcoming-title">
        <div className="flex items-center justify-between gap-2">
          <h2 id="upcoming-title" className={ui.h2}>
            Próximas consultas
          </h2>
          <Link href={`/painel/agenda/nova?paciente=${patient.id}`} className={ui.secondary}>
            Marcar consulta
          </Link>
        </div>
        {upcoming.length === 0 ? (
          <p className="text-slate-600">Nenhuma consulta marcada.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {upcoming.map((item) => (
              <li key={item.id} className="flex flex-col gap-1">
                <span className="text-sm text-slate-600">
                  {formatLongDate(toLocalDate(item.startsAt))}
                </span>
                <AppointmentCard item={item} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={ui.section} aria-labelledby="data-title">
        <h2 id="data-title" className={ui.h2}>
          Dados de cadastro
        </h2>
        <ActionForm action={updatePatientAction} submitLabel="Salvar" ariaLabel="Dados do paciente">
          <Hidden name="id" value={patient.id} />
          <PatientFields patient={patient} demoMode={getConfig().demoMode} />
        </ActionForm>
      </section>
    </main>
  );
}
