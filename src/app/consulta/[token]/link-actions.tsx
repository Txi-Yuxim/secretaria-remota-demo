'use client';

import { useState } from 'react';
import { postPublic } from '../../_ui/public-post';
import { ui } from '../../_ui/styles';

type Action = 'confirm' | 'cancel' | 'reschedule';

function usePublicAction(token: string) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(action: Action, extra: Record<string, string> = {}) {
    setPending(true);
    setError(null);
    const result = await postPublic('/api/public/appointment-links', { token, action, ...extra });
    if (result.ok) {
      window.location.assign(result.url);
      return;
    }
    setPending(false);
    setError(result.message);
  }
  return { pending, error, run };
}

function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-red-700">
      {error}
    </p>
  ) : null;
}

export function ConfirmButton({ token }: { token: string }) {
  const { pending, error, run } = usePublicAction(token);
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={ui.primary}
        disabled={pending}
        onClick={() => run('confirm')}
      >
        {pending ? 'Confirmando…' : 'Confirmar presença'}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function CancelButton({ token }: { token: string }) {
  const { pending, error, run } = usePublicAction(token);
  return (
    <div className="flex flex-col gap-2">
      <button type="button" className={ui.danger} disabled={pending} onClick={() => run('cancel')}>
        {pending ? 'Cancelando…' : 'Sim, cancelar a consulta'}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function RescheduleForm({
  token,
  slots,
  deadlineHours,
}: {
  token: string;
  /** `insideDeadline`: once moved there, the link can no longer cancel or reschedule it. */
  slots: { iso: string; label: string; insideDeadline: boolean }[];
  deadlineHours: number;
}) {
  const { pending, error, run } = usePublicAction(token);
  const [localError, setLocalError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const warn = slots.some((slot) => slot.iso === selected && slot.insideDeadline);
  return (
    <form
      aria-label="Novo horário"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const startsAt = new FormData(event.currentTarget).get('startsAt');
        if (typeof startsAt !== 'string' || !startsAt) {
          setLocalError('Escolha um horário.');
          return;
        }
        setLocalError(null);
        void run('reschedule', { startsAt });
      }}
    >
      <fieldset className="flex flex-col gap-3">
        <legend className={ui.h2}>Horário</legend>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {slots.map((slot) => (
            <li key={slot.iso}>
              <label className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-2 py-3 font-mono has-checked:border-brand-600 has-checked:bg-brand-50">
                <input
                  type="radio"
                  name="startsAt"
                  value={slot.iso}
                  className="size-4"
                  onChange={() => setSelected(slot.iso)}
                />
                {slot.label}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {warn && (
        <p role="status" className="rounded-lg bg-amber-100 px-3 py-2 text-amber-950">
          Este horário já está dentro do prazo para cancelar ou remarcar ({deadlineHours} h antes).
          Se remarcar para ele, não vai dar para cancelar nem remarcar de novo por este link: só
          falando com o consultório.
        </p>
      )}
      <button type="submit" className={ui.primary} disabled={pending}>
        {pending ? 'Remarcando…' : 'Remarcar para este horário'}
      </button>
      <ErrorText error={localError ?? error} />
    </form>
  );
}

/** The full link as text, ready to copy. */
export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <input
        readOnly
        value={url}
        aria-label="Link desta consulta"
        className={`${ui.input} font-mono text-sm`}
        onFocus={(event) => event.currentTarget.select()}
      />
      <button
        type="button"
        className={ui.secondary}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? 'Link copiado' : 'Copiar link'}
      </button>
    </div>
  );
}
