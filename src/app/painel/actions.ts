'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  clearSessionCookie,
  getClientIp,
  readSessionToken,
  requireUser,
} from '@/modules/auth/next';
import { logout } from '@/modules/auth/service';
import { INLINE_RUN, runDueJobs } from '@/modules/jobs';
import { getConfig } from '@/shared/config/env';
import { changeDemoClock, isDemoClockStep } from '@/shared/demo/clock';
import { hitRateLimit } from '@/shared/rate-limit/policies';
import { formatDateTime } from '@/shared/time/zoned';
import { PANEL_ROLES, type FormState } from './_lib/context';
import { panelActionLimited, RATE_LIMITED } from './_lib/rate-limit';

export async function logoutAction(): Promise<void> {
  const token = await readSessionToken();
  if (token) await logout(token, new Date());
  await clearSessionCookie();
  redirect('/entrar');
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * "Avançar o tempo" / "Voltar ao horário real" (demo only, CLAUDE.md section 15): moves the
 * simulated clock, then runs the jobs that became due. Limited per IP, and one change at a time
 * for everyone (minimum interval between changes, see shared/demo/clock).
 */
export async function changeDemoClockAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  void user;
  const config = getConfig();
  if (!config.demoMode) return { error: 'O relógio simulado só existe na demonstração.' };
  const step = formData.get('step');
  const change =
    step === 'reset' ? { reset: true as const } : isDemoClockStep(step) ? { step } : null;
  if (!change) return { error: 'Escolha quanto avançar.' };

  const systemNow = new Date();
  const limit = await hitRateLimit('demoClock', await getClientIp(), systemNow, config);
  if (!limit.allowed) {
    return { error: 'O relógio foi mudado muitas vezes seguidas. Aguarde alguns minutos.' };
  }
  const result = await changeDemoClock(change, config, systemNow);
  if (!result.ok) {
    return {
      error:
        result.reason === 'too_soon'
          ? `O relógio acabou de ser mudado. Aguarde ${result.retryAfterSeconds} s e tente de novo.`
          : 'O relógio já está 30 dias à frente. Use “Voltar ao horário real”.',
    };
  }
  const run = await runDueJobs(result.now, { ...INLINE_RUN, config });
  refresh();
  const done = plural(run.done, 'tarefa executada', 'tarefas executadas');
  return {
    ok: true,
    message: `Agora são ${formatDateTime(result.now)} na demonstração. ${done}${run.more ? ' (há mais; elas rodam ao abrir o painel)' : ''}.`,
  };
}
