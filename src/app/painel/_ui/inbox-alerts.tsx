'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

export interface Alerts {
  waiting: number;
  emergencies: number;
}

/** How often the panel asks for new alerts. */
const POLL_MS = 20_000;

/**
 * The banner on every panel page: an emergency in red, other conversations waiting for a person
 * in amber (CLAUDE.md, rules 4 and 5). It asks the server again every few seconds, so an
 * emergency shows up without reloading the page.
 */
export function InboxAlerts({ initial }: { initial: Alerts }) {
  const [alerts, setAlerts] = useState(initial);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const response = await fetch('/painel/alertas', { cache: 'no-store' });
        const type = response.headers.get('content-type') ?? '';
        if (!response.ok || !type.includes('application/json')) return;
        const data = (await response.json()) as Alerts;
        if (active && typeof data.waiting === 'number') setAlerts(data);
      } catch {
        // Offline for a moment: keep the last counts.
      }
    };
    const timer = setInterval(poll, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (alerts.emergencies > 0) {
    return (
      <div role="alert" className="flex flex-col gap-1 bg-red-700 px-4 py-3 text-white">
        <p className="font-semibold">
          Urgência no WhatsApp:{' '}
          {alerts.emergencies === 1
            ? '1 conversa com palavra de risco'
            : `${alerts.emergencies} conversas com palavra de risco`}
          .
        </p>
        <p className="text-sm">
          O texto de urgência já foi enviado ao paciente. Alguém da equipe precisa assumir agora.{' '}
          <Link href="/painel/conversas" className="font-semibold underline">
            Abrir conversas
          </Link>
        </p>
      </div>
    );
  }
  if (alerts.waiting > 0) {
    return (
      <div role="status" className="bg-amber-100 px-4 py-2 text-sm text-amber-950">
        {alerts.waiting === 1
          ? '1 conversa esperando uma pessoa.'
          : `${alerts.waiting} conversas esperando uma pessoa.`}{' '}
        <Link href="/painel/conversas" className="font-semibold underline">
          Abrir conversas
        </Link>
      </div>
    );
  }
  return null;
}
