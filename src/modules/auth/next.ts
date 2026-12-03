import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getConfig } from '@/shared/config/env';
import type { UserRole } from './schema';
import { getSessionUser, type SessionUser } from './service';

export const SESSION_COOKIE = 'sr_session';

/** First hop of X-Forwarded-For, as set by Vercel or Caddy. */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown';
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  const config = getConfig();
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.nodeEnv === 'production' || config.appBaseUrl.startsWith('https://'),
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export async function readSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const token = await readSessionToken();
  return token ? getSessionUser(token, new Date()) : null;
}

/** For panel pages and actions: redirects to the login page when there is no valid session. */
export async function requireUser(roles?: readonly UserRole[]): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/entrar');
  if (roles && !roles.includes(user.role)) redirect('/painel');
  return user;
}
