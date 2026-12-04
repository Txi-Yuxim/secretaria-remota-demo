import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUser } from '@/modules/auth/next';
import {
  END_TIME_PATTERN,
  formatPrice,
  MODALITY_LABELS,
} from '@/modules/scheduling/availability-input';
import {
  getProfessionalId,
  listExceptions,
  listRules,
  listServiceTypes,
} from '@/modules/scheduling/availability';
import { countBlockConflicts } from '@/modules/scheduling/block-conflicts';
import type {
  AvailabilityException,
  AvailabilityRule,
  ServiceType,
} from '@/modules/scheduling/schema';
import { getSchedulingSettings } from '@/modules/settings/scheduling-settings';
import {
  formatDateTime,
  formatMinutes,
  formatTime,
  toLocalDate,
  weekdayName,
} from '@/shared/time/zoned';
import { PANEL_ROLES, param, panelNow } from '../_lib/context';
import { ActionForm } from '../_ui/action-form';
import { CheckboxField, Hidden, SelectField, TextField } from '../_ui/fields';
import { ui } from '../_ui/styles';
import {
  deleteExceptionAction,
  deleteRuleAction,
  saveExceptionAction,
  saveRuleAction,
  saveServiceTypeAction,
} from './actions';
import { TooManyRequests } from '@/app/_ui/public-notices';
import { panelPageLimited } from '../_lib/rate-limit';

export const metadata: Metadata = { title: 'Minha agenda' };

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: weekdayName(d) }));
const MODALITIES = Object.entries(MODALITY_LABELS).map(([value, label]) => ({ value, label }));

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function MyAgendaPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return <TooManyRequests />;
  const query = await searchParams;
  const now = await panelNow();
  const professionalId = await getProfessionalId();
  const [types, rules, exceptions, settings] = await Promise.all([
    listServiceTypes(),
    listRules(professionalId),
    listExceptions(professionalId, {
      start: now,
      end: new Date(now.getTime() + 2 * 366 * 86_400_000),
    }),
    getSchedulingSettings(),
  ]);
  const conflictCounts = await countBlockConflicts(exceptions);
  const kept = Number(param(query.mantidas));
  const cancelled = Number(param(query.canceladas));
  const decided =
    param(query.mantidas) !== '' && Number.isInteger(kept) && Number.isInteger(cancelled);
  const typeOptions = [
    { value: '', label: 'Todos os tipos' },
    ...types.filter((t) => t.active).map((t) => ({ value: t.id, label: t.name })),
  ];

  return (
    <main className="flex flex-col gap-8 px-4 py-6">
      <h1 className={ui.h1}>Minha agenda</h1>
      {decided && (
        <p role="status" className="rounded-lg bg-green-100 px-3 py-2 text-green-900">
          Decisões aplicadas: {kept === 1 ? '1 consulta mantida' : `${kept} consultas mantidas`},{' '}
          {cancelled === 1 ? '1 cancelada' : `${cancelled} canceladas`}.
        </p>
      )}

      <section className={ui.section} aria-labelledby="types-title">
        <h2 id="types-title" className={ui.h2}>
          Tipos de consulta
        </h2>
        <ul className="flex flex-col gap-2">
          {types.map((type) => (
            <li key={type.id} className={ui.card}>
              <details>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                  <span>
                    <span
                      className={`font-medium ${type.active ? '' : 'text-slate-500 line-through'}`}
                    >
                      {type.name}
                    </span>
                    <span className="block text-sm text-slate-600">
                      {type.durationMinutes} min · {MODALITY_LABELS[type.modality]}
                      {type.priceCents !== null && ` · ${formatPrice(type.priceCents)}`}
                      {!type.active && ' · desativado'}
                    </span>
                  </span>
                  <span className="text-sm text-brand-700 underline">Editar</span>
                </summary>
                <div className="mt-3">
                  <ServiceTypeForm type={type} />
                </div>
              </details>
            </li>
          ))}
        </ul>
        <details className={ui.card}>
          <summary className="cursor-pointer font-medium text-brand-700">
            + Novo tipo de consulta
          </summary>
          <div className="mt-3">
            <ServiceTypeForm />
          </div>
        </details>
      </section>

      <section className={ui.section} aria-labelledby="rules-title">
        <h2 id="rules-title" className={ui.h2}>
          Horários semanais
        </h2>
        <p className={ui.hint}>Horário de Brasília. Pode haver mais de um período no mesmo dia.</p>
        {rules.length === 0 && <p className="text-slate-600">Nenhum horário cadastrado.</p>}
        <ul className="flex flex-col gap-2">
          {rules.map((rule) => (
            <li key={rule.id} className={ui.card}>
              <details>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                  <span>
                    <span className="font-medium capitalize">{weekdayName(rule.weekday)}</span>{' '}
                    {formatMinutes(rule.startMinute)}–{formatMinutes(rule.endMinute)}
                    <span className="block text-sm text-slate-600">
                      {types.find((t) => t.id === rule.serviceTypeId)?.name ?? 'Todos os tipos'}
                    </span>
                  </span>
                  <span className="text-sm text-brand-700 underline">Editar</span>
                </summary>
                <div className="mt-3 flex flex-col gap-3">
                  <RuleForm rule={rule} typeOptions={typeOptions} />
                  <ActionForm
                    action={deleteRuleAction}
                    submitLabel="Remover horário"
                    submitClassName={ui.danger}
                  >
                    <Hidden name="id" value={rule.id} />
                  </ActionForm>
                </div>
              </details>
            </li>
          ))}
        </ul>
        <details className={ui.card}>
          <summary className="cursor-pointer font-medium text-brand-700">+ Novo horário</summary>
          <div className="mt-3">
            <RuleForm typeOptions={typeOptions} />
          </div>
        </details>
      </section>

      <section className={ui.section} aria-labelledby="exceptions-title">
        <h2 id="exceptions-title" className={ui.h2}>
          Bloqueios e horários extras
        </h2>
        <p className={ui.hint}>
          Bloqueio: férias, congressos, compromissos. Horário extra: atender fora dos horários
          semanais. Deixe as horas em branco para o dia inteiro.
        </p>
        {exceptions.length === 0 && (
          <p className="text-slate-600">Nenhum bloqueio ou extra à frente.</p>
        )}
        <ul className="flex flex-col gap-2">
          {exceptions.map((exception) => (
            <li key={exception.id} className={ui.card}>
              <details>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">
                      {exception.kind === 'block' ? 'Bloqueio' : 'Horário extra'}
                      {exception.label ? `: ${exception.label}` : ''}
                    </span>
                    <span className="block text-sm text-slate-600">
                      {formatDateTime(exception.startsAt)} até {formatDateTime(exception.endsAt)}
                    </span>
                  </span>
                  <span className="text-sm text-brand-700 underline">Editar</span>
                </summary>
                <div className="mt-3 flex flex-col gap-3">
                  <ExceptionForm exception={exception} typeOptions={typeOptions} />
                  <ActionForm
                    action={deleteExceptionAction}
                    submitLabel="Remover"
                    submitClassName={ui.danger}
                  >
                    <Hidden name="id" value={exception.id} />
                  </ActionForm>
                </div>
              </details>
              {conflictCounts.has(exception.id) && (
                <Link
                  href={`/painel/minha-agenda/bloqueios/${exception.id}`}
                  className="mt-2 block text-sm text-amber-900 underline"
                >
                  {conflictCounts.get(exception.id) === 1
                    ? '1 consulta marcada neste período'
                    : `${conflictCounts.get(exception.id)} consultas marcadas neste período`}{' '}
                  · revisar
                </Link>
              )}
            </li>
          ))}
        </ul>
        <details className={ui.card}>
          <summary className="cursor-pointer font-medium text-brand-700">
            + Novo bloqueio ou extra
          </summary>
          <div className="mt-3">
            <ExceptionForm typeOptions={typeOptions} />
          </div>
        </details>
      </section>

      <section className={ui.section} aria-labelledby="rules-settings-title">
        <h2 id="rules-settings-title" className={ui.h2}>
          Regras da agenda
        </h2>
        <ul className="list-disc pl-5 text-sm text-slate-700">
          <li>Antecedência mínima para marcar: {settings.minAdvanceMinutes} min</li>
          <li>Antecedência máxima: {settings.maxAdvanceDays} dias</li>
          <li>Intervalo entre consultas: {settings.bufferMinutes} min</li>
          <li>Horários oferecidos a cada {settings.slotStepMinutes} min</li>
          <li>Prazo para cancelar ou remarcar sem custo: {settings.cancelDeadlineHours} h</li>
          <li>Remarcações permitidas pelo paciente: {settings.maxReschedules}</li>
          <li>
            Lembretes: na véspera às {settings.reminderDayBeforeHour}:00 e{' '}
            {settings.reminderHoursBefore} h antes
          </li>
          <li>
            Prazo para aceitar um horário da lista de espera: {settings.waitlistOfferMinutes} min
          </li>
        </ul>
        {user.role === 'owner' ? (
          <Link href="/painel/configuracoes" className="text-sm text-brand-700 underline">
            Mudar as regras em Configurações
          </Link>
        ) : (
          <p className={ui.hint}>Só a médica muda estas regras.</p>
        )}
      </section>
    </main>
  );
}

function ServiceTypeForm({ type }: { type?: ServiceType }) {
  return (
    <ActionForm
      action={saveServiceTypeAction}
      submitLabel={type ? 'Salvar tipo' : 'Cadastrar tipo'}
      resetOnSuccess={!type}
      ariaLabel={type ? `Editar ${type.name}` : 'Novo tipo de consulta'}
    >
      {type && <Hidden name="id" value={type.id} />}
      <TextField label="Nome" name="name" defaultValue={type?.name} required maxLength={80} />
      <TextField
        label="Duração (minutos)"
        name="durationMinutes"
        type="number"
        min={5}
        max={480}
        step={5}
        defaultValue={type?.durationMinutes ?? 50}
        required
      />
      <SelectField
        label="Modalidade"
        name="modality"
        defaultValue={type?.modality}
        options={MODALITIES}
      />
      <TextField
        label="Preço (opcional)"
        name="price"
        inputMode="decimal"
        placeholder="250,00"
        defaultValue={
          type?.priceCents != null ? (type.priceCents / 100).toFixed(2).replace('.', ',') : ''
        }
      />
      <CheckboxField
        label="Mostrar o preço na página de agendamento"
        name="showPrice"
        defaultChecked={type?.showPrice}
      />
      {type && <CheckboxField label="Ativo" name="active" defaultChecked={type.active} />}
    </ActionForm>
  );
}

function RuleForm({
  rule,
  typeOptions,
}: {
  rule?: AvailabilityRule;
  typeOptions: { value: string; label: string }[];
}) {
  return (
    <ActionForm
      action={saveRuleAction}
      submitLabel={rule ? 'Salvar horário' : 'Cadastrar horário'}
      resetOnSuccess={!rule}
      ariaLabel={rule ? 'Editar horário' : 'Novo horário'}
    >
      {rule && <Hidden name="id" value={rule.id} />}
      <SelectField
        label="Dia da semana"
        name="weekday"
        defaultValue={rule ? String(rule.weekday) : '1'}
        options={WEEKDAYS}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Início"
          name="start"
          type="time"
          defaultValue={rule ? formatMinutes(rule.startMinute) : '08:00'}
          required
        />
        <TextField
          label="Fim"
          name="end"
          // Text, not type="time": the native time field cannot hold 24:00 (end of the day).
          type="text"
          inputMode="numeric"
          pattern={END_TIME_PATTERN}
          title="HH:MM, de 00:01 a 24:00"
          placeholder="HH:MM"
          defaultValue={rule ? formatMinutes(rule.endMinute) : '12:00'}
          hint="Use 24:00 para meia-noite."
          required
        />
      </div>
      <SelectField
        label="Tipo de consulta"
        name="serviceTypeId"
        defaultValue={rule?.serviceTypeId ?? ''}
        options={typeOptions}
      />
    </ActionForm>
  );
}

function ExceptionForm({
  exception,
  typeOptions,
}: {
  exception?: AvailabilityException;
  typeOptions: { value: string; label: string }[];
}) {
  return (
    <ActionForm
      action={saveExceptionAction}
      submitLabel={exception ? 'Salvar' : 'Cadastrar'}
      resetOnSuccess={!exception}
      ariaLabel={exception ? 'Editar bloqueio ou extra' : 'Novo bloqueio ou extra'}
    >
      {exception && <Hidden name="id" value={exception.id} />}
      <SelectField
        label="Tipo"
        name="kind"
        defaultValue={exception?.kind ?? 'block'}
        options={[
          { value: 'block', label: 'Bloqueio (não atender)' },
          { value: 'extra', label: 'Horário extra (atender)' },
        ]}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="De (data)"
          name="startDate"
          type="date"
          defaultValue={exception ? toLocalDate(exception.startsAt) : ''}
          required
        />
        <TextField
          label="Hora (opcional)"
          name="startTime"
          type="time"
          defaultValue={exception ? formatTime(exception.startsAt) : ''}
        />
        <TextField
          label="Até (data)"
          name="endDate"
          type="date"
          defaultValue={exception ? toLocalDate(new Date(exception.endsAt.getTime() - 1)) : ''}
        />
        <TextField
          label="Hora (opcional)"
          name="endTime"
          type="time"
          defaultValue={
            exception && formatTime(exception.endsAt) !== '00:00'
              ? formatTime(exception.endsAt)
              : ''
          }
        />
      </div>
      <TextField
        label="Descrição (opcional)"
        name="label"
        maxLength={60}
        defaultValue={exception?.label ?? ''}
        placeholder="Férias"
      />
      <SelectField
        label="Só para o tipo (horário extra)"
        name="serviceTypeId"
        defaultValue={exception?.serviceTypeId ?? ''}
        options={typeOptions}
      />
    </ActionForm>
  );
}
