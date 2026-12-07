import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AppError from './error';
import GlobalError from './global-error';
import NotFound from './not-found';
import PanelError from './painel/error';

const error = Object.assign(new Error('Failed query: params: token-falso-123, Paciente Teste'), {
  digest: '1234567890',
});

describe('error pages', () => {
  it.each([
    ['app', AppError],
    ['panel', PanelError],
    ['global', GlobalError],
  ] as const)('%s: a generic text and the short code, never the message', (_name, Page) => {
    const html = renderToStaticMarkup(createElement(Page, { error, reset: () => undefined }));
    expect(html).toContain('Algo deu errado');
    expect(html).toContain('Código do erro: kf12oi');
    expect(html).not.toContain('token-falso-123');
    expect(html).not.toContain('Paciente Teste');
    expect(html).not.toContain('Failed query');
  });

  it.each([
    ['app', AppError],
    ['panel', PanelError],
    ['global', GlobalError],
    ['not found', NotFound],
  ] as const)('%s: a link back to the start page', (_name, Page) => {
    const html = renderToStaticMarkup(createElement(Page, { error, reset: () => undefined }));
    expect(html).toMatch(/<a [^>]*href="\/"[^>]*>.*Voltar ao início<\/a>/);
  });
});
