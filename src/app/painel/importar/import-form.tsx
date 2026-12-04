'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import type { ImportLineError } from '@/modules/scheduling/csv-import';
import { ui } from '../_ui/styles';
import { commitImportAction, previewImportAction, type ImportState } from './actions';

const MODALITY = { in_person: 'Presencial', online: 'Online' } as const;

function ErrorList({ errors }: { errors: ImportLineError[] }) {
  if (errors.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="import-errors">
      <h3 id="import-errors" className="font-semibold text-red-800">
        {errors.length === 1 ? '1 linha com erro' : `${errors.length} linhas com erro`} (não serão
        importadas)
      </h3>
      <ul className="flex flex-col gap-2">
        {errors.map((e) => (
          <li key={e.line} className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
            <span className="font-medium">Linha {e.line}:</span>
            <ul className="list-disc pl-5">
              {e.messages.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ImportForm({ demoMode }: { demoMode: boolean }) {
  const [text, setText] = useState('');
  const [previewState, preview, previewing] = useActionState(
    previewImportAction,
    {} as ImportState,
  );
  const [commitState, commit, committing] = useActionState(commitImportAction, {} as ImportState);
  const current = previewState.preview;
  const result = commitState.result;

  return (
    <div className="flex flex-col gap-6">
      {result ? (
        <section className="flex flex-col gap-3" aria-labelledby="import-result">
          <h2 id="import-result" role="status" className={ui.h2}>
            {result.imported === 1
              ? '1 consulta importada'
              : `${result.imported} consultas importadas`}
          </h2>
          {result.createdPatients > 0 && (
            <p>
              {result.createdPatients === 1
                ? '1 paciente novo cadastrado.'
                : `${result.createdPatients} pacientes novos cadastrados.`}
            </p>
          )}
          {result.fileError && (
            <p role="alert" className="text-red-700">
              {result.fileError}
            </p>
          )}
          <ErrorList errors={result.errors} />
          <Link href="/painel/agenda?visao=semana" className={ui.primary}>
            Ver a agenda
          </Link>
        </section>
      ) : (
        <>
          <form action={preview} className="flex flex-col gap-3" aria-label="Arquivo para importar">
            <label className={ui.label}>
              <span className={ui.labelText}>Arquivo CSV</span>
              <input
                type="file"
                accept=".csv,text/csv"
                className={ui.input}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) setText(await file.text());
                }}
              />
            </label>
            <label className={ui.label}>
              <span className={ui.labelText}>…ou cole o conteúdo</span>
              <textarea
                name="csv"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={6}
                spellCheck={false}
                className={`${ui.input} font-mono text-sm`}
                placeholder="data;hora;paciente;telefone;email;tipo"
              />
            </label>
            {demoMode && (
              <p className={ui.hint}>
                Demonstração: só são aceitos telefones com DDD 00 e e-mails @example.com, e nenhum
                CPF. Assim nenhum dado real entra. Linhas fora disso aparecem com o motivo.
              </p>
            )}
            <button className={ui.secondary} disabled={previewing || text.trim() === ''}>
              {previewing ? 'Conferindo…' : 'Pré-visualizar'}
            </button>
            {previewState.error && (
              <p role="alert" className="text-sm text-red-700">
                {previewState.error}
              </p>
            )}
          </form>

          {current && !previewing && (
            <section className="flex flex-col gap-4" aria-labelledby="import-preview">
              <h2 id="import-preview" className={ui.h2}>
                Pré-visualização
              </h2>
              {current.fileError ? (
                <p role="alert" className="text-red-700">
                  {current.fileError}
                </p>
              ) : (
                <>
                  {current.ignoredColumns.length > 0 && (
                    <p className={ui.hint}>
                      Colunas ignoradas: {current.ignoredColumns.join(', ')}.
                    </p>
                  )}
                  <p>
                    {current.valid.length === 1
                      ? '1 consulta pronta para importar.'
                      : `${current.valid.length} consultas prontas para importar.`}
                  </p>
                  {current.valid.length > 0 && (
                    <ul className="flex flex-col gap-1 text-sm">
                      {current.valid.map((row) => (
                        <li
                          key={row.line}
                          className="rounded-lg border border-slate-200 bg-white p-2"
                        >
                          <span className="text-slate-500">Linha {row.line} · </span>
                          {row.when} · {row.patientName}
                          {row.newPatient ? ' (paciente novo)' : ''} · {row.serviceTypeName} ·{' '}
                          {MODALITY[row.modality]}
                        </li>
                      ))}
                    </ul>
                  )}
                  <ErrorList errors={current.errors} />
                  {current.valid.length > 0 && (
                    <form action={commit} className="flex flex-col gap-2">
                      <input type="hidden" name="csv" value={previewState.csv ?? ''} />
                      <button className={ui.primary} disabled={committing}>
                        {committing
                          ? 'Importando…'
                          : current.valid.length === 1
                            ? 'Importar 1 consulta'
                            : `Importar ${current.valid.length} consultas`}
                      </button>
                      {commitState.error && (
                        <p role="alert" className="text-sm text-red-700">
                          {commitState.error}
                        </p>
                      )}
                    </form>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
