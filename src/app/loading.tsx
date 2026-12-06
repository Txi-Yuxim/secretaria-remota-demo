/** Shown while a page loads. The free demo database "sleeps": the first answer can take a while. */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="px-4 py-10 text-center text-slate-600">
      Carregando… na demonstração o servidor pode levar alguns segundos para acordar.
    </div>
  );
}
