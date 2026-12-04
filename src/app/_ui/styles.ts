/** Shared Tailwind classes (panel and public pages). Big touch targets: usable with one hand on a phone. */
export const ui = {
  input: 'w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base',
  label: 'flex flex-col gap-1',
  labelText: 'text-sm font-medium',
  hint: 'text-sm text-slate-600',
  primary:
    'rounded-lg bg-brand-600 px-4 py-3 text-center font-medium text-white hover:bg-brand-700 disabled:opacity-60',
  secondary:
    'rounded-lg border border-slate-300 bg-white px-4 py-3 text-center font-medium text-slate-900 hover:bg-slate-100 disabled:opacity-60',
  danger:
    'rounded-lg border border-red-300 bg-white px-4 py-3 text-center font-medium text-red-800 hover:bg-red-50 disabled:opacity-60',
  card: 'rounded-xl border border-slate-200 bg-white p-4',
  section: 'flex flex-col gap-3',
  h1: 'text-xl font-semibold',
  h2: 'text-lg font-semibold',
} as const;
