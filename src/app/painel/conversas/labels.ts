import type { ConversationState, HandoffReason } from '@/modules/chatbot/schema';

export const STATE_LABELS: Record<ConversationState, string> = {
  bot: 'Atendimento automático',
  waiting_human: 'Esperando uma pessoa',
  human: 'Com a equipe',
};

export const REASON_LABELS: Record<HandoffReason, string> = {
  requested: 'pediu para falar com uma pessoa',
  not_understood: 'o robô não entendeu duas vezes',
  emergency: 'URGÊNCIA: palavra de risco',
  clinical: 'pergunta que só uma pessoa responde',
  bot_off: 'atendimento automático desligado',
  team: 'assumida pela equipe',
  error: 'falha no atendimento automático',
};

export const STATE_BADGE: Record<ConversationState, string> = {
  bot: 'bg-slate-100 text-slate-800',
  waiting_human: 'bg-amber-100 text-amber-950',
  human: 'bg-sky-100 text-sky-900',
};
