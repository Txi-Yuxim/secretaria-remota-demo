import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import {
  getSchedulingSettings,
  SCHEDULING_SETTING_FIELDS,
} from '@/modules/settings/scheduling-settings';
import { OWNER_ROLES } from '../_lib/context';
import { ActionForm } from '../_ui/action-form';
import { TextField } from '../_ui/fields';
import { ui } from '../_ui/styles';
import { saveSchedulingSettingsAction } from './actions';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../_lib/rate-limit';

export const metadata: Metadata = { title: 'Configurações' };

export default async function SettingsPage() {
  await requireUser(OWNER_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const settings = await getSchedulingSettings();

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <h1 className={ui.h1}>Configurações</h1>
      <nav aria-label="Atendimento por WhatsApp" className="flex flex-col gap-2">
        <Link href="/painel/configuracoes/atendimento" className={ui.secondary}>
          Atendimento automático e mensagem de urgência
        </Link>
        <Link href="/painel/configuracoes/perguntas" className={ui.secondary}>
          Perguntas frequentes
        </Link>
      </nav>
      <section className={ui.section} aria-labelledby="rules-title">
        <h2 id="rules-title" className={ui.h2}>
          Regras da agenda
        </h2>
        <p className={ui.hint}>
          Valem para o agendamento online e para o link que o paciente recebe. No painel, a equipe
          continua podendo marcar encaixes, remarcar e cancelar a qualquer momento.
        </p>
        <ActionForm
          action={saveSchedulingSettingsAction}
          submitLabel="Salvar regras"
          ariaLabel="Regras da agenda"
        >
          {SCHEDULING_SETTING_FIELDS.map((field) => (
            <TextField
              key={field.key}
              label={`${field.label} (${field.unit})`}
              name={field.key}
              type="number"
              inputMode="numeric"
              min={field.min}
              max={field.max}
              step={1}
              defaultValue={settings[field.key]}
              hint={field.hint}
              required
            />
          ))}
        </ActionForm>
      </section>
    </main>
  );
}
