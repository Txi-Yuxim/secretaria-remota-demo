'use client';

import { useActionState, useState } from 'react';
import type { FormState } from '../_lib/context';
import { ui } from './styles';

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

/** "Restaurar demonstração": a second press confirms, so a stray tap never erases anything. */
export function DemoResetForm({ action }: { action: Action }) {
  const [state, dispatch, pending] = useActionState(action, {});
  const [confirming, setConfirming] = useState(false);
  return (
    <form
      action={(formData) => {
        setConfirming(false);
        dispatch(formData);
      }}
      aria-label="Restaurar demonstração"
      className="flex flex-col gap-2"
    >
      {confirming ? (
        <>
          <p className="text-sm text-slate-800">
            Tudo o que foi feito na demonstração será apagado e os dados de exemplo voltam.
            Continuar?
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="submit"
              name="confirm"
              value="yes"
              disabled={pending}
              className={ui.primary}
            >
              Sim, restaurar
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={ui.secondary}>
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={pending}
          className={ui.secondary}
        >
          Restaurar demonstração
        </button>
      )}
      <p aria-live="polite" className="text-sm">
        {pending ? 'Restaurando… pode levar alguns segundos.' : ''}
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
