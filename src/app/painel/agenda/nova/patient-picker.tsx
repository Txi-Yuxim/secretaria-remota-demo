'use client';

import { useEffect, useState, useTransition } from 'react';
import { DEMO_CONTACT_HINT } from '@/shared/demo/guards';
import { searchPatientsAction } from '../actions';
import { ui } from '../../_ui/styles';

type Found = { id: string; name: string; phone: string };

/** Choose a registered patient (search by name or phone) or type a new one. */
export function PatientPicker({
  demoMode,
  initial,
  allowNew = true,
}: {
  demoMode: boolean;
  initial: { id: string; name: string } | null;
  /** False: only registered patients (e.g. the waiting list). */
  allowNew?: boolean;
}) {
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Found[]>(initial ? [{ ...initial, phone: '' }] : []);
  const [selected, setSelected] = useState(initial?.id ?? '');
  const [searching, startSearch] = useTransition();

  useEffect(() => {
    if (query.trim().length < 2) return;
    const timer = setTimeout(() => {
      startSearch(async () => setResults(await searchPatientsAction(query)));
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  const tab = (value: 'existing' | 'new', label: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      onClick={() => setMode(value)}
      className={`${ui.secondary} flex-1 py-2 aria-pressed:border-brand-600 aria-pressed:bg-brand-50`}
    >
      {label}
    </button>
  );

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className={ui.h2}>Paciente</legend>
      <input type="hidden" name="patientMode" value={mode} />
      {allowNew && (
        <div className="flex gap-2">
          {tab('existing', 'Já cadastrado')}
          {tab('new', 'Paciente novo')}
        </div>
      )}

      {mode === 'existing' ? (
        <div className="flex flex-col gap-2">
          <label className={ui.label}>
            <span className={ui.labelText}>Buscar por nome ou telefone</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={100}
              className={ui.input}
              autoComplete="off"
            />
          </label>
          <p aria-live="polite" className={ui.hint}>
            {searching
              ? 'Buscando…'
              : query.trim().length >= 2 && results.length === 0
                ? 'Ninguém encontrado. Use "Paciente novo".'
                : ''}
          </p>
          <ul className="flex flex-col gap-1">
            {results.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-3 has-checked:border-brand-600 has-checked:bg-brand-50">
                  <input
                    type="radio"
                    name="patientId"
                    value={p.id}
                    checked={selected === p.id}
                    onChange={() => setSelected(p.id)}
                    className="size-5"
                  />
                  <span className="flex-1">{p.name}</span>
                  <span className="text-sm text-slate-600">{p.phone}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {demoMode && <p className={ui.hint}>{DEMO_CONTACT_HINT}</p>}
          <label className={ui.label}>
            <span className={ui.labelText}>Nome</span>
            <input name="patientName" required maxLength={120} className={ui.input} />
          </label>
          <label className={ui.label}>
            <span className={ui.labelText}>Telefone (WhatsApp)</span>
            <input
              name="patientPhone"
              type="tel"
              required
              maxLength={30}
              placeholder={demoMode ? '+55 00 90000-0000' : '(11) 91234-5678'}
              className={ui.input}
            />
          </label>
          <label className={ui.label}>
            <span className={ui.labelText}>E-mail (opcional)</span>
            <input name="patientEmail" type="email" maxLength={254} className={ui.input} />
          </label>
          {!demoMode && (
            <label className={ui.label}>
              <span className={ui.labelText}>CPF (opcional)</span>
              <input name="patientCpf" inputMode="numeric" maxLength={14} className={ui.input} />
            </label>
          )}
        </div>
      )}
    </fieldset>
  );
}
