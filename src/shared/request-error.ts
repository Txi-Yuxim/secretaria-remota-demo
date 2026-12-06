import { digestCode, errorSummary, logger } from './logger';

export interface RequestErrorInfo {
  method: string;
}

export interface RequestErrorContext {
  routePath: string;
  routeType: string;
}

/**
 * An error that escaped a page, route handler, server action or the proxy (Next.js
 * `onRequestError`): one log line with the error's class and code, its digest (the code the
 * error page shows) and the route *file* (`/consulta/[token]`). Never the request path, which
 * carries link tokens, nor headers or the error's message.
 */
export function reportRequestError(
  error: unknown,
  request: RequestErrorInfo,
  context: RequestErrorContext,
): void {
  logger.error('request failed', {
    error: errorSummary(error),
    digest: digestCode((error as { digest?: unknown } | null)?.digest),
    method: request.method,
    route: context.routePath,
    routeType: context.routeType,
  });
}
