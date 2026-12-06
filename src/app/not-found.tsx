import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Página não encontrada' };

export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-10 text-center">
      <h1 className="text-2xl font-semibold">Página não encontrada</h1>
      <p className="text-slate-800">O endereço pode estar errado ou a página não existe mais.</p>
      <Link href="/" className="text-brand-700 underline">
        Voltar ao início
      </Link>
    </main>
  );
}
