'use client';

import { useState } from 'react';
import { postPublic } from '../../_ui/public-post';
import { ui } from '../../_ui/styles';

/** Accept or decline a time offered from the waiting list. */
export function OfferButtons({ token }: { token: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function answer(value: 'accept' | 'decline') {
    setPending(true);
    setError(null);
    const result = await postPublic('/api/public/waitlist-offers', { token, answer: value });
    if (result.ok) {
      window.location.assign(result.url);
      return;
    }
    setPending(false);
    setError(result.message);
  }
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={ui.primary}
        disabled={pending}
        onClick={() => answer('accept')}
      >
        {pending ? 'Enviando…' : 'Quero este horário'}
      </button>
      <button
        type="button"
        className={ui.secondary}
        disabled={pending}
        onClick={() => answer('decline')}
      >
        Não posso neste horário
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
