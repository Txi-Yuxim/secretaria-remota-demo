'use client';

import { useState } from 'react';
import { ui } from './styles';

/** The full link as text, ready to copy. */
export function CopyLink({ url, label = 'Link desta consulta' }: { url: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <input
        readOnly
        value={url}
        aria-label={label}
        className={`${ui.input} font-mono text-sm`}
        onFocus={(event) => event.currentTarget.select()}
      />
      <button
        type="button"
        className={ui.secondary}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? 'Link copiado' : 'Copiar link'}
      </button>
    </div>
  );
}
