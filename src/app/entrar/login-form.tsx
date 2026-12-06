'use client';

import { useActionState } from 'react';
import { demoLoginAction, loginAction, type LoginState } from './actions';

const initial: LoginState = {};

export function LoginForm({ demo }: { demo: boolean }) {
  const [state, formAction, pending] = useActionState(loginAction, initial);
  const [demoState, demoFormAction, demoPending] = useActionState(demoLoginAction, initial);
  const error = state.error ?? demoState.error;
  const busy = pending || demoPending;

  return (
    <div className="flex flex-col gap-8">
      {demo && (
        <form action={demoFormAction} className="flex flex-col gap-3">
          <p className="text-sm text-slate-600">Entrada rápida com usuários fictícios:</p>
          <button
            name="role"
            value="owner"
            disabled={busy}
            className="rounded-lg bg-brand-600 px-4 py-3 font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Entrar como médica
          </button>
          <button
            name="role"
            value="staff"
            disabled={busy}
            className="rounded-lg border border-brand-600 px-4 py-3 font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-60"
          >
            Entrar como secretária
          </button>
          <p aria-live="polite" className="min-h-5 text-sm text-slate-600">
            {demoPending ? 'Entrando… o servidor da demonstração pode levar alguns segundos.' : ''}
          </p>
        </form>
      )}

      <form action={formAction} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">E-mail</span>
          <input
            name="email"
            type="email"
            autoComplete="username"
            required
            maxLength={254}
            className="rounded-lg border border-slate-300 px-3 py-3"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Senha</span>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={200}
            className="rounded-lg border border-slate-300 px-3 py-3"
          />
        </label>
        <button
          disabled={busy}
          className="rounded-lg bg-slate-900 px-4 py-3 font-medium text-white disabled:opacity-60"
        >
          {pending ? 'Entrando…' : 'Entrar'}
        </button>
      </form>

      <p role="alert" aria-live="polite" className="min-h-6 text-sm text-red-700">
        {busy ? '' : error}
      </p>
    </div>
  );
}
