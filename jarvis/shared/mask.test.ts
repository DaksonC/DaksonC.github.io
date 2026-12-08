import { describe, expect, it } from 'vitest';
import { maskPii } from './mask.js';

describe('maskPii', () => {
  it('masks e-mails, CPFs and phones', () => {
    expect(maskPii('me escreve em fulana.tal+vagas@empresa.com.br')).toBe('me escreve em [email]');
    expect(maskPii('meu CPF é 123.456.789-09')).toBe('meu CPF é [cpf]');
    expect(maskPii('cpf 12345678909 ok')).toBe('cpf [cpf] ok');
    expect(maskPii('liga (48) 99999-1234')).toBe('liga [phone]');
    expect(maskPii('call +55 48 99999 1234')).toBe('call [phone]');
    expect(maskPii('call +1 (415) 555-0100')).toBe('call [phone]');
    expect(maskPii('48 3222-1111 é o fixo')).toBe('[phone] é o fixo');
  });

  it('keeps career text intact: dates, years, metrics, versions', () => {
    const text = 'De Jul 2024 a 2026-01-15, 30M+ pedidos, 10,000+ lojas, Node 20.11, 222 horas, ADR-001 §3.6';
    expect(maskPii(text)).toBe(text);
  });
});
