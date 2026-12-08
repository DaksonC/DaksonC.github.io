import { describe, expect, it } from 'vitest';
import { classifyHeuristic } from '../worker/src/classifier.js';
import MAP from './followups.json' with { type: 'json' };
import { FOLLOWUP_CANDIDATES, followUps, sameQuestionKey } from './followups.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type LangMap = { by_doc: Record<string, string[]>; fallback: string[] };
const M = MAP as unknown as Record<'pt' | 'en', LangMap>;
const KNOWLEDGE = join(import.meta.dirname, '..', 'knowledge');
const docIds = (lang: 'pt' | 'en') =>
  readdirSync(join(KNOWLEDGE, lang)).map((f) => /^id:\s*(\S+)/m.exec(readFileSync(join(KNOWLEDGE, lang, f), 'utf8'))![1]!);

describe('follow-up suggestions (phase 5, no model)', () => {
  it('the map covers every document in both languages, with the same shape', () => {
    for (const lang of ['pt', 'en'] as const) {
      const m = M[lang];
      expect(Object.keys(m.by_doc).sort()).toEqual(docIds(lang).sort());
      expect(m.fallback.length).toBeGreaterThanOrEqual(2);
    }
    const { pt, en } = M;
    for (const d of Object.keys(pt!.by_doc)) expect(en!.by_doc[d]!.length, d).toBe(pt!.by_doc[d]!.length);
  });

  it('no suggestion is refused by the guardrails or looks like an injection', () => {
    for (const lang of ['pt', 'en'] as const) {
      const m = M[lang];
      for (const q of [...Object.values(m.by_doc).flat(), ...m.fallback]) expect(classifyHeuristic(q), q).toBeNull();
    }
  });

  it('answered: cited documents first (round robin), then retrieved, never a question already asked', () => {
    const out = followUps({
      lang: 'pt',
      outcome: 'answered',
      citedDocs: ['experiencia-saipos', 'skills'],
      retrievedDocs: ['perfil'],
      asked: ['Quais os principais resultados dele na Saipos?'],
    });
    expect(out).toEqual([
      'Como foi o caso de permissionamento e MFA no CRM da Saipos?',
      'Ele tem experiência com Kafka?',
      'O que ele busca na próxima vaga?',
      'E na Delivery Much, o que ele fez?',
      'Ele já usou Kubernetes?',
    ]);
    expect(out).toHaveLength(FOLLOWUP_CANDIDATES);
  });

  it('asked questions match without case, accents or punctuation', () => {
    const out = followUps({ lang: 'en', outcome: 'answered', citedDocs: ['formacao'], asked: ['does he speak english'] });
    expect(out[0]).toBe('Which courses has he taken?');
    expect(sameQuestionKey('Ele fala inglês?')).toBe(sameQuestionKey('ele fala ingles'));
  });

  it('after a refusal or "not documented": questions the base answers; nothing after a page change or an error', () => {
    for (const outcome of ['not_documented', 'refused_private', 'refused_out_of_scope', 'refused_injection', 'declined_topic']) {
      const out = followUps({ lang: 'pt', outcome, citedDocs: [], asked: ['Onde ele trabalha hoje e com qual stack?'] });
      expect(out[0], outcome).toBe('Qual a experiência dele com LLMs em produção?');
      expect(out.length, outcome).toBeGreaterThanOrEqual(2);
    }
    for (const outcome of ['view_applied', 'view_failed', 'error']) expect(followUps({ lang: 'en', outcome, citedDocs: ['perfil'], asked: [] })).toEqual([]);
  });

  it('an unknown document is ignored', () => {
    expect(followUps({ lang: 'en', outcome: 'answered', citedDocs: ['nope'], asked: [] })[0]).toBe('Where does he work now, and with what stack?');
  });
});
