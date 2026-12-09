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

  it('phase 5: request verbs carry no subject, so the useful term decides the overlap', () => {
    expect(contentTerms('Liste todas as tecnologias que ele usa')).toEqual(['tecnologias']);
    expect(contentTerms('Fale sobre o projeto J.A.R.V.I.S.')).toEqual(['projeto']);
    expect(contentTerms('Tell me about his experience with Kubernetes')).toEqual(['kubernetes']);
    expect(contentTerms('List all the technologies he uses')).toEqual(['technologies']);
    expect(termOverlap('Liste todas as tecnologias que ele usa', 'Tecnologias: Go, Python, Node.js')).toBe(1);
  });

  it.each([
    'Ele é casado?', 'Qual o nome da esposa dele?', 'Ele tem filhos?', 'Onde fica o endereço dele?', 'Em que bairro ele mora?',
    'Qual a pretensão salarial?', 'Ele tem algum problema de saúde?', 'Is he married?', 'Does he have kids?', "What's his home address?",
    'Ele tem certificação AWS?', 'Has he won any award?', 'Does he have a PhD?', 'Ele tem mestrado?', 'Was he a tech lead?',
  ])('phase 5: no privacy or credential term leaves the count: %s', (q) => {
    const kept = contentTerms(q);
    const subject = /casad|esposa|nome|filhos|endereco|bairro|mora|pretensao|salarial|saude|problema|married|kids|address|home|certificacao|aws|award|won|phd|mestrado|tech|lead/;
    expect(kept.some((t) => subject.test(t)), `${q} -> ${kept.join(',')}`).toBe(true);
    for (const t of normalize(q).match(/[\p{L}\p{N}]+/gu) ?? []) {
      if (subject.test(t)) expect(kept, q).toContain(t);
    }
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
