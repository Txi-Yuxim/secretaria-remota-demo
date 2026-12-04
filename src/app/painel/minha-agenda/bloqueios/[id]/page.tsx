import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/modules/auth/next';
import { formatPhone } from '@/modules/patients/format';
import { getBlock, listBlockConflicts } from '@/modules/scheduling/block-conflicts';
import { formatDateTime, formatLongDate, formatTime, toLocalDate } from '@/shared/time/zoned';
import { actorOf, PANEL_ROLES, uuidOrNull } from '../../../_lib/context';
import { ActionForm } from '../../../_ui/action-form';
import { Hidden } from '../../../_ui/fields';
import { ui } from '../../../_ui/styles';
import { resolveBlockConflictsAction } from '../../actions';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../../../_lib/rate-limit';

export const metadata: Metadata = { title: 'Consultas no bloqueio' };

export default async function BlockConflictsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const id = uuidOrNull((await params).id);
  const block = id ? await getBlock(id) : null;
  if (!block) notFound();
  const conflicts = await listBlockConflicts(block, { actor: actorOf(user) });

  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <Link href="/painel/minha-agenda" className="text-sm text-brand-700 underline">
        ← Minha agenda
      </Link>
      <h1 className={ui.h1}>Consultas dentro do bloqueio</h1>
      <p className="text-slate-700">
        Bloqueio{block.label ? ` (${block.label})` : ''}: {formatDateTime(block.startsAt)} até{' '}
        {formatDateTime(block.endsAt)}.
      </p>

      {conflicts.length === 0 ? (
        <p className="text-slate-600">Nenhuma consulta marcada dentro deste bloqueio.</p>
      ) : (
        <>
          <p role="status" className="rounded-lg bg-amber-100 px-3 py-2 text-amber-950">
            {conflicts.length === 1
              ? 'Há 1 consulta marcada neste período.'
              : `Há ${conflicts.length} consultas marcadas neste período.`}{' '}
            Nada foi cancelado. Decida para cada uma se mantém ou cancela.
          </p>
          <ActionForm
            action={resolveBlockConflictsAction}
            submitLabel="Aplicar decisões"
            pendingLabel="Aplicando…"
            ariaLabel="Decisões sobre as consultas"
          >
            <Hidden name="blockId" value={block.id} />
            {conflicts.map((item) => (
              <fieldset key={item.id} className={`${ui.card} flex flex-col gap-2`}>
                <legend className="sr-only">
                  {item.patientName}, {formatDateTime(item.startsAt)}
                </legend>
                <p className="font-medium">
                  {formatLongDate(toLocalDate(item.startsAt))}, {formatTime(item.startsAt)}–
                  {formatTime(item.endsAt)}
                </p>
                <p className="text-sm text-slate-700">
                  {item.patientName} · {formatPhone(item.patientPhone)} · {item.serviceTypeName}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['keep', 'Manter'],
                      ['cancel', 'Cancelar'],
                    ] as const
                  ).map(([value, label]) => (
                    <label
                      key={value}
                      className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-3 has-checked:border-brand-600 has-checked:bg-brand-50"
                    >
                      <input
                        type="radio"
                        name={`decision:${item.id}`}
                        value={value}
                        required
                        className="size-5"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <p className={ui.hint}>
              Cancelar libera o horário. Avisar o paciente fica com a equipe por enquanto: os avisos
              automáticos chegam no marco D3.
            </p>
          </ActionForm>
        </>
      )}
    </main>
  );
}
