import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getConfig } from '@/shared/config/env';
import { publicPageAllowed } from '../../_lib/public';
import { PublicMain, TooManyRequests } from '../../_ui/public-notices';
import { ui } from '../../_ui/styles';
import { WhatsAppSimulator } from './simulator';

export const metadata: Metadata = {
  title: 'Simulador de WhatsApp',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/**
 * The demo's WhatsApp simulator (CLAUDE.md, section 15): a chat screen that talks to the same
 * chatbot module production will use. Only exists with DEMO_MODE=true.
 */
export default async function DemoWhatsAppPage() {
  if (!getConfig().demoMode) notFound();
  if (!(await publicPageAllowed())) return <TooManyRequests />;

  return (
    <PublicMain>
      <h1 className={ui.h1}>Simulador de WhatsApp</h1>
      <p className="text-sm text-slate-700">
        Converse como se fosse um paciente. Quem responde é o atendimento automático de verdade:
        dúvidas frequentes, marcar, remarcar e cancelar. Ele nunca responde perguntas de saúde:
        essas, e o que ele não entender duas vezes, vão para a equipe, que responde pelo painel
        (Conversas). Use só dados fictícios.
      </p>
      <p className="text-sm">
        <Link href="/painel/conversas" className="text-brand-700 underline">
          Abrir as conversas no painel
        </Link>
      </p>
      <WhatsAppSimulator />
    </PublicMain>
  );
}
