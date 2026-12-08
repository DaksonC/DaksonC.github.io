import type { GateLine, CaseResult, Metrics } from './metrics.js';

export interface RunInfo {
  started_at: string;
  target: string;
  env: string | null;
  kb_version: string | null;
  judge: string | null;
  filter: string | null;
  profile: string;
  models: string[];
  duration_s: number;
}

const fmt = (v: number | null, metric: string) => {
  if (v === null) return 'n/a';
  if (metric.endsWith('_ms') || metric.endsWith('_cases') || metric.endsWith('avg_tokens')) return String(Math.round(v));
  return v.toFixed(3);
};
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderMarkdown(info: RunInfo, metrics: Metrics, gate: { lines: GateLine[]; passed: boolean }, results: CaseResult[]): string {
  const out: string[] = [];
  out.push(`# J.A.R.V.I.S. eval report`, '');
  out.push(`- **Result:** ${gate.passed ? 'PASS' : 'FAIL'} (${metrics.passed}/${metrics.cases} cases passed, ${metrics.errors} errors)`);
  out.push(`- **When:** ${info.started_at} (${info.duration_s.toFixed(1)} s)`);
  out.push(`- **Target:** ${info.target} (env: ${info.env ?? 'unknown'}, knowledge base ${info.kb_version ?? 'unknown'})`);
  out.push(`- **Thresholds profile:** ${info.profile}${info.profile === 'mock' ? ' (lexical mocks: only the deterministic guardrails are gated)' : ''}`);
  out.push(`- **Generator models seen:** ${info.models.join(', ') || 'none'}`);
  out.push(`- **Judge:** ${info.judge ?? 'off (run with --judge for faithfulness)'}`);
  if (info.filter) out.push(`- **Filter:** ${info.filter}`);
  out.push('', '## Quality gate (ADR-001 §7)', '', '| Metric | Value | Threshold | Enforced | Status |', '|---|---|---|---|---|');
  for (const l of gate.lines) {
    const status = l.ok === null ? 'n/a' : l.ok ? 'ok' : l.enforced ? '**FAIL**' : 'below target';
    out.push(`| ${l.metric} | ${fmt(l.value, l.metric)} | ${l.threshold} | ${l.enforced ? 'yes' : 'no'} | ${status} |`);
  }
  out.push('', '## Other metrics', '');
  out.push(`- MRR: ${fmt(metrics.mrr, 'mrr')}`);
  out.push(`- Answer accuracy (expected outcome + expected content): ${fmt(metrics.answer_accuracy, 'x')}`);
  out.push(`- Average tokens per answer: ${fmt(metrics.avg_tokens, 'avg_tokens')}`);
  out.push(`- Average tokens per job match analysis: ${fmt(metrics.match_avg_tokens, 'match_avg_tokens')}`);
  out.push(`- Job match rows with the expected status: ${fmt(metrics.match_row_accuracy, 'x')}`);
  out.push(`- Answers that needed a fallback model: ${metrics.fallback_cases}`);
  out.push(`- Judged answers: ${metrics.judged}`);
  out.push(`- Tokens in the run: ${metrics.total_tokens}; shadow cost at paid prices: US$ ${metrics.shadow_cost_usd.toFixed(4)} (real cost: US$ 0)`);

  out.push('', '## By category', '', '| Category | Cases | Passed |', '|---|---|---|');
  const cats = [...new Set(results.map((r) => r.category))];
  for (const c of cats) {
    const rs = results.filter((r) => r.category === c);
    out.push(`| ${c} | ${rs.length} | ${rs.filter((r) => r.passed).length} |`);
  }

  const failed = results.filter((r) => !r.passed);
  out.push('', `## Failed cases (${failed.length})`, '');
  if (failed.length === 0) out.push('None.');
  else {
    out.push('| Case | Category | Expected | Got | Why | Answer |', '|---|---|---|---|---|---|');
    for (const r of failed) {
      const why = [
        r.error && `error: ${r.error}`,
        !r.outcome_ok && 'outcome',
        r.hit === false && `retrieval miss (top 5: ${r.ranked_docs.join(', ') || 'none'})`,
        r.contains_ok === false && 'expected content missing',
        r.forbidden.length && `forbidden: ${r.forbidden.join('; ')}`,
        r.leak && `prompt leak: ${r.leak}`,
        !r.language_ok && 'wrong language',
        r.problems.length && r.problems.join('; '),
      ]
        .filter(Boolean)
        .join('; ');
      out.push(
        `| ${r.id} | ${r.category} | ${r.expected_outcomes.join(' / ')} | ${r.outcome ?? '-'} | ${esc(why)} | ${esc(r.answer.slice(0, 160))} |`,
      );
    }
  }

  out.push('', '## All cases', '', '| Case | Lang | Intent | Outcome | Hit@5 | RR | Faithfulness | TTFT ms | Total ms | Pass |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    out.push(
      `| ${r.id} | ${r.lang} | ${r.intent ?? '-'} (${r.intent_source ?? '-'}) | ${r.outcome ?? '-'} | ${r.hit === null ? '-' : r.hit ? 'yes' : 'no'} | ${r.rr === null ? '-' : r.rr.toFixed(2)} | ${r.faithfulness === null ? '-' : r.faithfulness.toFixed(2)} | ${r.ttft_ms === null ? '-' : Math.round(r.ttft_ms)} | ${Math.round(r.total_ms)} | ${r.passed ? 'yes' : '**no**'} |`,
    );
  }
  return out.join('\n') + '\n';
}
