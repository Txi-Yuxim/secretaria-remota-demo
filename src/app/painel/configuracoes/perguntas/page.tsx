import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import {
  FAQ_ANSWER_MAX,
  FAQ_ENTRIES_MAX,
  FAQ_QUESTION_MAX,
  listFaqEntries,
} from '@/modules/chatbot/faq';
import type { FaqEntry } from '@/modules/chatbot/schema';
import { getConfig } from '@/shared/config/env';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { OWNER_ROLES } from '../../_lib/context';
import { panelPageLimited } from '../../_lib/rate-limit';
import { ActionForm } from '../../_ui/action-form';
import { CheckboxField, Hidden, TextField } from '../../_ui/fields';
import { ui } from '../../_ui/styles';
import { createFaqAction, deleteFaqAction, updateFaqAction } from './actions';

export const metadata: Metadata = { title: 'Perguntas frequentes' };

function FaqFields({ entry, next }: { entry?: FaqEntry; next: number }) {
  return (
    <>
      <TextField
        label="Pergunta"
        name="question"
        required
        maxLength={FAQ_QUESTION_MAX}
        defaultValue={entry?.question}
      />
      <TextField
        label="Palavras-chave (separadas por vírgula)"
        name="keywords"
        required
        defaultValue={entry?.keywords.join(', ')}
        hint="O robô responde quando a mensagem tem uma delas. Acentos e maiúsculas não importam."
      />
      <label className={ui.label}>
        <span className={ui.labelText}>Resposta aprovada</span>
        <textarea
          name="answer"
          required
          rows={4}
          maxLength={FAQ_ANSWER_MAX}
          defaultValue={entry?.answer}
          className={ui.input}
        />
      </label>
      <div className="grid grid-cols-2 items-end gap-2">
        <TextField
          label="Ordem no menu"
          name="position"
          type="number"
          inputMode="numeric"
          min={0}
          max={999}
          defaultValue={entry?.position ?? next}
        />
        <CheckboxField label="Ativa" name="active" defaultChecked={entry?.active ?? true} />
      </div>
    </>
  );
}

/** The chatbot's approved answers. Only the doctor edits them (CLAUDE.md, rule 3, section 9). */
export default async function FaqPage() {
  await requireUser(OWNER_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const entries = await listFaqEntries();
  const next = (entries.at(-1)?.position ?? 0) + 1;

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <Link href="/painel/configuracoes" className="text-sm text-brand-700 underline">
        ← Configurações
      </Link>
      <h1 className={ui.h1}>Perguntas frequentes</h1>
      <p className="text-sm text-slate-700">
        As únicas respostas que o atendimento automático dá, além do menu e do texto de urgência.
        Escreva só informações práticas (endereço, horários, valores, documentos), nunca orientação
        de saúde.
        {getConfig().demoMode && ' Na demonstração, os textos são fictícios.'}
      </p>

      <section className={ui.section} aria-labelledby="list-title">
        <h2 id="list-title" className={ui.h2}>
          Cadastradas ({entries.length} de {FAQ_ENTRIES_MAX})
        </h2>
        {entries.length === 0 && <p className="text-slate-600">Nenhuma pergunta cadastrada.</p>}
        <ul className="flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={entry.id} className={`${ui.card} flex flex-col gap-3`}>
              <ActionForm
                action={updateFaqAction}
                submitLabel="Salvar pergunta"
                ariaLabel={`Editar: ${entry.question}`}
              >
                <Hidden name="id" value={entry.id} />
                <FaqFields entry={entry} next={next} />
              </ActionForm>
              <ActionForm
                action={deleteFaqAction}
                submitLabel="Apagar pergunta"
                pendingLabel="Apagando…"
                submitClassName={ui.danger}
                ariaLabel={`Apagar: ${entry.question}`}
              >
                <Hidden name="id" value={entry.id} />
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>

      <section className={ui.section} aria-labelledby="new-title">
        <h2 id="new-title" className={ui.h2}>
          Nova pergunta
        </h2>
        <ActionForm
          action={createFaqAction}
          submitLabel="Criar pergunta"
          ariaLabel="Nova pergunta"
          resetOnSuccess
        >
          <FaqFields next={next} />
        </ActionForm>
      </section>
    </main>
  );
}
