'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { DEMO_USERS } from '@/modules/auth/demo-users';
import { getClientIp, setSessionCookie } from '@/modules/auth/next';
import { loginWithPassword, type LoginResult } from '@/modules/auth/service';
import { getConfig } from '@/shared/config/env';

export interface LoginState {
  error?: string;
}

const MESSAGES: Record<Exclude<LoginResult, { ok: true }>['reason'], string> = {
  invalid_credentials: 'E-mail ou senha incorretos.',
  rate_limited: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  two_factor_required: 'É preciso confirmar com o código de verificação (2FA).',
};

const loginSchema = z.object({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
});

async function login(email: string, password: string): Promise<LoginState> {
  const result = await loginWithPassword(
    { email, password, ip: await getClientIp(), now: new Date() },
    getConfig(),
  );
  if (!result.ok) return { error: MESSAGES[result.reason] };
  await setSessionCookie(result.token, result.expiresAt);
  redirect('/painel');
}

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!parsed.success) return { error: 'Preencha e-mail e senha.' };
  return login(parsed.data.email, parsed.data.password);
}

/** "Entrar como médica/secretária": the same password login, with the public demo credentials. */
export async function demoLoginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (!getConfig().demoMode) return { error: 'Entrada rápida só existe na demonstração.' };
  const role = z.enum(['owner', 'staff']).safeParse(formData.get('role'));
  if (!role.success) return { error: 'Perfil inválido.' };
  const user = DEMO_USERS[role.data];
  return login(user.email, user.password);
}
