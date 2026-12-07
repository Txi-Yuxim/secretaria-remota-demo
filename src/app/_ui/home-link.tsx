import Link from 'next/link';

/** Small text link at the top of a page: underlined, with a visible keyboard focus ring. */
export const backLinkClass =
  'self-start rounded-sm text-sm text-brand-700 underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

/**
 * "← Voltar ao início": a plain link to `/`, never history.back(), because a visitor may arrive
 * straight from an address (a reminder's link, a bookmark) with nothing to go back to. The
 * arrow is decorative, so the accessible name is just "Voltar ao início".
 */
export function HomeLink() {
  return (
    <Link href="/" className={backLinkClass}>
      <span aria-hidden="true">← </span>Voltar ao início
    </Link>
  );
}
