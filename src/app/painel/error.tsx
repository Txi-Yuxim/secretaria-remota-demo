'use client';

export default function PanelError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-4 px-4 py-10 text-center">
      <p className="text-slate-800">Algo deu errado ao carregar esta tela.</p>
      <button
        onClick={reset}
        className="mx-auto rounded-lg border border-slate-300 bg-white px-4 py-3 font-medium"
      >
        Tentar de novo
      </button>
    </div>
  );
}
