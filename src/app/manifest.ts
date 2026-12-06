import type { MetadataRoute } from 'next';

/** Installable PWA (CLAUDE.md, section 4): name, colors and icons. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Secretária Remota (DEMO)',
    short_name: 'Secretária (DEMO)',
    description: 'Agenda, agendamento online e lembretes para consultório.',
    lang: 'pt-BR',
    start_url: '/painel',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: '#1f6f6a',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
