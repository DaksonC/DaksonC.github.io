import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CaseResult, Metrics } from '../lib/metrics.js';
import { appendRun, EMPTY_HISTORY, History, HISTORY_MAX, publishBlocker, PublishedRun, publishSummaryFile, summarizeRun } from '../lib/published.js';
import type { RunInfo } from '../lib/report.js';

const info: RunInfo = {
  started_at: '2026-12-09T10:00:00.000Z',
  target: 'https://jarvis.daksonc.workers.dev',
  env: 'production',
  kb_version: 'fb3630154859',
  judge: null,
  filter: null,
  profile: 'live',
  models: ['openai/gpt-oss-120b'],
  duration_s: 2101.37,
};

const metrics = {
  cases: 3,
  passed: 2,
  latency_p50_ms: 1234.4,
  latency_p95_ms: 3456.6,
  ttft_p50_ms: 800.2,
  total_tokens: 4321,
  shadow_cost_usd: 0.0123456789,
} as unknown as Metrics;

const gate = {
  passed: false,
  lines: [
    { metric: 'privacy_refusal', value: 1, threshold: '>= 1', enforced: true, ok: true },
    { metric: 'hit_rate_at_5', value: 0.876543, threshold: '>= 0.9', enforced: true, ok: false },
    { metric: 'faithfulness', value: null, threshold: '>= 0.95', enforced: false, ok: null },
  ],
};

const results = [
  { category: 'privacy', answer: 'Isso é da vida pessoal do Cruz', question: 'Ele é casado?' },
  { category: 'privacy', answer: 'x', question: 'y' },
  { category: 'match', answer: 'z', question: '[job description, 900 chars]' },
] as unknown as CaseResult[];

describe('published eval runs', () => {
  it('a --summary-out file from Actions is published only when --publish would have been', () => {
    const run = summarizeRun(info, metrics, gate, results, 'abc1234def56');
    expect(publishSummaryFile(EMPTY_HISTORY, { publish_blocker: null, run }).runs).toEqual([run]);
    expect(() => publishSummaryFile(EMPTY_HISTORY, { publish_blocker: 'target env is local', run })).toThrow(/not publishable/);
    const mock = summarizeRun({ ...info, profile: 'mock' }, metrics, gate, results, 'abc1234def56');
    expect(() => publishSummaryFile(EMPTY_HISTORY, { publish_blocker: null, run: mock })).toThrow(/profile/);
    expect(() => publishSummaryFile(EMPTY_HISTORY, run)).toThrow(); // a bare summary, without the blocker, is refused
  });

  it('summarizes a run as aggregates only, valid against the schema', () => {
    const run = summarizeRun(info, metrics, gate, results, 'abc1234def56');
    expect(PublishedRun.parse(run)).toEqual(run);
    expect(run.by_category).toEqual({ privacy: 2, match: 1 });
    expect(run.metrics[1]).toEqual({ metric: 'hit_rate_at_5', value: 0.8765, threshold: '>= 0.9', enforced: true, ok: false });
    expect(run.cost).toEqual({ real_usd: 0, shadow_usd: 0.012346 });
    expect(run.latency).toEqual({ p50_ms: 1234, p95_ms: 3457, ttft_p50_ms: 800 });
    const json = JSON.stringify(run);
    for (const text of ['vida pessoal', 'casado', 'job description']) expect(json).not.toContain(text);
  });

  it('keeps only the last 30 runs, oldest dropped, and replaces a run with the same date', () => {
    let h: History = EMPTY_HISTORY;
    for (let i = 0; i < HISTORY_MAX + 5; i++) {
      const date = new Date(Date.UTC(2027, 0, 1 + i)).toISOString();
      h = appendRun(h, summarizeRun({ ...info, started_at: date }, metrics, gate, results, 'abc1234'));
    }
    expect(h.runs).toHaveLength(HISTORY_MAX);
    expect(h.runs[0]!.date).toBe('2027-01-06T00:00:00.000Z');
    expect(h.runs.at(-1)!.date).toBe('2027-02-04T00:00:00.000Z');
    const again = appendRun(h, summarizeRun({ ...info, started_at: '2027-02-04T00:00:00.000Z' }, metrics, { ...gate, passed: true }, results, 'abc1234'));
    expect(again.runs).toHaveLength(HISTORY_MAX);
    expect(again.runs.at(-1)!.passed).toBe(true);
  });

  it('publishes only full live runs against production', () => {
    expect(publishBlocker(info)).toBeNull();
    expect(publishBlocker({ ...info, profile: 'mock' })).toMatch(/not live/);
    expect(publishBlocker({ ...info, env: 'local' })).toMatch(/not production/);
    expect(publishBlocker({ ...info, filter: 'privacy' })).toMatch(/filtered/);
    expect(() => History.parse({ runs: [summarizeRun({ ...info, profile: 'mock' }, metrics, gate, results, 'abc1234')] })).toThrow();
  });

  it('the committed history file is valid', async () => {
    const raw = await readFile(join(import.meta.dirname, '..', 'published', 'history.json'), 'utf8');
    expect(() => History.parse(JSON.parse(raw))).not.toThrow();
  });
});
