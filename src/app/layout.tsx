import type { Metadata, Viewport } from 'next';
import { isDemoModeFromEnv } from '@/shared/config/env';
import './globals.css';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return {
    title: { default: 'Secretária Remota (DEMO)', template: '%s · Secretária Remota (DEMO)' },
    description: 'Agenda, agendamento online e lembretes para consultório.',
    robots: isDemoModeFromEnv() ? { index: false, follow: false } : undefined,
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1f6f6a',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const demo = isDemoModeFromEnv();
  return (
    <html lang="pt-BR">
      <body className="min-h-dvh">
        {demo && (
          <div
            role="note"
            className="sticky top-0 z-50 bg-amber-300 px-4 py-2 text-center text-sm font-medium text-amber-950"
          >
            Ambiente de demonstração, não insira dados reais
          </div>
        )}
        {children}
      </body>
    </html>
  );
}
