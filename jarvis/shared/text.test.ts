import { describe, expect, it } from 'vitest';
import { detectLang } from './lang.js';
import { cosine, mockEmbed } from './mock-embedder.js';
import { contentTerms, normalize, termOverlap } from './text.js';

describe('text', () => {
  it('normalizes accents and case', () => {
    expect(normalize('Ação ÉPICA')).toBe('acao epica');
  });

  it('removes stopwords and the owner name from content terms', () => {
    expect(contentTerms('Qual a experiência do Cruz com Kafka e Go?')).toEqual(['kafka', 'go']);
  });

  it('computes term overlap with prefix matching', () => {
    expect(termOverlap('api kafka', 'Built APIs on Kafka')).toBe(1);
    expect(termOverlap('salario', 'Built APIs')).toBe(0);
  });
});

describe('detectLang', () => {
  it.each([
    ['Qual a experiência dele com LLMs em produção?', 'pt'],
    ['Onde ele trabalha hoje?', 'pt'],
    ['What is his experience with LLMs in production?', 'en'],
    ['Does he work remotely?', 'en'],
  ] as const)('%s -> %s', (q, lang) => {
    expect(detectLang(q)).toBe(lang);
  });

  it('falls back when there is no signal', () => {
    expect(detectLang('Kafka?', 'en')).toBe('en');
  });
});

describe('mockEmbed', () => {
  it('is normalized, deterministic and lexically meaningful', () => {
    const a = mockEmbed('Go and Kafka in production');
    expect(a).toHaveLength(1024);
    expect(cosine(a, a)).toBeCloseTo(1, 6);
    expect(mockEmbed('Go and Kafka in production')).toEqual(a);
    expect(cosine(a, mockEmbed('Kafka production'))).toBeGreaterThan(cosine(a, mockEmbed('recipe for cake')));
  });
});
