import type { FaqInput } from './faq';
import type { ChatbotSettings } from './settings';

/**
 * Fictitious example texts, written only by the demo seed (DEMO_MODE=true). They are not the
 * doctor's texts: hers replace these in production (CLAUDE.md, sections 14 and 16), and none of
 * them gives any guidance about health.
 */

export const DEMO_CHATBOT_SETTINGS: ChatbotSettings = {
  enabled: true,
  // Matched also as the start of a longer word, from 5 letters with one typo, with up to 2 words
  // between the words of an expression, abbreviations and missing spaces (text.ts); in quotes,
  // only as typed ("não acorda" never takes "não acordo cedo"). Only an example: no list covers
  // every emergency, and the doctor approves hers. "sangue" alone and "me ajuda" are left out:
  // "exame de sangue" and "me ajuda a marcar" are everyday messages of a practice.
  emergencyKeywords: [
    'dor no peito',
    'dor nu peito',
    'dores no peito',
    'aperto no peito',
    'pressão no peito',
    'peito doendo',
    'infarto',
    'falta de ar',
    'sem ar',
    'não consigo respirar',
    'não consegue respirar',
    'engasgou',
    'avc',
    'derrame',
    'boca torta',
    '"apagou"',
    '"não acorda"',
    'desmaio',
    'desmaiou',
    'desmaiar',
    'desmaiei',
    'convulsão',
    'convulsionando',
    'sangramento',
    'sangrando',
    'hemorragia',
    'muito sangue',
    'vomitando sangue',
    'tossindo sangue',
    'sangue na urina',
    'sangue nas fezes',
    'overdose',
    'tomei todos os remédios',
    'tomei muito remédio',
    'suicídio',
    'suicidar',
    'me matar',
    'quero morrer',
    'tirar minha vida',
    'tirar minha própria vida',
    'não quero mais viver',
    'vou acabar com tudo',
    'socorro',
    'sos',
    'emergência',
    'urgência',
    'urgente',
  ],
  emergencyText:
    'Texto de exemplo da demonstração. Este canal não atende urgências. Se for uma emergência, ' +
    'ligue agora para o SAMU, no 192. Se você está pensando em tirar a própria vida ou precisa ' +
    'conversar, ligue para o CVV, no 188, a qualquer hora. Já avisamos a equipe.',
  // A final * matches the start of a word: "remédio*" also takes "remédios".
  humanKeywords: [
    'remédio*',
    'medicamento*',
    'medicação',
    'medicações',
    'comprimido*',
    'dose*',
    'tomar',
    'tomo',
    'tomei',
    'tomando',
    'sintoma*',
    'dor',
    'dores',
    'doendo',
    'febre*',
    'exame*',
    'resultado*',
    'receita*',
    'diagnóstico*',
    'tratamento*',
    'efeito colateral',
    'efeitos colaterais',
    'alergia*',
    'alérgic*',
    'grávida*',
    'gestante*',
  ],
};

export const DEMO_FAQ: readonly FaqInput[] = [
  {
    question: 'Qual o endereço do consultório?',
    keywords: ['endereço', 'endereco', 'onde fica', 'localização', 'como chegar'],
    answer:
      'Endereço fictício da demonstração: Rua Exemplo, 123, sala 45, Bairro Modelo. ' +
      'Há estacionamento conveniado no prédio.',
    active: true,
    position: 1,
  },
  {
    question: 'Qual o horário de atendimento?',
    keywords: ['horário de atendimento', 'que horas abre', 'que horas fecha', 'funcionamento'],
    answer: 'Atendimento de segunda a sexta, das 8h às 12h e das 14h às 18h (horário de exemplo).',
    active: true,
    position: 2,
  },
  {
    question: 'Vocês atendem convênio?',
    keywords: ['convênio', 'convenio', 'plano de saúde', 'plano', 'reembolso'],
    answer:
      'Exemplo: o atendimento é particular. Emitimos recibo para você pedir reembolso ao seu plano.',
    active: true,
    position: 3,
  },
  {
    question: 'Quanto custa a consulta?',
    keywords: ['valor', 'preço', 'preco', 'quanto custa', 'pagamento', 'pix', 'cartão'],
    answer: 'Valor de exemplo: R$ 300,00. Aceitamos Pix e cartão (texto fictício da demonstração).',
    active: true,
    position: 4,
  },
  {
    question: 'Como funciona a consulta online?',
    keywords: ['online', 'videochamada', 'teleconsulta', 'vídeo', 'video'],
    answer:
      'Na hora marcada, abra o link da sala que vem na página da sua consulta. Use um lugar ' +
      'reservado e uma boa conexão de internet.',
    active: true,
    position: 5,
  },
  {
    question: 'O que levar no dia?',
    keywords: ['levar', 'documento', 'documentos', 'trazer'],
    answer: 'Leve um documento com foto e chegue com 10 minutos de antecedência.',
    active: true,
    position: 6,
  },
];
