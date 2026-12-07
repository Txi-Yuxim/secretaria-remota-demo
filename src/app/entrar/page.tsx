import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/modules/auth/next';
import { getConfig } from '@/shared/config/env';
import { HomeLink } from '../_ui/home-link';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Entrar' };

export default async function LoginPage() {
  if (await getCurrentUser()) redirect('/painel');
  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 px-4 py-10">
      <HomeLink />
      <h1 className="text-2xl font-semibold">Entrar no painel</h1>
      <LoginForm demo={getConfig().demoMode} />
    </main>
  );
}
