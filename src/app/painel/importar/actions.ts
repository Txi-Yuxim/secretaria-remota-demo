'use server';

import { requireUser } from '@/modules/auth/next';
import {
  commitImport,
  CSV_MAX_BYTES,
  previewImport,
  type ImportPreview,
  type ImportResult,
} from '@/modules/scheduling/csv-import';
import { appointmentContext, PANEL_ROLES } from '../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../_lib/rate-limit';

export interface ImportState {
  csv?: string;
  preview?: ImportPreview;
  result?: ImportResult;
  error?: string;
}

function csvFrom(formData: FormData): string | { error: string } {
  const value = formData.get('csv');
  if (typeof value !== 'string' || value.trim() === '') {
    return { error: 'Escolha o arquivo CSV ou cole o conteúdo.' };
  }
  if (value.length > CSV_MAX_BYTES) {
    return { error: `Arquivo grande demais (máximo ${CSV_MAX_BYTES / 1024} KB).` };
  }
  return value;
}

/** Step 1: checks every line and writes nothing (besides the audit entry). */
export async function previewImportAction(
  _prev: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const csv = csvFrom(formData);
  if (typeof csv !== 'string') return csv;
  return { csv, preview: await previewImport(csv, await appointmentContext(user)) };
}

/** Step 2: imports the lines that are still valid; everything is checked again. */
export async function commitImportAction(
  _prev: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const csv = csvFrom(formData);
  if (typeof csv !== 'string') return csv;
  return { result: await commitImport(csv, await appointmentContext(user)) };
}
