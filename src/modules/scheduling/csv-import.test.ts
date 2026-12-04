import { describe, expect, it } from 'vitest';
import { DEMO_CPF_ERROR, DEMO_EMAIL_ERROR, DEMO_PHONE_ERROR } from '@/modules/patients/validation';
import { parseImportCsv } from './csv-import';
import type { ServiceType } from './schema';

const type = (name: string, overrides: Partial<ServiceType> = {}): ServiceType => ({
  id: `id-${name}`,
  name,
  durationMinutes: 50,
  modality: 'in_person',
  priceCents: null,
  showPrice: false,
  active: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...overrides,
});

const serviceTypes = [
  type('Consulta'),
  type('Retorno', { durationMinutes: 30 }),
  type('Antiga', { active: false }),
];
const now = new Date('2026-12-01T12:00:00Z');
const HEADER = 'data;hora;paciente;telefone;email;tipo';
const parse = (lines: string[], demoMode = true) =>
  parseImportCsv([HEADER, ...lines].join('\n'), { demoMode, now, serviceTypes });

describe('parseImportCsv', () => {
  it('reads valid lines, with local time, type defaults and folded names', () => {
    const result = parse(['07/12/2026;09:00;Ana Exemplo;(00) 90000-0001;ana@example.com;consulta']);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      {
        line: 2,
        startsAt: new Date('2026-12-07T12:00:00Z'),
        durationMinutes: 50,
        modality: 'in_person',
        serviceTypeId: 'id-Consulta',
        serviceTypeName: 'Consulta',
        patient: {
          name: 'Ana Exemplo',
          phone: '+5500900000001',
          email: 'ana@example.com',
          cpf: null,
          preferredChannel: 'whatsapp',
        },
      },
    ]);
  });

  it('accepts accents and aliases in the header, ISO dates, duration and modality', () => {
    const text = [
      'Data;Horário;Nome;Celular;E-mail;Tipo;Duração;Modalidade;Observação',
      '2026-12-07;9h30;Bia;+55 00 90000-0002;;Retorno;45;Online;x',
    ].join('\n');
    const result = parseImportCsv(text, { demoMode: true, now, serviceTypes });
    expect(result.errors).toEqual([]);
    expect(result.ignoredColumns).toEqual(['Observação']);
    expect(result.rows[0]).toMatchObject({
      startsAt: new Date('2026-12-07T12:30:00Z'),
      durationMinutes: 45,
      modality: 'online',
    });
  });

  it('explains the demo restrictions line by line: phone, e-mail and CPF', () => {
    const text = [
      `${HEADER};cpf`,
      '07/12/2026;09:00;Ana;(11) 91234-5678;ana@gmail.com;Consulta;',
      '07/12/2026;11:00;Bia;(00) 90000-0002;;Consulta;123.456.789-09',
    ].join('\n');
    const result = parseImportCsv(text, { demoMode: true, now, serviceTypes });
    expect(result.rows).toEqual([]);
    expect(result.errors).toEqual([
      { line: 2, messages: [DEMO_PHONE_ERROR, DEMO_EMAIL_ERROR] },
      { line: 3, messages: [DEMO_CPF_ERROR] },
    ]);
    expect(DEMO_PHONE_ERROR).toMatch(/demonstração.*DDD 00/);
  });

  it('accepts real phones and CPF outside demo mode', () => {
    const text = [
      `${HEADER};cpf`,
      '07/12/2026;09:00;Ana;(11) 91234-5678;;Consulta;123.456.789-09',
    ].join('\n');
    const result = parseImportCsv(text, { demoMode: false, now, serviceTypes });
    expect(result.errors).toEqual([]);
    expect(result.rows[0]!.patient).toMatchObject({ phone: '+5511912345678', cpf: '12345678909' });
  });

  it('reports every problem of a line, with its line number', () => {
    const result = parse([
      '31/02/2026;25:00;;123;x;Inexistente',
      '07/12/2026;09:00;Ana;(00) 90000-0001;;Antiga',
    ]);
    expect(result.rows).toEqual([]);
    expect(result.errors[0]!.line).toBe(2);
    expect(result.errors[0]!.messages).toEqual([
      'Data inválida. Use DD/MM/AAAA, por exemplo 07/12/2026.',
      'Hora inválida. Use HH:MM, por exemplo 09:00.',
      'Tipo de consulta "Inexistente" não existe ou está desativado. Tipos ativos: Consulta, Retorno.',
      'Informe o nome.',
      DEMO_PHONE_ERROR,
      'E-mail inválido.',
    ]);
    expect(result.errors[1]).toMatchObject({
      line: 3,
      messages: [expect.stringMatching(/"Antiga"/)],
    });
  });

  it('refuses past appointments', () => {
    const result = parse(['01/12/2026;08:00;Ana;(00) 90000-0001;;Consulta']);
    expect(result.errors[0]!.messages).toEqual([
      'Data e hora já passaram: a importação só traz consultas futuras.',
    ]);
  });

  it('refuses the later of two lines of the same file that overlap', () => {
    const result = parse([
      '07/12/2026;09:30;Bia;(00) 90000-0002;;Consulta',
      '07/12/2026;09:00;Ana;(00) 90000-0001;;Consulta',
      '07/12/2026;09:50;Caio;(00) 90000-0003;;Consulta',
    ]);
    expect(result.rows.map((r) => r.line)).toEqual([3, 4]);
    expect(result.errors).toEqual([
      { line: 2, messages: ['Horário se sobrepõe ao da linha 3 do mesmo arquivo.'] },
    ]);
  });

  it('refuses files without the required columns, too big or with too many lines', () => {
    expect(
      parseImportCsv('data;hora\n07/12/2026;09:00', { demoMode: true, now, serviceTypes })
        .fileError,
    ).toMatch(/paciente, telefone, tipo/);
    expect(parseImportCsv('', { demoMode: true, now, serviceTypes }).fileError).toMatch(/vazio/);
    const many = Array.from(
      { length: 501 },
      () => '07/12/2026;09:00;Ana;(00) 90000-0001;;Consulta',
    );
    expect(parse(many).fileError).toMatch(/500/);
    expect(
      parseImportCsv('x'.repeat(300 * 1024), { demoMode: true, now, serviceTypes }).fileError,
    ).toMatch(/grande/);
  });
});
