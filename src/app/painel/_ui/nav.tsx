'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { UserRole } from '@/modules/auth/schema';

const LINKS = [
  { href: '/painel', label: 'Hoje' },
  { href: '/painel/agenda', label: 'Agenda' },
  { href: '/painel/pacientes', label: 'Pacientes' },
  { href: '/painel/minha-agenda', label: 'Minha agenda' },
  { href: '/painel/importar', label: 'Importar' },
];

/** Only the doctor sees these; the pages check the role on their own as well. */
const OWNER_LINKS = [{ href: '/painel/configuracoes', label: 'Configurações' }];

export function PanelNav({ role }: { role: UserRole }) {
  const pathname = usePathname();
  const links = role === 'owner' ? [...LINKS, ...OWNER_LINKS] : LINKS;
  const isActive = (href: string) =>
    href === '/painel' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav aria-label="Painel" className="overflow-x-auto border-b border-slate-200 bg-white">
      <ul className="flex min-w-max gap-1 px-2">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              aria-current={isActive(link.href) ? 'page' : undefined}
              className="block border-b-2 border-transparent px-3 py-3 text-sm font-medium text-slate-700 aria-[current=page]:border-brand-600 aria-[current=page]:text-brand-700"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
