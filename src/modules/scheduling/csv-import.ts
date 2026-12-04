import { recordAudit } from '@/modules/audit/audit';
import { findPatientByPhoneAndName } from '@/modules/patients/service';
import { validatePatientInput, type PatientInput } from '@/modules/patients/validation';
import { parseCsv } from '@/shared/csv';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import {
  formatDateTime,
  isLocalDate,
  localToInstant,
  parseLocalTime,
  type LocalDate,
} from '@/shared/time/zoned';
import {
  AppointmentError,
  APPOINTMENT_ERROR_MESSAGES,
  createAppointment,
  type AppointmentContext,
} from './appointments';
import { activeAppointmentIntervals, getProfessionalId, listServiceTypes } from './availability';
import type { Modality, ServiceType } from './schema';

/**
 * Import of the current agenda from a spreadsheet (format: docs/csv-import.md).
 * Two steps: preview (nothing is written) and import (only the lines still valid).
 */

export const CSV_MAX_BYTES = 256 * 1024;
export const CSV_MAX_ROWS = 500;
const FIELD_MAX = 200;

const COLUMN_ALIASES: Record<string, ImportColumn> = {
  data: 'data',
  hora: 'hora',
  horario: 'hora',
  paciente: 'paciente',
  nome: 'paciente',
  telefone: 'telefone',
  celular: 'telefone',
  email: 'email',
  'e-mail': 'email',
  tipo: 'tipo',
  duracao: 'duracao',
  modalidade: 'modalidade',
  cpf: 'cpf',
};
type ImportColumn =
  'data' | 'hora' | 'paciente' | 'telefone' | 'email' | 'tipo' | 'duracao' | 'modalidade' | 'cpf';
const REQUIRED: readonly ImportColumn[] = ['data', 'hora', 'paciente', 'telefone', 'tipo'];

/** Lowercase, no accents, trimmed: "Duração " → "duracao". */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
}

export interface ImportRow {
  line: number;
  startsAt: Date;
  durationMinutes: number;
  modality: Modality;
  serviceTypeId: string;
  serviceTypeName: string;
  patient: PatientInput;
}

export interface ImportLineError {
  line: number;
  messages: string[];
}

export interface ParsedImport {
  /** A problem with the whole file (size, header). When set, there are no rows. */
  fileError: string | null;
  /** Columns that were not recognized and were ignored. */
  ignoredColumns: string[];
  rows: ImportRow[];
  errors: ImportLineError[];
}

/** `07/12/2026`, `7/12/2026` or `2026-12-07`. */
function parseDate(value: string): LocalDate | null {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = br ? `${br[3]}-${br[2]!.padStart(2, '0')}-${br[1]!.padStart(2, '0')}` : value;
  return isLocalDate(iso) ? iso : null;
}

/** `9:00`, `09:00`, `09h00`. */
function parseTime(value: string): number | null {
  const normalized = value.toLowerCase().replace('h', ':');
  const match = /^(\d{1,2}):(\d{2})$/.exec(normalized);
  return match ? parseLocalTime(`${match[1]!.padStart(2, '0')}:${match[2]}`) : null;
}

function parseModality(value: string): Modality | null | 'invalid' {
  const folded = fold(value);
  if (folded === '') return null;
  if (folded === 'presencial') return 'in_person';
  if (folded === 'online' || folded === 'on-line' || folded === 'teleconsulta') return 'online';
  return 'invalid';
}

/** Pure: reads and checks the file, including overlaps between its own lines. */
export function parseImportCsv(
  text: string,
  ctx: { demoMode: boolean; now: Date; serviceTypes: readonly ServiceType[] },
): ParsedImport {
  const empty = (fileError: string): ParsedImport => ({
    fileError,
    ignoredColumns: [],
    rows: [],
    errors: [],
  });
  if (new TextEncoder().encode(text).length > CSV_MAX_BYTES) {
    return empty(`Arquivo grande demais (máximo ${CSV_MAX_BYTES / 1024} KB).`);
  }
  const records = parseCsv(text);
  const [header, ...data] = records;
  if (!header) return empty('O arquivo está vazio.');
  if (data.length === 0) return empty('O arquivo só tem o cabeçalho, sem nenhuma consulta.');
  if (data.length > CSV_MAX_ROWS) {
    return empty(`No máximo ${CSV_MAX_ROWS} consultas por arquivo. Divida em partes.`);
  }

  const columns = new Map<ImportColumn, number>();
  const ignoredColumns: string[] = [];
  header.fields.forEach((name, index) => {
    const column = COLUMN_ALIASES[fold(name)];
    if (column && !columns.has(column)) columns.set(column, index);
    else if (name.trim()) ignoredColumns.push(name.trim());
  });
  const missing = REQUIRED.filter((c) => !columns.has(c));
  if (missing.length > 0) {
    return empty(
      `Faltam colunas obrigatórias no cabeçalho: ${missing.join(', ')}. Veja o modelo em docs/csv-import.md.`,
    );
  }

  const typesByName = new Map(
    ctx.serviceTypes.filter((t) => t.active).map((t) => [fold(t.name), t]),
  );
  const typeNames = [...ctx.serviceTypes.filter((t) => t.active).map((t) => t.name)].join(', ');

  const rows: ImportRow[] = [];
  const errors: ImportLineError[] = [];

  for (const record of data) {
    const get = (column: ImportColumn) => {
      const index = columns.get(column);
      return index === undefined ? '' : (record.fields[index] ?? '').trim();
    };
    const messages: string[] = [];
    if (record.fields.some((f) => f.length > FIELD_MAX)) {
      errors.push({ line: record.line, messages: [`Campo com mais de ${FIELD_MAX} caracteres.`] });
      continue;
    }

    const date = parseDate(get('data'));
    if (!date) messages.push('Data inválida. Use DD/MM/AAAA, por exemplo 07/12/2026.');
    const minute = parseTime(get('hora'));
    if (minute === null) messages.push('Hora inválida. Use HH:MM, por exemplo 09:00.');

    const type = typesByName.get(fold(get('tipo')));
    if (!type) {
      messages.push(
        get('tipo')
          ? `Tipo de consulta "${get('tipo')}" não existe ou está desativado. Tipos ativos: ${typeNames || 'nenhum'}.`
          : 'Informe o tipo de consulta.',
      );
    }

    let duration = type?.durationMinutes ?? 0;
    if (get('duracao')) {
      const value = Number(get('duracao'));
      if (Number.isInteger(value) && value >= 5 && value <= 480) duration = value;
      else messages.push('Duração inválida: use minutos, entre 5 e 480.');
    }

    const modality = parseModality(get('modalidade'));
    if (modality === 'invalid') messages.push('Modalidade inválida: use presencial ou online.');

    const patient = validatePatientInput(
      {
        name: get('paciente'),
        phone: get('telefone'),
        email: get('email'),
        cpf: get('cpf'),
      },
      { demoMode: ctx.demoMode },
    );
    if (!patient.ok) {
      const { name, phone, email, cpf } = patient.errors;
      for (const message of [name, phone, email, cpf]) if (message) messages.push(message);
    }

    let startsAt: Date | null = null;
    if (date && minute !== null) {
      startsAt = localToInstant(date, minute);
      if (startsAt <= ctx.now) {
        messages.push('Data e hora já passaram: a importação só traz consultas futuras.');
      }
    }

    if (messages.length > 0 || !patient.ok || !type || !startsAt || modality === 'invalid') {
      errors.push({ line: record.line, messages });
      continue;
    }
    rows.push({
      line: record.line,
      startsAt,
      durationMinutes: duration,
      modality: modality ?? type.modality,
      serviceTypeId: type.id,
      serviceTypeName: type.name,
      patient: patient.value,
    });
  }

  // Lines of the same file that overlap each other: the later line is refused.
  const accepted: ImportRow[] = [];
  for (const row of [...rows].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const end = row.startsAt.getTime() + row.durationMinutes * 60_000;
    const clash = accepted.find(
      (other) =>
        row.startsAt.getTime() < other.startsAt.getTime() + other.durationMinutes * 60_000 &&
        end > other.startsAt.getTime(),
    );
    if (clash) {
      errors.push({
        line: row.line,
        messages: [`Horário se sobrepõe ao da linha ${clash.line} do mesmo arquivo.`],
      });
    } else accepted.push(row);
  }

  return {
    fileError: null,
    ignoredColumns,
    rows: accepted.sort((a, b) => a.line - b.line),
    errors: errors.sort((a, b) => a.line - b.line),
  };
}

export interface PreviewRow {
  line: number;
  when: string;
  patientName: string;
  serviceTypeName: string;
  modality: Modality;
  newPatient: boolean;
}

export interface ImportPreview {
  fileError: string | null;
  ignoredColumns: string[];
  valid: PreviewRow[];
  errors: ImportLineError[];
}

/** Parses, then checks against what is already in the agenda. Writes nothing but the audit. */
async function checkAgainstDatabase(
  parsed: ParsedImport,
  db: DbOrTx,
): Promise<{ rows: (ImportRow & { patientId: string | null })[]; errors: ImportLineError[] }> {
  if (parsed.rows.length === 0) return { rows: [], errors: parsed.errors };
  const professionalId = await getProfessionalId(db);
  const start = new Date(Math.min(...parsed.rows.map((r) => r.startsAt.getTime())));
  const end = new Date(
    Math.max(...parsed.rows.map((r) => r.startsAt.getTime() + r.durationMinutes * 60_000)),
  );
  const busy = await activeAppointmentIntervals(professionalId, { start, end }, {}, db);

  const rows: (ImportRow & { patientId: string | null })[] = [];
  const errors = [...parsed.errors];
  for (const row of parsed.rows) {
    const rowEnd = row.startsAt.getTime() + row.durationMinutes * 60_000;
    const clash = busy.find(
      (b) => row.startsAt.getTime() < b.end.getTime() && rowEnd > b.start.getTime(),
    );
    if (clash) {
      errors.push({
        line: row.line,
        messages: [`Horário ocupado por uma consulta já marcada (${formatDateTime(clash.start)}).`],
      });
      continue;
    }
    const existing = await findPatientByPhoneAndName(row.patient.phone, row.patient.name, db);
    rows.push({ ...row, patientId: existing?.id ?? null });
  }
  return { rows, errors: errors.sort((a, b) => a.line - b.line) };
}

export async function previewImport(
  text: string,
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
): Promise<ImportPreview> {
  const parsed = parseImportCsv(text, {
    demoMode: ctx.config.demoMode,
    now: ctx.now,
    serviceTypes: await listServiceTypes({}, db),
  });
  const checked = await checkAgainstDatabase(parsed, db);
  await recordAudit(
    {
      actor: ctx.actor,
      action: 'appointment.import.previewed',
      metadata: { valid: checked.rows.length, invalid: checked.errors.length },
    },
    db,
  );
  return {
    fileError: parsed.fileError,
    ignoredColumns: parsed.ignoredColumns,
    valid: checked.rows.map((row) => ({
      line: row.line,
      when: formatDateTime(row.startsAt),
      patientName: row.patient.name,
      serviceTypeName: row.serviceTypeName,
      modality: row.modality,
      newPatient: row.patientId === null,
    })),
    errors: checked.errors,
  };
}

export interface ImportResult {
  fileError: string | null;
  imported: number;
  createdPatients: number;
  errors: ImportLineError[];
}

/**
 * Checks everything again (the file comes back from the browser and the agenda may have
 * changed), then books each valid line in its own transaction: patient and appointment
 * together, so a refused line leaves nothing behind.
 */
export async function commitImport(
  text: string,
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
): Promise<ImportResult> {
  const parsed = parseImportCsv(text, {
    demoMode: ctx.config.demoMode,
    now: ctx.now,
    serviceTypes: await listServiceTypes({}, db),
  });
  if (parsed.fileError) {
    return { fileError: parsed.fileError, imported: 0, createdPatients: 0, errors: [] };
  }
  const checked = await checkAgainstDatabase(parsed, db);
  const errors = [...checked.errors];
  let imported = 0;
  let createdPatients = 0;

  for (const row of checked.rows) {
    // A patient created by an earlier line of this file is found again here.
    const existing =
      row.patientId ??
      (await findPatientByPhoneAndName(row.patient.phone, row.patient.name, db))?.id;
    try {
      await createAppointment(
        {
          patient: existing ? { id: existing } : { create: row.patient },
          serviceTypeId: row.serviceTypeId,
          startsAt: row.startsAt,
          durationMinutes: row.durationMinutes,
          modality: row.modality,
          source: 'import',
        },
        ctx,
        db,
      );
      imported++;
      if (!existing) createdPatients++;
    } catch (error) {
      if (!(error instanceof AppointmentError)) throw error;
      errors.push({ line: row.line, messages: [APPOINTMENT_ERROR_MESSAGES[error.code]] });
    }
  }

  await recordAudit(
    {
      actor: ctx.actor,
      action: 'appointment.import.committed',
      metadata: { imported, createdPatients, invalid: errors.length },
    },
    db,
  );
  return {
    fileError: null,
    imported,
    createdPatients,
    errors: errors.sort((a, b) => a.line - b.line),
  };
}
