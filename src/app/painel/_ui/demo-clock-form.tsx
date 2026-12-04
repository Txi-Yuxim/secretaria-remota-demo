'use client';

import { useActionState } from 'react';
import type { FormState } from '../_lib/context';
import { ui } from './styles';

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

/** The demo clock's buttons: one form, one button per step, the answer under all of them. */
export function DemoClockForm({
  action,
  steps,
  canReset,
}: {
  action: Action;
  steps: { value: string; label: string }[];
  canReset: boolean;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  return (
    <form action={dispatch} aria-label="Avançar o tempo" className="flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-2">
        {steps.map((step) => (
          <button
            key={step.value}
            type="submit"
            name="step"
            value={step.value}
            disabled={pending}
            className={`${ui.secondary} px-2`}
          >
            {step.label}
          </button>
        ))}
      </div>
      {canReset && (
        <button type="submit" name="step" value="reset" disabled={pending} className={ui.secondary}>
          Voltar ao horário real
        </button>
      )}
      <p aria-live="polite" className="text-sm">
        {pending ? 'Mudando o relógio…' : ''}
      </p>
      {state.error && !pending && (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      )}
      {state.ok && state.message && !pending && (
        <p role="status" className="text-sm text-green-800">
          {state.message}
        </p>
      )}
    </form>
  );
}
