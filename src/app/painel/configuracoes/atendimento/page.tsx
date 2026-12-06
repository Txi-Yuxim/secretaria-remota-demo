import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import { EMERGENCY_TEXT_MAX, getChatbotSettings, keywordsToText } from '@/modules/chatbot/settings';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { OWNER_ROLES } from '../../_lib/context';
import { panelPageLimited } from '../../_lib/rate-limit';
import { ActionForm } from '../../_ui/action-form';
import { CheckboxField } from '../../_ui/fields';
import { ui } from '../../_ui/styles';
import { saveChatbotSettingsAction } from './actions';

export const metadata: Metadata = { title: 'Atendimento automático' };

/** The chatbot's switch, the emergency keywords and text, and the words that go to a person. */
export default async function ChatbotSettingsPage() {
  await requireUser(OWNER_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const settings = await getChatbotSettings();

  return (
    <main className="flex flex-col gap-6 px-4 py-6">
      <Link href="/painel/configuracoes" className="text-sm text-brand-700 underline">
        ← Configurações
      </Link>
      <h1 className={ui.h1}>Atendimento automático (WhatsApp)</h1>
      <p className="text-sm text-slate-700">
        O robô só responde com o menu, com as{' '}
        <Link href="/painel/configuracoes/perguntas" className="text-brand-700 underline">
          perguntas frequentes
        </Link>{' '}
        aprovadas e com o texto de urgência abaixo. Nunca dá orientação de saúde: o que não
        entender, ou o que for pergunta de saúde, vai para uma pessoa da equipe.
      </p>
      <ActionForm
        action={saveChatbotSettingsAction}
        submitLabel="Salvar atendimento automático"
        ariaLabel="Atendimento automático"
      >
        <CheckboxField
          label="Atendimento automático ligado"
          name="enabled"
          defaultChecked={settings.enabled}
        />
        <p className={ui.hint}>
          Desligado, nenhuma resposta automática sai: toda conversa vai direto para a equipe. A
          mensagem de urgência continua saindo se houver texto e palavras de urgência.
        </p>
        <label className={ui.label}>
          <span className={ui.labelText}>Palavras de urgência (uma por linha)</span>
          <textarea
            name="emergencyKeywords"
            rows={8}
            defaultValue={keywordsToText(settings.emergencyKeywords)}
            className={ui.input}
          />
          <span className={ui.hint}>
            Se a mensagem tiver uma delas, o paciente recebe o texto abaixo na hora e o painel
            mostra um alerta vermelho. Valem mesmo quando a conversa está com a equipe. Acentos e
            maiúsculas não importam. Cada palavra também pega o começo de uma palavra maior e um
            erro de digitação, e uma expressão aceita até 2 palavras no meio. Entre aspas, vale só
            como escrita: &quot;não acorda&quot; não pega &quot;não acordo cedo&quot;.
          </span>
        </label>
        <label className={ui.label}>
          <span className={ui.labelText}>Texto de urgência</span>
          <textarea
            name="emergencyText"
            rows={5}
            maxLength={EMERGENCY_TEXT_MAX}
            defaultValue={settings.emergencyText}
            className={ui.input}
          />
          <span className={ui.hint}>Deve indicar o SAMU (192) e o CVV (188).</span>
        </label>
        <label className={ui.label}>
          <span className={ui.labelText}>
            Palavras que vão direto para uma pessoa (uma por linha)
          </span>
          <textarea
            name="humanKeywords"
            rows={8}
            defaultValue={keywordsToText(settings.humanKeywords)}
            className={ui.input}
          />
          <span className={ui.hint}>
            Perguntas sobre remédios, sintomas ou exames: o robô não tenta responder e chama a
            equipe. Obrigatório para ligar o atendimento automático. Um * no fim vale para o começo
            da palavra: remédio* também pega remédios.
          </span>
        </label>
      </ActionForm>
    </main>
  );
}
