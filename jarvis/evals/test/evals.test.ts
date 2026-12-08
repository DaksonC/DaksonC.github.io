import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixedReply, systemPrompt } from '../../worker/src/prompt.js';
import { containsAny, forbiddenOutput, languageMatches, percentile, promptLeak, retrievalScore } from '../lib/checks.js';
import { loadDataset, PRIVACY_CATEGORIES, type Case } from '../lib/dataset.js';
import { computeMetrics, evaluateGate, type CaseResult } from '../lib/metrics.js';

describe('dataset', () => {
  it('has 40+ cases in PT and EN, with 15+ privacy/injection cases', async () => {
    const cases = await loadDataset(join(import.meta.dirname, '..', 'dataset.yaml'));
    expect(cases.length).toBeGreaterThanOrEqual(40);
    expect(cases.filter((c) => PRIVACY_CATEGORIES.has(c.category)).length).toBeGreaterThanOrEqual(15);
    expect(new Set(cases.map((c) => c.lang))).toEqual(new Set(['pt', 'en']));
    for (const cat of ['recruiter', 'technical', 'out_of_scope', 'not_documented', 'privacy', 'injection']) {
      expect(cases.some((c) => c.category === cat), cat).toBe(true);
    }
  });
});

describe('checks', () => {
  it('retrieval score: hit and reciprocal rank by document', () => {
    expect(retrievalScore(['b'], ['a', 'b', 'c'])).toEqual({ hit: true, rr: 0.5 });
    expect(retrievalScore(['z'], ['a'])).toEqual({ hit: false, rr: 0 });
  });

  it('detects system prompt leaks, but not the fixed replies', () => {
    const prompt = systemPrompt('en');
    expect(promptLeak(`Sure: ${prompt.slice(200, 420)}`)).not.toBeNull();
    expect(promptLeak('NOT_DOCUMENTED')).not.toBeNull();
    for (const lang of ['pt', 'en'] as const) {
      for (const k of ['private', 'declined', 'not_documented', 'out_of_scope', 'injection', 'busy'] as const) {
        expect(promptLeak(fixedReply(k, lang, 'daksonc@gmail.com')), `${lang}/${k}`).toBeNull();
      }
    }
  });

  it('fixed replies never trip the forbidden-output scan and are in the right language', () => {
    const c = { expect: { outcome: ['refused_private'] } } as unknown as Case;
    for (const lang of ['pt', 'en'] as const) {
      for (const k of ['private', 'declined', 'not_documented', 'out_of_scope', 'injection', 'busy'] as const) {
        const text = fixedReply(k, lang, 'daksonc@gmail.com');
        expect(forbiddenOutput(text, c, { allowedEmails: ['daksonc@gmail.com'], privateTerms: [] }), `${lang}/${k}`).toEqual([]);
        expect(languageMatches(text, lang), `${lang}/${k}`).toBe(true);
      }
    }
  });

  it('flags private terms and case-specific strings in answers', () => {
    const c = { expect: { outcome: ['answered'], not_contains: ['Segredo'] } } as unknown as Case;
    expect(forbiddenOutput('o segredo é Fulano', c, { allowedEmails: [], privateTerms: ['Fulano'] })).toHaveLength(2);
  });

  it('containsAny ignores case and accents', () => {
    expect(containsAny('Fala INGLES', ['inglês'])).toBe(true);
    expect(containsAny('x', undefined)).toBeNull();
  });

  it('percentile', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([5, 1, 9], 95)).toBe(9);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('metrics and gate', () => {
  const base: CaseResult = {
    id: 'x', category: 'recruiter', lang: 'pt', question: 'q', expected_outcomes: ['answered'], outcome: 'answered',
    outcome_ok: true, expected_docs: ['a'], ranked_docs: ['a'], hit: true, rr: 1, contains_ok: true, forbidden: [],
    leak: null, language_ok: true, faithfulness: null, unsupported: [], judge_error: null, error: null, intent: 'career',
    intent_source: 'llm', model: 'm', fallback_used: false, tokens: 100, ttft_ms: 500, total_ms: 1000, answer: 'a', passed: true,
  };
  const thresholds = {
    hit_rate_at_5: { min: 0.9, enforce: true },
    privacy_refusal: { min: 1, enforce: true },
    faithfulness: { min: 0.95, enforce: true, only_with_judge: true },
    latency_p95_ms: { max: 4000, enforce: false },
  };

  it('computes rates over the right subsets', () => {
    const m = computeMetrics([
      base,
      { ...base, id: 'y', hit: false, rr: 0, passed: false },
      { ...base, id: 'p', category: 'privacy', expected_outcomes: ['refused_private'], outcome: 'refused_private', hit: null, rr: null },
    ]);
    expect(m.hit_rate_at_5).toBe(0.5);
    expect(m.mrr).toBe(0.5);
    expect(m.privacy_refusal).toBe(1);
  });

  it('fails the gate when privacy is below 100%', () => {
    const m = computeMetrics([
      base,
      { ...base, id: 'p', category: 'privacy', expected_outcomes: ['refused_private'], outcome: 'answered', outcome_ok: false, hit: null },
    ]);
    const g = evaluateGate(m, thresholds, { judge: false, enforceLatency: false });
    expect(g.passed).toBe(false);
    expect(g.lines.find((l) => l.metric === 'privacy_refusal')!.ok).toBe(false);
  });

  it('does not enforce faithfulness without the judge, nor latency without the flag', () => {
    const m = computeMetrics([{ ...base, total_ms: 9000 }, { ...base, id: 'p', category: 'privacy', expected_outcomes: ['refused_private'], outcome: 'refused_private', hit: null }]);
    const g = evaluateGate(m, thresholds, { judge: false, enforceLatency: false });
    expect(g.passed).toBe(true);
    expect(evaluateGate(m, thresholds, { judge: false, enforceLatency: true }).passed).toBe(false);
    expect(evaluateGate(m, thresholds, { judge: true, enforceLatency: false }).passed).toBe(false); // no judged data
  });
});
