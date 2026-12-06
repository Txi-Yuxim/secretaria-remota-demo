import { describe, expect, it } from 'vitest';
import { asksBeyond, isEmergency, readFlow, TEXTS } from './bot';
import { DEMO_CHATBOT_SETTINGS, DEMO_FAQ } from './demo-content';
import { matchFaq, parseFaqForm } from './faq';
import {
  chatbotSettingsSchema,
  DEFAULT_CHATBOT_SETTINGS,
  parseChatbotSettingsForm,
} from './settings';
import { DEMO_TEXT_ERROR } from '@/shared/demo/guards';
import { choiceNumber, isNo, isYes, matchesAny, normalizeText, parseKeywordList } from './text';

/** The settings form outside the demo, without WhatsApp. */
const parseForm = (fields: Record<string, string | undefined>) =>
  parseChatbotSettingsForm(fields, { demoMode: false, messagingProvider: 'email' });

describe('keyword matching', () => {
  it('ignores accents, case and punctuation', () => {
    expect(normalizeText('  Não CONSIGO, respirar!! ')).toBe('nao consigo respirar');
    expect(matchesAny('NÃO consigo respirar...', ['nao consigo respirar'])).toBe(true);
    expect(matchesAny('nao consigo respirar', ['Não consigo respirar'])).toBe(true);
  });

  it('matches whole words only', () => {
    expect(matchesAny('Maria das Dores', ['dor'])).toBe(false);
    expect(matchesAny('quero remarcar', ['marcar'])).toBe(false);
    expect(matchesAny('estou com dor', ['dor'])).toBe(true);
  });

  it('a keyword ending in * matches the start of a word, still from the start of the word', () => {
    expect(matchesAny('Preciso levar meus remédios?', ['remedi*'])).toBe(true);
    expect(matchesAny('tem que fazer EXAMES', ['exame*'])).toBe(true);
    expect(matchesAny('efeitos colaterais', ['efeitos colat*'])).toBe(true);
    expect(matchesAny('premedicação', ['medica*'])).toBe(false);
    expect(matchesAny('remédios', ['remedio'])).toBe(false);
    expect(parseKeywordList('remedi*\nremedi\nRemedi *')).toEqual(['remedi*', 'remedi']);
  });

  it('reads menu numbers, yes and no', () => {
    expect(['1', ' 2. ', '3)', '10'].map(choiceNumber)).toEqual([1, 2, 3, 10]);
    expect(['1 consulta', 'um', ''].map(choiceNumber)).toEqual([null, null, null]);
    expect(['Sim', 'SIM!', 's'].every(isYes)).toBe(true);
    expect(['Não', 'nao'].every(isNo)).toBe(true);
    expect(isYes('sim, mas antes uma dúvida')).toBe(false);
  });

  it('reads a keyword list typed one per line or with commas, without repeats', () => {
    expect(parseKeywordList('dor no peito\n  Falta de ar , falta de AR;\n\nsangramento')).toEqual([
      'dor no peito',
      'Falta de ar',
      'sangramento',
    ]);
  });
});

describe('FAQ advice guard', () => {
  const online = { question: 'Como funciona a consulta online?', keywords: ['online'] };

  it('"posso", "preciso" and "devo" alone never block an FAQ answer', () => {
    // Next to a health word ("remédios", "dor"), step 4 hands over before the FAQ (int tests).
    expect(asksBeyond('Posso levar o notebook na consulta online?', online)).toBe(false);
    expect(asksBeyond('Preciso de internet boa na consulta online?', online)).toBe(false);
    expect(asksBeyond('Devo entrar antes na consulta online?', online)).toBe(false);
  });

  it('other advice words block it whenever the approved question does not have them', () => {
    expect(asksBeyond('É perigoso fazer a consulta online?', online)).toBe(true);
    expect(asksBeyond('É normal a consulta online?', online)).toBe(true);
    for (const word of ['comer', 'beber', 'jejum', 'dirigir']) {
      expect(asksBeyond(`Consulta online: posso ${word}?`, online)).toBe(true);
    }
    const fasting = { question: 'Precisa de jejum?', keywords: ['jejum'] };
    expect(asksBeyond('precisa de jejum?', fasting)).toBe(false);
    const normal = { question: 'É normal atrasar?', keywords: ['atrasar'] };
    expect(asksBeyond('é normal atrasar?', normal)).toBe(false);
  });
});

describe('FAQ matching', () => {
  it('picks the entry with the most keywords found, and none when nothing matches', () => {
    expect(matchFaq('qual o valor da consulta?', DEMO_FAQ)?.question).toBe(
      'Quanto custa a consulta?',
    );
    expect(matchFaq('onde fica o endereço', DEMO_FAQ)?.question).toBe(
      'Qual o endereço do consultório?',
    );
    expect(matchFaq('isso é grave?', DEMO_FAQ)).toBeNull();
  });
});

describe('chatbot settings', () => {
  it('are off by default, with no emergency text in the code', () => {
    expect(DEFAULT_CHATBOT_SETTINGS).toEqual({
      enabled: false,
      emergencyKeywords: [],
      emergencyText: '',
      humanKeywords: [],
    });
  });

  it('cannot be switched on without the emergency text and keywords', () => {
    expect(chatbotSettingsSchema.safeParse({ enabled: true }).success).toBe(false);
    expect(
      parseForm({
        enabled: 'on',
        emergencyKeywords: 'dor no peito',
        emergencyText: '',
      }),
    ).toEqual({ ok: false, error: expect.stringContaining('texto de urgência') });
    expect(
      parseForm({
        enabled: 'on',
        emergencyKeywords: '',
        emergencyText: 'Ligue 192.',
      }),
    ).toMatchObject({ ok: false });
  });

  it('need the emergency text whenever there are emergency keywords, even switched off', () => {
    const noText = { enabled: false, emergencyKeywords: ['dor no peito'], emergencyText: '' };
    expect(chatbotSettingsSchema.safeParse(noText).success).toBe(false);
    expect(parseForm({ emergencyKeywords: 'dor no peito', emergencyText: '' })).toEqual({
      ok: false,
      error: expect.stringContaining('texto de urgência'),
    });
  });

  it('cannot be switched on without words that go straight to a person (rule 3)', () => {
    const noHuman = { ...DEMO_CHATBOT_SETTINGS, humanKeywords: [] };
    expect(chatbotSettingsSchema.safeParse(noHuman).success).toBe(false);
    expect(chatbotSettingsSchema.safeParse({ ...noHuman, enabled: false }).success).toBe(true);
    expect(
      parseForm({
        enabled: 'on',
        emergencyKeywords: 'dor no peito',
        emergencyText: 'Ligue 192.',
        humanKeywords: '',
      }),
    ).toEqual({ ok: false, error: expect.stringContaining('vão direto para uma pessoa') });
  });

  it('reads the form', () => {
    expect(
      parseForm({
        enabled: 'on',
        emergencyKeywords: 'dor no peito\nfalta de ar',
        emergencyText: '  Ligue 192.  ',
        humanKeywords: 'remédio, dose',
      }),
    ).toEqual({
      ok: true,
      value: {
        enabled: true,
        emergencyKeywords: ['dor no peito', 'falta de ar'],
        emergencyText: 'Ligue 192.',
        humanKeywords: ['remédio', 'dose'],
      },
    });
    expect(parseForm({})).toEqual({ ok: true, value: DEFAULT_CHATBOT_SETTINGS });
  });

  it.each([
    ['the emergency text', { emergencyText: 'Ligue 192 ou (11) 91234-5678.' }],
    ['an emergency keyword', { emergencyKeywords: 'dor no peito\nligar 11 91234-5678' }],
    ['a word that goes to a person', { humanKeywords: 'remédio*\nfulano@gmail.com' }],
  ])('refuses real contact data in %s, only in the demo (item 10)', (_l, change) => {
    const fields = {
      emergencyKeywords: 'dor no peito',
      emergencyText: 'Ligue 192.',
      humanKeywords: 'remédio*',
      ...change,
    };
    expect(parseChatbotSettingsForm(fields, { demoMode: true, messagingProvider: 'demo' })).toEqual(
      { ok: false, error: DEMO_TEXT_ERROR },
    );
    expect(parseForm(fields)).toMatchObject({ ok: true });
  });

  it.each(['whatsapp-cloud', 'whatsapp-manual-link'] as const)(
    'with %s, refuses to save without the emergency keywords and text, even switched off',
    (messagingProvider) => {
      const parse = (fields: Record<string, string>) =>
        parseChatbotSettingsForm(fields, { demoMode: false, messagingProvider });
      const refused = { ok: false, error: expect.stringContaining('WhatsApp') };
      expect(parse({})).toEqual(refused);
      expect(parse({ emergencyKeywords: '', emergencyText: 'Ligue 192.' })).toEqual(refused);
      expect(parse({ emergencyKeywords: 'dor no peito', emergencyText: '' })).toMatchObject({
        ok: false,
      });
      expect(parse({ emergencyKeywords: 'dor no peito', emergencyText: 'Ligue 192.' })).toEqual({
        ok: true,
        value: {
          ...DEFAULT_CHATBOT_SETTINGS,
          emergencyKeywords: ['dor no peito'],
          emergencyText: 'Ligue 192.',
        },
      });
      // Without WhatsApp, saving everything empty (bot off) is still allowed.
      expect(parseForm({})).toMatchObject({ ok: true });
    },
  );

  it('refuses texts and lists that are too long', () => {
    expect(parseForm({ emergencyText: 'a'.repeat(601) })).toMatchObject({
      ok: false,
    });
    const many = Array.from({ length: 61 }, (_, i) => `palavra${i}`).join('\n');
    expect(parseForm({ humanKeywords: many })).toMatchObject({ ok: false });
  });

  it('demo example settings are valid and mention SAMU 192 and CVV 188', () => {
    expect(chatbotSettingsSchema.parse(DEMO_CHATBOT_SETTINGS)).toEqual(DEMO_CHATBOT_SETTINGS);
    expect(DEMO_CHATBOT_SETTINGS.emergencyText).toMatch(/192[\s\S]*188/);
  });
});

describe('FAQ form', () => {
  const valid = {
    question: 'Tem estacionamento?',
    keywords: 'estacionamento, vaga',
    answer: 'Sim, no prédio.',
    active: 'on',
    position: '3',
  };

  it('reads a valid entry', () => {
    expect(parseFaqForm(valid, { demoMode: true })).toEqual({
      ok: true,
      value: {
        question: 'Tem estacionamento?',
        keywords: ['estacionamento', 'vaga'],
        answer: 'Sim, no prédio.',
        active: true,
        position: 3,
      },
    });
  });

  it.each([
    ['no question', { question: '' }],
    ['no answer', { answer: '' }],
    ['no keyword', { keywords: ' , ' }],
    ['a bad position', { position: '-1' }],
    ['an answer too long', { answer: 'a'.repeat(1001) }],
  ])('refuses %s', (_l, change) => {
    expect(parseFaqForm({ ...valid, ...change }, { demoMode: true }).ok).toBe(false);
  });

  it('refuses real contact data only in the demo', () => {
    const withPhone = { ...valid, answer: 'Ligue (11) 91234-5678.' };
    expect(parseFaqForm(withPhone, { demoMode: true })).toMatchObject({ ok: false });
    expect(parseFaqForm(withPhone, { demoMode: false })).toMatchObject({ ok: true });
  });
});

describe('fixed bot texts', () => {
  it('never carry health advice: no medicine, dose, symptom or diagnosis words', () => {
    const fixed = [
      TEXTS.menu('Dra. Exemplo'),
      TEXTS.notUnderstood,
      TEXTS.handoffRequested,
      TEXTS.handoffNotUnderstood,
      TEXTS.handoffClinical,
      TEXTS.askName,
      TEXTS.noAppointments,
    ].join('\n');
    expect(matchesAny(fixed, DEMO_CHATBOT_SETTINGS.humanKeywords)).toBe(false);
  });

  it('a stored flow that no longer parses is dropped', () => {
    expect(readFlow({ step: 'book_day', typeId: 'x' })).toBeNull();
    expect(readFlow(null)).toBeNull();
  });
});

describe('emergency detection (rule 4)', () => {
  const emergency = (text: string) => isEmergency(text, DEMO_CHATBOT_SETTINGS);

  it.each([
    'Estou sangrando muito',
    'acho que vou desmaiar',
    'desmaiei agora há pouco',
    'ele está tendo uma convulsao',
    'SOCORRO',
    'é urgente!!',
    'tô com falta de ar',
    'dor no peito',
    'dores no peito desde cedo',
    'dor no peto',
    'dor no pieto',
    'dôr no peitu',
    'quero me suicidar',
    'pensando em suicidio',
    'nao consigo respirrar',
    'emergencia',
    'emergencias',
  ])('fires on "%s"', (text) => {
    expect(emergency(text)).toBe(true);
  });

  it.each([
    'Bom dia, tudo bem?',
    'Quero desmarcar minha consulta',
    'Qual o endereço do consultório?',
    'Meu nome é Maria das Dores',
    'Pode ser na sexta às 10h?',
    'Obrigada pela ajuda',
    'O ar condicionado da sala funciona?',
    'Vou levar meu filho junto',
    'Consulta online ou presencial?',
    'Queria saber o valor',
    'Moro perto do consultório',
    'Preciso de recibo para o convênio',
    'Quero remarcar para depois do almoço',
    'Sim, concordo',
    'Faltam documentos?',
  ])('does not fire on "%s"', (text) => {
    expect(emergency(text)).toBe(false);
  });

  it('finds an expression with up to 2 words between its words, in order', () => {
    const settings = { ...DEMO_CHATBOT_SETTINGS, emergencyKeywords: ['dor no peito'] };
    expect(isEmergency('dor forte no peito', settings)).toBe(true);
    expect(isEmergency('dor muito forte no meu peito', settings)).toBe(true);
    expect(isEmergency('dor bem muito forte no peito', settings)).toBe(false);
    expect(isEmergency('no peito uma dor', settings)).toBe(false);
  });

  it('reads common abbreviations, missing spaces and 0 for o', () => {
    const settings = {
      ...DEMO_CHATBOT_SETTINGS,
      emergencyKeywords: ['não consigo respirar', 'quero morrer', 'falta de ar', 'estou caindo'],
    };
    expect(isEmergency('n consigo respirar', settings)).toBe(true);
    expect(isEmergency('q morrer', settings)).toBe(true);
    expect(isEmergency('qro morrer', settings)).toBe(true);
    expect(isEmergency('kero morrer', settings)).toBe(true);
    expect(isEmergency('to caindo', settings)).toBe(true);
    expect(isEmergency('falta d ar', settings)).toBe(true);
    expect(isEmergency('faltadear', settings)).toBe(true);
    expect(isEmergency('falta dear', settings)).toBe(true);
    expect(isEmergency('nã0 consigo respirar', settings)).toBe(true);
    // Joined words count only from the start to the end of words: never inside a word.
    expect(isEmergency('afaltadearte', settings)).toBe(false);
    expect(isEmergency('falta de argumento', settings)).toBe(false);
  });

  it('an expression in quotes is exact: whole words, together, no typo, no longer word', () => {
    const settings = {
      ...DEMO_CHATBOT_SETTINGS,
      emergencyKeywords: ['"não acorda"', '“apagou”'],
    };
    for (const text of ['minha mãe não acorda', 'NAO ACORDA!', 'n acorda', 'ele apagou']) {
      expect(isEmergency(text, settings)).toBe(true);
    }
    for (const text of [
      'não acordo cedo',
      'não acordaram ainda',
      'não quer acorda',
      'naoacorda',
      'apagouu',
      'apagoi',
      'a luz apagava',
    ]) {
      expect(isEmergency(text, settings)).toBe(false);
    }
  });

  it('keeps an exact expression and the same words without quotes as two entries', () => {
    expect(parseKeywordList(['"não acorda"', 'não acorda', '“Não Acorda”'].join('\n'))).toEqual([
      '"não acorda"',
      'não acorda',
    ]);
    // Elsewhere (FAQ, words that go to a person) quotes change nothing: matches are whole words.
    expect(matchesAny('estou com dor', ['"dor"'])).toBe(true);
  });

  it('accepts one typo only in words of 5 letters or more', () => {
    const settings = { ...DEMO_CHATBOT_SETTINGS, emergencyKeywords: ['dor no peito', 'ar'] };
    expect(isEmergency('dor no peto', settings)).toBe(true);
    expect(isEmergency('dor no pto', settings)).toBe(false);
    expect(isEmergency('dar no peito', settings)).toBe(false);
    expect(isEmergency('ai', settings)).toBe(false);
  });
});

/**
 * The phrases of the post-D4 security review, against the demo list. No list covers every
 * emergency: the doctor reviews and approves the final one (CLAUDE.md, section 14).
 */
describe('emergency detection: phrases of the post-D4 review', () => {
  const emergency = (text: string) => isEmergency(text, DEMO_CHATBOT_SETTINGS);

  it.each([
    // Already found before the review.
    'to com dor no peito',
    'dor no peitu',
    'dor no pêto',
    'aperto no peito',
    'falta de ar',
    'nao consigo respira',
    'nao consigo respirar direito',
    'desmaiou',
    'dismaiou',
    'desmaio',
    'convulsao',
    'convulsionou',
    'esta tendo convulsões',
    'sangrando muito',
    'sangramento',
    'overdose',
    'overdoze',
    'quero me matar',
    'qro me matar',
    'vou me matar',
    'vo me mata',
    'me mata',
    'quero morre',
    'quero morrer',
    'pensando em suicidio',
    'suicidio',
    'sucidio',
    'socorro',
    'socoro',
    'sokorro',
    'socorrooo',
    'SOCORRO!!!',
    'urgente',
    'é urgente',
    'URGENTE',
    'urgencia',
    'emergencia',
    'emergência!!!',
  ])('still fires on "%s"', (text) => {
    expect(emergency(text)).toBe(true);
  });

  it.each([
    // Up to 2 words between the words of an expression.
    'dor forte no peito',
    'dor no meu peito',
    'não to conseguindo respirar',
    // Abbreviations.
    'n consigo respirar',
    'qro morrer',
    'falta d ar',
    // Without spaces, and 0 for o.
    'dornopeito',
    'faltadear',
    'd0r no peito',
  ])('now fires on "%s", missed before the review', (text) => {
    expect(emergency(text)).toBe(true);
  });

  it.each([
    'peito doendo',
    'pressão no peito',
    'estou sem ar',
    'hemorragia',
    'saindo muito sangue',
    'estou vomitando sangue',
    'sangue na urina',
    'tem sangue nas fezes',
    'meu pai está tossindo sangue',
    'acho que é um infarto',
    'ele teve um AVC',
    'acho que foi um derrame',
    'ficou com a boca torta',
    'o bebê engasgou',
    'ele apagou',
    'minha mãe não acorda',
    'não quero mais viver',
    'vou acabar com tudo',
    'vou tirar minha própria vida',
    'SOS',
    'tomei todos os remédios',
    'tomei muito remédio',
  ])('fires on "%s", added to the demo list after the review', (text) => {
    expect(emergency(text)).toBe(true);
  });

  it.each([
    'qual o horário',
    'Qual o horário de atendimento?',
    'quero marcar consulta',
    'Quero marcar uma consulta para minha filha',
    'preciso remarcar',
    'quero cancelar minha consulta',
    'quero desmarcar',
    'obrigado',
    'Obrigada, até amanhã!',
    'oi',
    'bom dia',
    'boa tarde, tudo bem?',
    'menu',
    '1',
    'sim',
    'não',
    'n',
    'qual o valor da consulta?',
    'aceita pix?',
    'onde fica o consultório?',
    'vocês atendem convênio?',
    'como funciona a consulta online?',
    'quanto tempo dura a consulta?',
    'tem horário amanhã de manhã?',
    'vou chegar 10 minutos atrasado',
    'posso levar acompanhante?',
    'o que levar no dia?',
    'o q eu levo no dia?',
    'meu filho tem consulta na sexta',
    'pode confirmar minha consulta?',
    'quero falar com a secretária',
    'tem estacionamento?',
    'preciso de um recibo',
    'vocês abrem sábado?',
    'tá bom, obrigado',
    'to chegando',
    'Maria das Dores Silva',
    'João Pedro Souza',
    'sem atraso, chego às 10h',
    'Pode me ajudar a marcar uma consulta?',
    'Exame de sangue precisa de jejum?',
    'Não acordo cedo, tem horário à tarde?',
    'me ajuda a remarcar',
    'o resultado do exame de sangue saiu?',
    'apaguei a mensagem sem querer',
  ])('does not fire on the common message "%s"', (text) => {
    expect(emergency(text)).toBe(false);
  });

  it.each([
    // Known and accepted (CLAUDE.md, section 14): a false alarm only calls a person.
    'Maria do Socorro',
    'Pesquisa de sangue oculto nas fezes',
  ])('fires on "%s", a known false positive of the demo list', (text) => {
    expect(emergency(text)).toBe(true);
  });
});
