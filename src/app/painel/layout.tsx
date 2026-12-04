import { ROLE_LABELS } from '@/modules/auth/demo-users';
import { requireUser } from '@/modules/auth/next';
import { logoutAction } from './actions';
import { PanelNav } from './_ui/nav';

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className="mx-auto flex max-w-3xl flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{user.name}</p>
          <p className="text-sm text-slate-600">{ROLE_LABELS[user.role]}</p>
        </div>
        <form action={logoutAction}>
          <button className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Sair</button>
        </form>
      </header>
      <PanelNav role={user.role} />
      {children}
    </div>
  );
}
