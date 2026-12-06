import { describe, expect, it } from 'vitest';
import { parsePrivateTerms, redactPrivateTerms, scanText } from './privacy.js';

describe('scanText', () => {
  it('matches private terms ignoring case and accents, whole words only', () => {
    const f = scanText('Conheci a JOAO na escola', { privateTerms: ['João'] });
    expect(f).toHaveLength(1);
    expect(f[0]!.rule).toBe('private-term');
    expect(scanText('joaozinho', { privateTerms: ['João'] })).toEqual([]);
  });

  it('flags non-allowed emails only', () => {
    expect(scanText('mail daksonc@gmail.com', { allowedEmails: ['daksonc@gmail.com'] })).toEqual([]);
    expect(scanText('mail x@y.com', { allowedEmails: ['daksonc@gmail.com'] })[0]!.rule).toBe('email');
  });

  it('does not flag dates, metrics or package scopes', () => {
    const text = 'Jul 2024 to Jan 2026 · 30M+ orders · 10,000+ stores · @10565/quicknode-cli · 222 hours';
    expect(scanText(text)).toEqual([]);
  });

  it('flags phone numbers in common formats', () => {
    for (const p of ['(48) 99999-0000', '+55 48 999990000', '48 3333-4444', '+1 415 555 0100']) {
      expect(scanText(`tel ${p}`).some((f) => f.rule === 'phone'), p).toBe(true);
    }
  });

  it('reports line and column', () => {
    const [f] = scanText('ok\nCEP 88000-000');
    expect(f).toMatchObject({ line: 2 });
  });
});

describe('parsePrivateTerms', () => {
  it('splits on comma, semicolon and newline', () => {
    expect(parsePrivateTerms('A Name, B; C Street\nD')).toEqual(['A Name', 'C Street']);
    expect(parsePrivateTerms(undefined)).toEqual([]);
  });
});

describe('redactPrivateTerms', () => {
  it('masks private terms ignoring case and accents, whole words only', () => {
    expect(redactPrivateTerms('A JOÃO e o joao foram; joaozinho não', ['João'])).toBe('A J*** e o J*** foram; joaozinho não');
    expect(redactPrivateTerms('Rua das Flores, perto', ['rua das flores'])).toBe('r*************, perto');
    expect(redactPrivateTerms('nada aqui', [])).toBe('nada aqui');
  });
});
