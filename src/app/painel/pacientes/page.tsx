import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { formatPhone } from '@/modules/patients/format';
import { PATIENT_SEARCH_LIMIT, searchPatients } from '@/modules/patients/service';
import { actorOf, PANEL_ROLES, param } from '../_lib/context';
import { ui } from '../_ui/styles';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../_lib/rate-limit';

export const metadata: Metadata = { title: 'Pacientes' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function PatientsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const query = param((await searchParams).busca).slice(0, 100);
  const found = await searchPatients(query, { actor: actorOf(user) });

  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <div className="flex items-center justify-between gap-2">
        <h1 className={ui.h1}>Pacientes</h1>
        <Link href="/painel/pacientes/novo" className={ui.primary}>
          Novo paciente
        </Link>
      </div>
      <form className="flex gap-2" role="search">
        <input
          type="search"
          name="busca"
          defaultValue={query}
          maxLength={100}
          placeholder="Nome ou telefone"
          aria-label="Buscar paciente"
          className={ui.input}
        />
        <button className={ui.secondary}>Buscar</button>
      </form>
      {found.length === 0 ? (
        <p className="text-slate-600">
          {query ? 'Ninguém encontrado.' : 'Nenhum paciente cadastrado.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {found.map((p) => (
            <li key={p.id}>
              <Link
                href={`/painel/pacientes/${p.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 hover:border-brand-600"
              >
                <span className="truncate font-medium">{p.name}</span>
                <span className="shrink-0 text-sm text-slate-600">{formatPhone(p.phone)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {found.length === PATIENT_SEARCH_LIMIT && (
        <p className={ui.hint}>Mostrando os primeiros {PATIENT_SEARCH_LIMIT}. Refine a busca.</p>
      )}
    </main>
  );
}
