import type { Metadata, Viewport } from 'next';
import { demoModeFromEnv } from '@/shared/config/env';
import { ServiceWorkerRegistration } from './_ui/service-worker';
import './globals.css';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return {
    title: { default: 'Secretária Remota (DEMO)', template: '%s · Secretária Remota (DEMO)' },
    description: 'Agenda, agendamento online e lembretes para consultório.',
    robots: demoModeFromEnv() ? { index: false, follow: false } : undefined,
    applicationName: 'Secretária Remota (DEMO)',
    appleWebApp: { capable: true, title: 'Secretária (DEMO)', statusBarStyle: 'default' },
    icons: {
      icon: [
        { url: '/icons/icon.svg', type: 'image/svg+xml' },
        { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      ],
      apple: '/icons/apple-touch-icon.png',
    },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1f6f6a',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const demo = demoModeFromEnv();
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
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
