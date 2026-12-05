import { ROLE_LABELS } from '@/modules/auth/demo-users';
import { requireUser } from '@/modules/auth/next';
import { getInboxAlerts } from '@/modules/chatbot/conversations';
import { getEmergencySetupStatus } from '@/modules/chatbot/settings';
import { logoutAction } from './actions';
import { EmergencySetupNotice } from './_ui/emergency-setup-notice';
import { InboxAlerts } from './_ui/inbox-alerts';
import { PanelNav } from './_ui/nav';

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [alerts, emergencySetup] = await Promise.all([getInboxAlerts(), getEmergencySetupStatus()]);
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
      {emergencySetup !== 'ok' && <EmergencySetupNotice status={emergencySetup} role={user.role} />}
      {/* Keyed by the counts: after an action refreshes the page, the banner starts from them. */}
      <InboxAlerts key={`${alerts.waiting}-${alerts.emergencies}`} initial={alerts} />
      {children}
    </div>
  );
}
