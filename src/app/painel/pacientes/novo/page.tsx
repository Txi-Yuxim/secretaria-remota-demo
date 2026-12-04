import type { Metadata } from 'next';
import { requireUser } from '@/modules/auth/next';
import { getConfig } from '@/shared/config/env';
import { PANEL_ROLES } from '../../_lib/context';
import { ActionForm } from '../../_ui/action-form';
import { ui } from '../../_ui/styles';
import { createPatientAction } from '../actions';
import { PatientFields } from '../_patient-fields';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../../_lib/rate-limit';

export const metadata: Metadata = { title: 'Novo paciente' };

export default async function NewPatientPage() {
  await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <h1 className={ui.h1}>Novo paciente</h1>
      <ActionForm action={createPatientAction} submitLabel="Cadastrar" ariaLabel="Novo paciente">
        <PatientFields demoMode={getConfig().demoMode} />
      </ActionForm>
    </main>
  );
}
