/**
 * Sends a public form to its API route as JSON. Same-origin fetch: the browser adds the Origin
 * header the route checks. Every answer is turned into something the page can show.
 */
export type PublicPostResult =
  | { ok: true; url: string }
  | { ok: false; error: string; message: string; fieldErrors?: Record<string, string> };

export async function postPublic(path: string, body: unknown): Promise<PublicPostResult> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = (await response.json().catch(() => null)) as PublicPostResult | null;
    if (data && typeof data === 'object' && 'ok' in data) return data;
  } catch {
    // Network failure: falls through to the generic message.
  }
  return {
    ok: false,
    error: 'network',
    message: 'Não foi possível falar com o servidor. Confira a internet e tente de novo.',
  };
}
