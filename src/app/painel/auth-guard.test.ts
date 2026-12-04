import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isOwnerOnlyPath, OWNER_ONLY_SECTIONS } from './_lib/sections';

/**
 * Next.js can render a page (and put it in the RSC payload) without re-running its layout,
 * so the layout's session check does not protect the pages under it. Every panel page and
 * route handler must call requireUser itself, and so must every server action, since an
 * action is reachable by a direct POST (CLAUDE.md, section 12).
 *
 * Which roles a file must require depends only on OWNER_ONLY_SECTIONS (`_lib/sections.ts`):
 * OWNER_ROLES inside those sections, PANEL_ROLES everywhere else. So a new doctor-only area
 * cannot pass this test until it is listed there, and the menu then hides it from the secretary.
 */
const PANEL_DIR = join(process.cwd(), 'src', 'app', 'painel');

function filesUnder(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, pattern);
    return pattern.test(entry.name) ? [path] : [];
  });
}

/** The roles a panel file must require, from its section (first folder under the panel). */
function expectedRoles(absolutePath: string): 'OWNER_ROLES' | 'PANEL_ROLES' {
  const section = relative(PANEL_DIR, absolutePath).split(sep)[0] ?? '';
  return (OWNER_ONLY_SECTIONS as readonly string[]).includes(section)
    ? 'OWNER_ROLES'
    : 'PANEL_ROLES';
}

/**
 * The statements a page or action must start with: requireUser with its section's roles, then
 * the request limit, before reading or changing anything.
 */
function requiredStart(roles: string, limiter: 'panelPageLimited' | 'panelActionLimited') {
  const user = limiter === 'panelPageLimited' ? '(const user = )?' : 'const user = ';
  return new RegExp(
    String.raw`^${user}await requireUser\(${roles}\);\s+if \(await ${limiter}\(\)\) return `,
  );
}

/** The body of a function, from the first brace that ends a line (types may contain braces). */
function bodyStart(source: string): string {
  return source.slice(source.search(/\{\r?\n/) + 1).trim();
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
    exportedActions(readFileSync(file, 'utf8')).map((action) => ({ ...action, path: file })),
  );

  it('finds the panel pages and actions', () => {
    expect(pages.length).toBeGreaterThanOrEqual(8);
    expect(actions.length).toBeGreaterThanOrEqual(15);
  });

  it.each(pages.map((file) => relative(process.cwd(), file)))('%s calls requireUser', (file) => {
    expect(readFileSync(file, 'utf8')).toMatch(/\bawait requireUser\(/);
  });

  it.each(
    pages
      .filter((file) => /page\.tsx$/.test(file))
      .map((file) => [relative(PANEL_DIR, file), file]),
  )(
    '%s calls requireUser with its section roles, then the page-view limit, before anything else',
    (_label, file) => {
      const source = readFileSync(file, 'utf8');
      const start = source.search(/export default async function \w+/);
      expect(start, 'the page is an async default export').toBeGreaterThanOrEqual(0);
      expect(bodyStart(source.slice(start))).toMatch(
        requiredStart(expectedRoles(file), 'panelPageLimited'),
      );
    },
  );

  it.each(
    actions
      .filter((a) => !PUBLIC_ACTIONS.has(a.name))
      .map((a) => [`${relative(PANEL_DIR, a.path)} ${a.name}`, a]),
  )(
    '%s calls requireUser with its section roles, then the shared rate limit, before anything else',
    (_label, action) => {
      expect(bodyStart(action.body)).toMatch(
        requiredStart(expectedRoles(action.path), 'panelActionLimited'),
      );
    },
  );

  it.each(OWNER_ONLY_SECTIONS)('%s exists and everything in it is for the doctor only', (dir) => {
    expect(existsSync(join(PANEL_DIR, dir))).toBe(true);
    const files = filesUnder(join(PANEL_DIR, dir), /\.tsx?$/).filter((file) =>
      /requireUser\(/.test(readFileSync(file, 'utf8')),
    );
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, relative(process.cwd(), file)).not.toMatch(/requireUser\((?!OWNER_ROLES\))/);
    }
  });

  it('the menu hides exactly the doctor-only sections', () => {
    for (const section of OWNER_ONLY_SECTIONS) {
      expect(isOwnerOnlyPath(`/painel/${section}`)).toBe(true);
      expect(isOwnerOnlyPath(`/painel/${section}/sub`)).toBe(true);
    }
    for (const path of ['/painel', '/painel/agenda', '/painel/pacientes/novo']) {
      expect(isOwnerOnlyPath(path)).toBe(false);
    }
  });

  it('does not export anything from action files but async functions and types', () => {
    for (const file of actionFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/^export (const|let|var|function|class) /m);
    }
  });
});
