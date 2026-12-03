import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Next.js can render a page (and put it in the RSC payload) without re-running its layout,
 * so the layout's session check does not protect the pages under it. Every panel page and
 * route handler must call requireUser itself.
 */
const PANEL_DIR = join(process.cwd(), 'src', 'app', 'painel');

function entryFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entryFiles(path);
    return /^(page|route)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('panel auth guard', () => {
  const files = entryFiles(PANEL_DIR);

  it('finds the panel pages', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files.map((file) => relative(process.cwd(), file)))('%s calls requireUser', (file) => {
    expect(readFileSync(file, 'utf8')).toMatch(/\bawait requireUser\(/);
  });
});
