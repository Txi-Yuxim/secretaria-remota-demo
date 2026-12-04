'use client';

import { useState } from 'react';
import { postPublic } from '../_ui/public-post';
import { ui } from '../_ui/styles';

interface Props {
  serviceTypeId: string;
  slots: { iso: string; label: string }[];
  demoMode: boolean;
  consent: { version: string; text: string };
}

type FieldErrors = Partial<Record<'name' | 'phone' | 'email', string>>;

/**
 * Time, contact and consent. The demo rules (fictitious phone and e-mail, no CPF) are checked
 * on the server; their messages come back here, next to the field.
 */
export function BookingForm({ serviceTypeId, slots, demoMode, consent }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const startsAt = form.get('startsAt');
    if (typeof startsAt !== 'string' || startsAt === '') {
      setError('Escolha um horário.');
      return;
    }
    setPending(true);
    setError(null);
    setFieldErrors({});
    const result = await postPublic('/api/public/bookings', {
      serviceTypeId,
      startsAt,
      name: String(form.get('name') ?? ''),
      phone: String(form.get('phone') ?? ''),
      email: String(form.get('email') ?? ''),
      consent: form.get('consent') === 'on',
      website: String(form.get('website') ?? ''),
    });
    if (result.ok) {
      window.location.assign(result.url);
      return;
    }
    setPending(false);
    setError(result.message);
    setFieldErrors((result.fieldErrors ?? {}) as FieldErrors);
  }

  return (
    <form onSubmit={submit} aria-label="Seus dados" className="flex flex-col gap-5" noValidate>
      <fieldset className="flex flex-col gap-3">
        <legend className={ui.h2}>Horário</legend>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {slots.map((slot) => (
            <li key={slot.iso}>
              <label className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-2 py-3 font-mono has-checked:border-brand-600 has-checked:bg-brand-50">
                <input type="radio" name="startsAt" value={slot.iso} className="size-4" />
                {slot.label}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className={ui.h2}>Seus dados</legend>
        {demoMode && (
          <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">
            Demonstração: use um nome inventado, telefone com DDD 00 (ex.: +55 00 90000-0000) e, se
            quiser, e-mail @example.com.
          </p>
        )}
        <Field
          label="Nome"
          name="name"
          autoComplete="name"
          maxLength={120}
          error={fieldErrors.name}
        />
        <Field
          label="Telefone (WhatsApp)"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete={demoMode ? 'off' : 'tel'}
          maxLength={30}
          placeholder={demoMode ? '+55 00 90000-0000' : '(11) 91234-5678'}
          error={fieldErrors.phone}
        />
        <Field
          label="E-mail (opcional)"
          name="email"
          type="email"
          autoComplete={demoMode ? 'off' : 'email'}
          maxLength={254}
          error={fieldErrors.email}
        />
        {/* Trap for robots: hidden from people and from screen readers. */}
        <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
          <label>
            Não preencha este campo
            <input type="text" name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
      </fieldset>

      <label className="flex items-start gap-3">
        <input type="checkbox" name="consent" className="mt-1 size-5 shrink-0" />
        <span className="text-sm">
          {consent.text} <span className="text-slate-500">(versão {consent.version})</span>
        </span>
      </label>

      <button type="submit" disabled={pending} className={ui.primary}>
        {pending ? 'Marcando…' : 'Marcar consulta'}
      </button>
      {error && !pending && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}

function Field({
  label,
  error,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; name: string; error?: string }) {
  const id = `field-${props.name}`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={ui.labelText}>
        {label}
      </label>
      <input
        id={id}
        className={ui.input}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...props}
      />
      {error && (
        <span id={`${id}-error`} className="text-sm text-red-700">
          {error}
        </span>
      )}
    </div>
  );
}
