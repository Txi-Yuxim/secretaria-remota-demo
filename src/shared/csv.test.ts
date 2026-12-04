import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseCsv } from './csv';

describe('parseCsv', () => {
  it('reads semicolon files saved by Excel in Portuguese, with BOM and CRLF', () => {
    const text = '﻿data;hora\r\n07/12/2026;09:00\r\n';
    expect(parseCsv(text)).toEqual([
      { line: 1, fields: ['data', 'hora'] },
      { line: 2, fields: ['07/12/2026', '09:00'] },
    ]);
  });

  it('reads comma files and quoted fields with delimiters, quotes and line breaks', () => {
    const text = 'nome,obs\n"Silva, Ana","diz ""oi""\nem duas linhas"\nBia,x';
    expect(parseCsv(text)).toEqual([
      { line: 1, fields: ['nome', 'obs'] },
      { line: 2, fields: ['Silva, Ana', 'diz "oi"\nem duas linhas'] },
      { line: 4, fields: ['Bia', 'x'] },
    ]);
  });

  it('skips blank lines but keeps the real line numbers', () => {
    expect(parseCsv('a;b\n\n1;2\n').map((r) => r.line)).toEqual([1, 3]);
  });

  it('detects the delimiter from the header', () => {
    expect(detectDelimiter('a;b;c\n1,5;2;3')).toBe(';');
    expect(detectDelimiter('a,b,c')).toBe(',');
  });
});
