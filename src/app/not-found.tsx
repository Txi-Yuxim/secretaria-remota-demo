import type { Metadata } from 'next';
import { HomeLink } from './_ui/home-link';

export const metadata: Metadata = { title: 'Página não encontrada' };

export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-10 text-center">
      <HomeLink />
      <h1 className="text-2xl font-semibold">Página não encontrada</h1>
      <p className="text-slate-800">O endereço pode estar errado ou a página não existe mais.</p>
    </main>
  );
}
