import type { Metadata } from 'next';
import { requireUser } from '@/modules/auth/next';

export const metadata: Metadata = { title: 'Painel' };

export default async function PanelPage() {
  // The layout's check is not enough: Next.js can render a page without re-running its layout.
  await requireUser();
  return (
    <main className="flex flex-col gap-4 px-4 py-6">
      <h1 className="text-xl font-semibold">Painel</h1>
      <p className="text-slate-700">A agenda do dia aparece aqui a partir do próximo marco.</p>
    </main>
  );
}
