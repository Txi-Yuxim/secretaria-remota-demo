import type { Metadata } from 'next';
import { requireUser } from '@/modules/auth/next';
import { getConfig } from '@/shared/config/env';
import { PANEL_ROLES } from '../_lib/context';
import { ui } from '../_ui/styles';
import { ImportForm } from './import-form';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../_lib/rate-limit';

export const metadata: Metadata = { title: 'Importar agenda' };

export default async function ImportPage() {
  await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <h1 className={ui.h1}>Importar agenda (CSV)</h1>
      <p className="text-slate-700">
        Traga as consultas já marcadas de uma planilha. Primeiro confira a pré-visualização; nada é
        gravado até você confirmar.
      </p>
      <p className="text-sm">
        Colunas: <code>data</code>, <code>hora</code>, <code>paciente</code>, <code>telefone</code>,{' '}
        <code>tipo</code> e, se quiser, <code>email</code>, <code>duracao</code>,{' '}
        <code>modalidade</code>
        {getConfig().demoMode ? '' : ', cpf'}.{' '}
        <a href="/modelo-importacao.csv" download className="text-brand-700 underline">
          Baixar modelo
        </a>
      </p>
      <ImportForm demoMode={getConfig().demoMode} />
    </main>
  );
}
