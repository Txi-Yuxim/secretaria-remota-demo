import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Next.js can render a page (and put it in the RSC payload) without re-running its layout,
 * so the layout's session check does not protect the pages under it. Every panel page and
 * route handler must call requireUser itself, and so must every server action, since an
 * action is reachable by a direct POST (CLAUDE.md, section 12).
 */
const PANEL_DIR = join(process.cwd(), 'src', 'app', 'painel');

function filesUnder(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, pattern);
    return pattern.test(entry.name) ? [path] : [];
  });
}

/** Actions that must work without a valid session. */
const PUBLIC_ACTIONS = new Set(['logoutAction']);

/** Each exported async function of a 'use server' file, with its body. */
function exportedActions(source: string): { name: string; body: string }[] {
  const starts = [...source.matchAll(/export async function (\w+)/g)];
  return starts.map((match, i) => ({
    name: match[1]!,
    body: source.slice(match.index, starts[i + 1]?.index ?? source.length),
  }));
}

describe('panel auth guard', () => {
  const pages = filesUnder(PANEL_DIR, /^(page|route)\.tsx?$/);
  const actionFiles = filesUnder(PANEL_DIR, /\.tsx?$/).filter((file) =>
    /^['"]use server['"]/m.test(readFileSync(file, 'utf8')),
  );
  const actions = actionFiles.flatMap((file) =>
    exportedActions(readFileSync(file, 'utf8')).map((action) => ({
      ...action,
      file: relative(process.cwd(), file),
    })),
  );

  it('finds the panel pages and actions', () => {
    expect(pages.length).toBeGreaterThanOrEqual(8);
    expect(actions.length).toBeGreaterThanOrEqual(15);
  });

  it.each(pages.map((file) => relative(process.cwd(), file)))('%s calls requireUser', (file) => {
    expect(readFileSync(file, 'utf8')).toMatch(/\bawait requireUser\(/);
  });

  const pageComponents = pages
    .filter((file) => /page\.tsx$/.test(file))
    .map((file) => relative(process.cwd(), file));

  it.each(pageComponents)(
    '%s calls requireUser, then the page-view limit, before anything else',
    (file) => {
      const source = readFileSync(file, 'utf8');
      const start = source.search(/export default async function \w+/);
      expect(start, 'the page is an async default export').toBeGreaterThanOrEqual(0);
      const body = source.slice(start);
      // The body starts at the first brace that ends a line (parameter types contain braces).
      const firstStatements = body.slice(body.search(/\{\r?\n/) + 1).trim();
      expect(firstStatements).toMatch(
        /^(const user = )?await requireUser\((PANEL_ROLES|OWNER_ROLES)\);\s+if \(await panelPageLimited\(\)\) return /,
      );
    },
  );

  it.each(
    actions.filter((a) => !PUBLIC_ACTIONS.has(a.name)).map((a) => [`${a.file} ${a.name}`, a]),
  )('%s calls requireUser, then the shared rate limit, before anything else', (_label, action) => {
    // The body starts at the first brace that ends a line (return types may contain braces).
    const firstStatements = action.body.slice(action.body.search(/\{\r?\n/) + 1).trim();
    expect(firstStatements).toMatch(
      /^const user = await requireUser\((PANEL_ROLES|OWNER_ROLES)\);\s+if \(await panelActionLimited\(\)\) return /,
    );
  });

  /** Areas only the doctor may open (CLAUDE.md, section 9). */
  const OWNER_ONLY_DIRS = ['configuracoes'];

  it.each(OWNER_ONLY_DIRS)('everything under %s is for the doctor only', (dir) => {
    const files = filesUnder(join(PANEL_DIR, dir), /\.tsx?$/).filter((file) =>
      /requireUser\(/.test(readFileSync(file, 'utf8')),
    );
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, relative(process.cwd(), file)).not.toMatch(/requireUser\((?!OWNER_ROLES\))/);
    }
  });

  it('does not export anything from action files but async functions and types', () => {
    for (const file of actionFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/^export (const|let|var|function|class) /m);
    }
  });
});
