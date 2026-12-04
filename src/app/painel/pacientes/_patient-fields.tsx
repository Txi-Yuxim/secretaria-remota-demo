import type { PatientDetail } from '@/modules/patients/service';
import { DEMO_CONTACT_HINT } from '@/shared/demo/guards';
import { CheckboxField, SelectField, TextField } from '../_ui/fields';
import { ui } from '../_ui/styles';

/**
 * Minimum registration only (CLAUDE.md rule 1). In the demo the CPF field does not exist
 * at all, and the server refuses one anyway.
 */
export function PatientFields({
  patient,
  demoMode,
}: {
  patient?: PatientDetail;
  demoMode: boolean;
}) {
  return (
    <>
      {demoMode && <p className={ui.hint}>{DEMO_CONTACT_HINT}</p>}
      <TextField
        label="Nome"
        name="name"
        defaultValue={patient?.name}
        required
        maxLength={120}
        autoComplete="off"
      />
      <TextField
        label="Telefone (WhatsApp)"
        name="phone"
        type="tel"
        defaultValue={patient?.phone}
        required
        maxLength={30}
        placeholder={demoMode ? '+55 00 90000-0000' : '(11) 91234-5678'}
      />
      <TextField
        label="E-mail (opcional)"
        name="email"
        type="email"
        defaultValue={patient?.email ?? ''}
        maxLength={254}
      />
      <SelectField
        label="Prefere receber avisos por"
        name="preferredChannel"
        defaultValue={patient?.preferredChannel ?? 'whatsapp'}
        options={[
          { value: 'whatsapp', label: 'WhatsApp' },
          { value: 'email', label: 'E-mail' },
        ]}
      />
      {!demoMode && (
        <>
          <TextField
            label="CPF (opcional)"
            name="cpf"
            inputMode="numeric"
            maxLength={14}
            hint={
              patient?.cpfMasked
                ? `Guardado: ${patient.cpfMasked}. Deixe em branco para manter.`
                : undefined
            }
          />
          {patient?.hasCpf && <CheckboxField label="Apagar o CPF guardado" name="removeCpf" />}
        </>
      )}
    </>
  );
}
