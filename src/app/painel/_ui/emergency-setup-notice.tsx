import Link from 'next/link';
import type { UserRole } from '@/modules/auth/schema';

/**
 * A fixed notice on every panel page while the emergency keywords or text are missing or the
 * saved value is invalid (rule 4): messages go straight to a person, and WhatsApp cannot be
 * switched on until the doctor saves them.
 */
export function EmergencySetupNotice({
  status,
  role,
}: {
  status: 'missing' | 'invalid';
  role: UserRole;
}) {
  return (
    <div role="status" className="flex flex-col gap-1 bg-amber-100 px-4 py-3 text-amber-950">
      <p className="font-semibold">
        {status === 'invalid'
          ? 'A configuração do atendimento automático salva está inválida.'
          : 'Faltam as palavras ou o texto de urgência do atendimento automático.'}
      </p>
      <p className="text-sm">
        Enquanto isso, toda mensagem vai direto para a equipe, sem resposta automática nem texto de
        urgência, e o WhatsApp não pode ser ligado.{' '}
        {role === 'owner' ? (
          <Link href="/painel/configuracoes/atendimento" className="font-semibold underline">
            Configurar agora
          </Link>
        ) : (
          'A médica configura em Configurações → Atendimento automático.'
        )}
      </p>
    </div>
  );
}
