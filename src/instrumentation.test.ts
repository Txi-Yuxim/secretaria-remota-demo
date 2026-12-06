import { afterEach, describe, expect, it, vi } from 'vitest';

describe('onRequestError', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs one safe line: class, code, digest and the route file, never the path or the message', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    const printed: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
    const { onRequestError } = await import('./instrumentation');
    const error = Object.assign(
      new Error('Failed query: params: token-falso-123, Paciente Teste'),
      {
        digest: '987654321',
        cause: { code: '23505' },
      },
    );
    await onRequestError(
      error,
      {
        path: '/consulta/token-falso-123?x=1',
        method: 'POST',
        headers: { cookie: 'sessao=token-falso-123' },
      },
      {
        routerKind: 'App Router',
        routePath: '/consulta/[token]',
        routeType: 'action',
        renderSource: 'react-server-components',
        revalidateReason: undefined,
      },
    );
    expect(printed).toHaveLength(1);
    const line = JSON.parse(printed[0]!) as Record<string, unknown>;
    expect(line).toMatchObject({
      level: 'error',
      message: 'request failed',
      error: { name: 'Error', code: '23505' },
      digest: (987654321).toString(36), // the code the error page shows
      method: 'POST',
      route: '/consulta/[token]',
      routeType: 'action',
    });
    expect(printed[0]).not.toContain('token-falso-123');
    expect(printed[0]).not.toContain('Paciente Teste');
    vi.unstubAllEnvs();
  });
});
