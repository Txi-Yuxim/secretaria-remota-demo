'use client';

import { startTransition, useActionState, useEffect, useRef } from 'react';
import type { FormState } from '../_lib/context';
import { ui } from './styles';

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

/**
 * A panel form bound to a server action. Shows the action's error or success message,
 * keeps what was typed when there is an error, and can clear itself after success.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = 'Salvando…',
  submitClassName = ui.primary,
  resetOnSuccess = false,
  className = 'flex flex-col gap-3',
  ariaLabel,
}: {
  action: Action;
  children?: React.ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  submitClassName?: string;
  resetOnSuccess?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok && resetOnSuccess) formRef.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={formRef}
      action={dispatch}
      aria-label={ariaLabel}
      // React resets a form after its action runs, which would wipe what was typed on an
      // error. Submitting by hand keeps the fields; `action` still works before hydration.
      onSubmit={(event) => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const formData = new FormData(event.currentTarget, submitter);
        startTransition(() => dispatch(formData));
      }}
      className={className}
    >
      {children}
      <button type="submit" disabled={pending} className={submitClassName}>
        {pending ? pendingLabel : submitLabel}
      </button>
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
