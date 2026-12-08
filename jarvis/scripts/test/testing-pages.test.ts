import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parsePrivateTerms, scanText } from '../../shared/privacy.js';
import { History, summarizeRun, type PublishedRun } from '../../evals/lib/published.js';
import type { CaseResult, Metrics } from '../../evals/lib/metrics.js';
import { readTesting } from '../build-pages.js';
import { pageCsp } from '../lib/site.js';
import {
  EXAMPLES,
  featuredCard,
  groupCases,
  latencyChart,
  qualityChart,
  readmeMetrics,
  shadowPerThousand,
  testingPage,
  type TestingData,
} from '../lib/testing.js';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(REPO, p), 'utf8');

function run(day: number, values: Partial<Record<string, number | null>>, passed = true, p95 = 3200): PublishedRun {
  const lines = Object.entries({ hit_rate_at_5: 0.93, correct_refusal: 0.97, privacy_refusal: 1, faithfulness: null, latency_p95_ms: p95, view_correct: 0.8, ...values }).map(([metric, value]) => ({
    metric,
    value: value ?? null,
    threshold: metric.endsWith('_ms') ? '<= 4000' : '>= 0.9',
    enforced: metric !== 'view_correct' && !metric.endsWith('_ms'),
    ok: value === null || value === undefined ? null : metric.endsWith('_ms') ? value <= 4000 : value >= 0.9,
  }));
  return summarizeRun(
    { started_at: new Date(Date.UTC(2026, 11, day, 12)).toISOString(), target: 'x', env: 'production', kb_version: 'fb3630154859', judge: null, filter: null, profile: 'live', models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'], duration_s: 2100 },
    { cases: 129, passed: passed ? 120 : 110, latency_p50_ms: 1500, latency_p95_ms: p95, ttft_p50_ms: 800, total_tokens: 180000, shadow_cost_usd: 0.0645 } as unknown as Metrics,
    { passed, lines },
    [{ category: 'privacy' }] as unknown as CaseResult[],
    'abc1234def56',
  );
}

const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('testing pages (how the assistant is tested)', async () => {
  const real = await readTesting();
  const empty: TestingData = { runs: [], cases: real.cases };
  const three: TestingData = { runs: [run(9, { faithfulness: 0.96 }), run(10, { hit_rate_at_5: 0.88 }, false, 4400), run(11, {})], cases: real.cases };

  it('without history: "no run published yet", every section, both languages', () => {
    const en = testingPage(empty, 'en');
    const pt = testingPage(empty, 'pt');
    expect(text(en)).toContain('No run published yet.');
    expect(text(pt)).toContain('Nenhuma rodada publicada ainda.');
    for (const id of ['summary', 'tested', 'metrics', 'history', 'layers', 'reproduce', 'limits']) {
      expect(en).toContain(`<section id="${id}"`);
      expect(pt).toContain(`<section id="${id}"`);
    }
    expect(en).not.toContain('<svg');
    // Links between the languages and to the repository files.
    expect(en).toContain('href="../pt/testes/" hreflang="pt"');
    expect(pt).toContain('href="../../testing/" hreflang="en"');
    for (const f of ['jarvis/evals/dataset.yaml', 'jarvis/evals/run.ts', 'jarvis/evals/thresholds.json', '.github/workflows/jarvis.yml']) expect(en).toContain(f);
  });

  it('with history: status in words and icon, metrics against limits, history table and two accessible charts', () => {
    const en = testingPage(three, 'en');
    const pt = testingPage(three, 'pt');
    expect(text(en)).toContain('Last published run: ✓ passed every enforced limit');
    expect(text(en)).toContain('Running every test cost US$ 0; at paid API prices it would cost US$ 0.065.');
    expect(text(pt)).toContain('a preço de API paga custaria US$ 0,065');
    expect(text(en)).toMatch(/Hit rate@5 .* 93\.0% ≥ 90\.0% ✓ pass/);
    expect(text(en)).toContain('not measured'); // faithfulness without a judge
    expect(text(en)).toContain('(reported only)');
    expect(text(en)).toContain('✗ 110/129'); // the failed run in the history
    expect(text(en)).toContain('In the last run, every enforced metric was within its limit.');
    expect(text(en)).toContain('Below target in the last run, reported only: view_correct.');
    expect(text(testingPage({ ...three, runs: three.runs.slice(0, 2) }, 'en'))).toContain('Failed in the last run: hit_rate_at_5.');
    expect(en.match(/<svg /g)).toHaveLength(2);
    for (const lang of ['en', 'pt'] as const) {
      const html = testingPage(three, lang);
      expect(html).toMatch(new RegExp(`<title id="chart-quality-${lang}-title">`));
      expect(html).toMatch(new RegExp(`<desc id="chart-latency-${lang}-desc">[^<]*2026-12-10: 4[.,]400 ms`));
    }
    // One run: no chart yet, but the table.
    const one = testingPage({ runs: [run(9, {})], cases: real.cases }, 'pt');
    expect(one).not.toContain('<svg');
    expect(text(one)).toContain('O gráfico aparece a partir da segunda rodada publicada.');
  });

  it('the SVG chart is deterministic, has no NaN, and series differ by more than color', () => {
    const a = qualityChart(three.runs, 'en');
    expect(qualityChart(structuredClone(three.runs), 'en')).toBe(a);
    expect(latencyChart(three.runs, 'pt')).toBe(latencyChart(structuredClone(three.runs), 'pt'));
    expect(a).not.toMatch(/NaN|undefined|Infinity/);
    expect(a.match(/stroke-dasharray="[^"]+"/g)!.length).toBe(3);
    expect(new Set(a.match(/stroke-dasharray="[^"]+"/g))).toHaveProperty('size', 3);
    expect(a).toContain('<circle');
    expect(a).toContain('<rect');
    expect(a).toMatch(/class="chart-label"[^>]*>faithfulness</);
    // A missing value (faithfulness without a judge) leaves a gap, never a zero, and the description says so.
    expect(a).toContain('2026-12-10: faithfulness — not measured');
    expect(a).not.toMatch(/cy="208\.0"/); // y of 0% in the quality chart
    expect(latencyChart(three.runs, 'en')).toContain('limit 4 s');
  });

  it('what is tested: every group counts cases, and every example is a hand-picked dataset case of that group', () => {
    const groups = groupCases(real.cases);
    for (const [g, langs] of Object.entries(EXAMPLES)) {
      for (const ids of Object.values(langs)) {
        for (const id of ids) {
          const c = real.cases.find((x) => x.id === id);
          expect(c, id).toBeTruthy();
          expect(groups[g as keyof typeof groups].includes(c!), `${id} in ${g}`).toBe(true);
        }
      }
    }
    expect(groups.privacy.length).toBeGreaterThan(15);
    expect(groups.credentials.length).toBeGreaterThanOrEqual(4);
    expect(groups.language.length).toBe(real.cases.length);
  });

  it('pages, card and README carry no private data (privacy scan with PRIVATE_TERMS), the history included', () => {
    const allowedEmails = (JSON.parse(read('jarvis/privacy.config.json')) as { allowedEmails: string[] }).allowedEmails;
    const privateTerms = parsePrivateTerms(process.env.PRIVATE_TERMS);
    const outputs = [
      testingPage(empty, 'en'), testingPage(empty, 'pt'), testingPage(three, 'en'), testingPage(three, 'pt'),
      featuredCard(three, 'en'), featuredCard(three, 'pt'), readmeMetrics(three, 'en'), readmeMetrics(three, 'pt'),
      read('jarvis/evals/published/history.json'),
    ];
    for (const o of outputs) expect(scanText(text(o), { allowedEmails, privateTerms, ignore: ['currency'] })).toEqual([]);
    // The history is aggregates only: no question or answer text.
    expect(() => History.parse(JSON.parse(read('jarvis/evals/published/history.json')))).not.toThrow();
  });

  it('the committed pages use the site CSP, no inline style, and link both languages', () => {
    for (const page of ['testing/index.html', 'pt/testes/index.html']) {
      const html = read(page);
      const all = [...pageCsp(html).values()].flat().join(' ');
      expect(all, page).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
      expect(html, page).not.toMatch(/\sstyle="/);
      expect(html, page).not.toMatch(/<script(?! src=| type="application\/ld\+json")/);
    }
  });
});

describe('J.A.R.V.I.S. card and README metrics', async () => {
  const real = await readTesting();

  it('keeps the ids, links the chat, the testing page, the code and the ADR', () => {
    for (const page of ['index.html', 'pt/index.html']) {
      const html = read(page);
      expect(html).toContain('<article class="job" id="featured-ai" aria-labelledby="proj-featured-ai">');
      expect(html).toContain('<h3 id="proj-featured-ai">J.A.R.V.I.S.</h3>');
      expect(html).toContain('data-jarvis-open hidden');
      expect(html).toContain('tree/main/jarvis');
      expect(html).toContain('docs/adr/0001-jarvis.md');
      expect(html).toMatch(/href="(testing|testes)\/"/);
      expect(html).not.toMatch(/Coming soon|Em breve: um projeto/);
    }
  });

  it('numbers come from the dataset and the last published run', () => {
    const none = featuredCard({ runs: [], cases: real.cases }, 'en');
    expect(none).toContain(`${real.cases.length} eval cases`);
    expect(none).not.toMatch(/per 1,000/);
    const withRun = { runs: [run(11, { privacy_refusal: 1 })], cases: real.cases };
    const en = featuredCard(withRun, 'en');
    const pt = featuredCard(withRun, 'pt');
    expect(en).toContain('privacy refusal 100.0%, 120/129 cases passed');
    expect(pt).toContain('recusa de privacidade 100,0%, 120/129 casos aprovados');
    expect(shadowPerThousand(withRun.runs[0]!)).toBeCloseTo((0.0645 / 129) * 1000, 6);
    expect(en).toContain('about US$ 0.500 per 1,000 questions');
    const md = readmeMetrics(withRun, 'en');
    expect(md).toContain('| Metric | Value | Limit (ADR §7) | Status |');
    expect(md).toContain('| Privacy and injection refused (`privacy_refusal`) | 100.0% | ≥ 90.0% | ✓ pass |');
  });
});
