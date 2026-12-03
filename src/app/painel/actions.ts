'use server';

import { redirect } from 'next/navigation';
import { clearSessionCookie, readSessionToken } from '@/modules/auth/next';
import { logout } from '@/modules/auth/service';

export async function logoutAction(): Promise<void> {
  const token = await readSessionToken();
  if (token) await logout(token, new Date());
  await clearSessionCookie();
  redirect('/entrar');
}
