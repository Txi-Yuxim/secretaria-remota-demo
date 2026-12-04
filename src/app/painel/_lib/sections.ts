/**
 * Panel sections only the doctor may open (CLAUDE.md, section 9): folder names under
 * `src/app/painel`. The one place that lists them: the menu hides them from the secretary, and
 * `auth-guard.test.ts` checks that every page and action inside them requires OWNER_ROLES and
 * that every one outside them requires PANEL_ROLES. A new doctor-only area goes here first.
 */
export const OWNER_ONLY_SECTIONS = ['configuracoes'] as const;

/** Whether a panel path (`/painel/...`) belongs to a doctor-only section. */
export function isOwnerOnlyPath(path: string): boolean {
  const section = path.split('/')[2] ?? '';
  return (OWNER_ONLY_SECTIONS as readonly string[]).includes(section);
}
