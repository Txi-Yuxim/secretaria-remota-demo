'use client';

import './globals.css';
import { ErrorNotice } from './_ui/error-notice';

/** When even the root layout fails: its own <html>, the same generic text. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="pt-BR">
      <body className="min-h-dvh">
        <ErrorNotice error={error} />
      </body>
    </html>
  );
}
