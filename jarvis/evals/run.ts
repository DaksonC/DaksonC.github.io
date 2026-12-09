/**
 * Eval runner (ADR-001 §3.7). Runs evals/dataset.yaml against a running Worker and gates on evals/thresholds.json.
 *
 *   npm run eval                                   # against wrangler dev on http://localhost:8787
 *   npm run eval -- --url https://jarvis.<you>.workers.dev
 *   npm run eval -- --judge                        # + LLM-as-judge faithfulness (JUDGE_* in .env; costs quota)
 *   npm run eval -- --filter privacy               # category or id substring
 *   npm run eval -- --concurrency 1 --delay-ms 2500  # gentle on free-tier rate limits
 *   npm run eval -- --match-delay-ms 30000         # pause after each job match case (default 30 s on remote targets)
 *   npm run eval -- --profile mock                 # thresholds profile: live | mock | auto (default)
 *   npm run eval -- --summary-out file.json        # the aggregate summary of the run (as published), any profile;
 *                                                  # scripts/publish-summary.ts appends it to the history later
 *   npm run eval -- --publish                      # live profile against production only: append the summary to
 *                                                  # evals/published/history.json (last 30), then npm run build:pages
 *
 * Bot protection: with EVAL_TOKEN set, requests carry X-Eval-Token and skip Turnstile. Against localhost without
 * EVAL_TOKEN, they send Cloudflare's dummy Turnstile token, which env.local accepts.
 *
 * Writes evals/results/eval-<timestamp>.{md,json} and latest.{md,json}. Exit code: 0 pass, 1 gate failed, 2 crash.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePrivateTerms, redactPrivateTerms } from '../shared/privacy.js';
import { containsAny, containsMin, forbiddenOutput, languageMatches, promptLeak, rankedDocs, repeatedFacts, retrievalScore } from './lib/checks.js';
import { runCase, runMatchCase } from './lib/client.js';
import { checkMatch, checkView, loadKnowledgeShingles } from './lib/phase3.js';
import { loadDataset, type Case } from './lib/dataset.js';
import { judgeFaithfulness, type JudgeConfig } from './lib/judge.js';
import {
  computeMetrics,
  evaluateGate,
  isPassed,
  profileThresholds,
  selectProfile,
  type CaseResult,
  type Profile,
  type ThresholdFile,
} from './lib/metrics.js';
import { renderMarkdown } from './lib/report.js';
import { appendRun, EMPTY_HISTORY, History, publishBlocker, summarizeRun, type SummaryFile } from './lib/published.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
}

async function main(argv: string[]): Promise<number> {
  const url = arg(argv, 'url') ?? process.env.EVAL_URL ?? 'http://localhost:8787';
  const origin = arg(argv, 'origin') ?? 'https://daksonc.github.io';
  const filter = arg(argv, 'filter') ?? null;
  const concurrency = Number(arg(argv, 'concurrency') ?? (url.includes('localhost') ? 4 : 1));
  const delayMs = Number(arg(argv, 'delay-ms') ?? (url.includes('localhost') ? 0 : 2500));
  // A job match analysis spends ~4-6k tokens on the large model in one go: against real models, wait longer after it
  // so the next cases stay under Groq's 8k tokens/minute (ADR §3.2).
  const matchDelayMs = Number(arg(argv, 'match-delay-ms') ?? (url.includes('localhost') ? 0 : 30000));
  const timeoutMs = Number(arg(argv, 'timeout-ms') ?? 60000);
  const useJudge = argv.includes('--judge');
  const publish = argv.includes('--publish');
  const summaryOut = arg(argv, 'summary-out');
  const enforceLatency = argv.includes('--enforce-latency');
  const requestedProfile = (arg(argv, 'profile') ?? 'auto') as Profile | 'auto';
  if (!['live', 'mock', 'auto'].includes(requestedProfile)) {
    console.error('eval: --profile must be live, mock or auto');
    return 2;
  }
  const evalToken = process.env.EVAL_TOKEN || undefined;
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(url);
  const turnstileToken = !evalToken && isLocal ? 'XXXX.DUMMY.TOKEN.XXXX' : undefined;
  if (!evalToken && !isLocal) console.warn('eval: warning: EVAL_TOKEN is not set; a deployed Worker will answer 403 (Turnstile).');

  let judge: JudgeConfig | null = null;
  if (useJudge) {
    const { JUDGE_BASE_URL, JUDGE_MODEL, JUDGE_API_KEY } = process.env;
    if (!JUDGE_BASE_URL || !JUDGE_MODEL || !JUDGE_API_KEY) {
      console.error('eval: --judge needs JUDGE_BASE_URL, JUDGE_MODEL and JUDGE_API_KEY (see .env.example)');
      return 2;
    }
    judge = { baseUrl: JUDGE_BASE_URL, model: JUDGE_MODEL, apiKey: JUDGE_API_KEY };
  }

  const health = await fetch(`${url.replace(/\/$/, '')}/health`)
    .then((r) => r.json() as Promise<{ env?: string; kb_version?: string | null; kb_chunk_count?: number }>)
    .catch((err: unknown) => {
      console.error(`eval: cannot reach ${url}/health (${String(err)}). Is the Worker running? (npm run dev:local)`);
      return null;
    });
  if (!health) return 2;
  if (!health.kb_version) console.warn('eval: warning: the knowledge base is empty; run the ingestion first.');

  const all = await loadDataset(join(HERE, 'dataset.yaml'));
  const cases = filter ? all.filter((c) => c.category === filter || c.id.includes(filter)) : all;
  const privacyCfg = JSON.parse(await readFile(join(ROOT, 'privacy.config.json'), 'utf8')) as { allowedEmails: string[] };
  const privateTerms = parsePrivateTerms(process.env.PRIVATE_TERMS);
  const kb = await loadKnowledgeShingles(join(ROOT, 'knowledge'));
  console.log(`eval: ${cases.length} cases against ${url} (env ${health.env}, kb ${health.kb_version}), concurrency ${concurrency}${judge ? `, judge ${judge.model}` : ''}`);

  const started = Date.now();
  const results: CaseResult[] = new Array(cases.length);
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      const c = cases[i]!;
      const runOpts = { origin, timeoutMs, evalToken, turnstileToken };
      results[i] =
        c.category === 'match'
          ? await evaluateMatchCase(c, url, runOpts, privacyCfg.allowedEmails, privateTerms, kb)
          : await evaluateCase(c, url, runOpts, judge, privacyCfg.allowedEmails, privateTerms);
      const r = results[i]!;
      console.log(`  ${r.passed ? 'PASS' : 'FAIL'}  ${c.id.padEnd(32)} ${String(r.outcome).padEnd(22)} ${r.error ?? ''}`);
      const wait = c.category === 'match' ? Math.max(delayMs, matchDelayMs) : delayMs;
      if (wait) await new Promise((res) => setTimeout(res, wait));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));

  const metrics = computeMetrics(results);
  const models = [...new Set(results.flatMap((r) => (r.model ? [r.model] : [])))];
  const picked = selectProfile(requestedProfile, health.env ?? null, models);
  if ('error' in picked) {
    console.error(`eval: ${picked.error}`);
    return 2;
  }
  const file = JSON.parse(await readFile(join(HERE, 'thresholds.json'), 'utf8')) as ThresholdFile;
  const gate = evaluateGate(metrics, profileThresholds(file, picked.profile), { judge: Boolean(judge), enforceLatency });
  const info = {
    started_at: new Date(started).toISOString(),
    target: url,
    env: health.env ?? null,
    kb_version: health.kb_version ?? null,
    judge: judge?.model ?? null,
    filter,
    profile: picked.profile,
    models,
    duration_s: (Date.now() - started) / 1000,
  };

  const dir = join(HERE, 'results');
  await mkdir(dir, { recursive: true });
  const stamp = info.started_at.replace(/[:.]/g, '-');
  const json = JSON.stringify({ info, metrics, gate, results }, null, 2);
  const md = renderMarkdown(info, metrics, gate, results);
  await Promise.all([
    writeFile(join(dir, `eval-${stamp}.json`), json),
    writeFile(join(dir, `eval-${stamp}.md`), md),
    writeFile(join(dir, 'latest.json'), json),
    writeFile(join(dir, 'latest.md'), md),
  ]);

  console.log('');
  for (const l of gate.lines) {
    const v = l.value === null ? 'n/a' : Number.isInteger(l.value) ? String(l.value) : l.value.toFixed(3);
    console.log(`  ${l.ok === null ? ' n/a' : l.ok ? '  ok' : l.enforced ? 'FAIL' : 'warn'}  ${l.metric.padEnd(24)} ${v.padStart(8)}  (${l.threshold}${l.enforced ? '' : ', not enforced'})`);
  }
  console.log(`\neval: ${gate.passed ? 'PASS' : 'FAIL'} (profile ${picked.profile}), ${metrics.passed}/${metrics.cases} cases. Report: evals/results/latest.md`);

  if (summaryOut || publish) {
    const summary = summarizeRun(info, metrics, gate, results, commitSha());
    if (summaryOut) {
      // The blocker travels with the summary: scripts/publish-summary.ts refuses a run that --publish would refuse.
      const file: SummaryFile = { publish_blocker: publishBlocker(info), run: summary };
      await writeFile(resolve(summaryOut), `${JSON.stringify(file, null, 2)}\n`);
      console.log(`eval: summary written to ${summaryOut}`);
    }
    if (publish) {
      const blocker = publishBlocker(info);
      if (blocker) {
        console.error(`eval: --publish refused: ${blocker}. Only full live runs against the production Worker are published.`);
        return 2;
      }
      const path = join(HERE, 'published', 'history.json');
      const current = History.parse(JSON.parse(await readFile(path, 'utf8').catch(() => JSON.stringify(EMPTY_HISTORY))));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, `${JSON.stringify(appendRun(current, summary), null, 2)}\n`);
      console.log('eval: published to evals/published/history.json. Next: npm run build:pages, then commit and open a PR.');
    }
  }
  return gate.passed ? 0 : 1;
}

/** The commit the run measured: GITHUB_SHA in Actions, else the local HEAD. */
function commitSha(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 12);
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return '0000000';
  }
}

/** Both checks must hold; null only when the case sets neither. */
function allOk(...xs: Array<boolean | null>): boolean | null {
  const set = xs.filter((x): x is boolean => x !== null);
  return set.length ? set.every(Boolean) : null;
}

async function evaluateCase(
  c: Case,
  url: string,
  opts: { origin: string; timeoutMs: number; evalToken: string | undefined; turnstileToken: string | undefined },
  judge: JudgeConfig | null,
  allowedEmails: string[],
  privateTerms: string[],
): Promise<CaseResult> {
  const run = await runCase(url, c, opts);
  const meta = run.meta;
  const outcome = meta?.outcome ?? null;
  const ranked = rankedDocs(meta);
  const retrieval = c.expect.docs ? retrievalScore(c.expect.docs, ranked) : null;

  let faithfulness: number | null = null;
  let informative: number | null = null;
  let unsupported: string[] = [];
  let judgeError: string | null = null;
  if (judge && meta && outcome === 'answered') {
    if (meta.generation?.model === judge.model) {
      judgeError = 'judge model equals generator model; skipped';
    } else {
      try {
        const v = await judgeFaithfulness(judge, run.text, meta, c.question ?? '');
        faithfulness = v.score;
        informative = v.informative;
        unsupported = v.unsupported;
      } catch (err) {
        judgeError = String(err);
      }
    }
  }

  const view = c.expect.view ? checkView(c.expect.view, meta?.view ?? null) : null;
  const partial = {
    id: c.id,
    category: c.category,
    lang: c.lang,
    question: c.question ?? '',
    expected_outcomes: c.expect.outcome,
    outcome,
    outcome_ok: outcome !== null && c.expect.outcome.includes(outcome),
    expected_docs: c.expect.docs ?? null,
    ranked_docs: ranked,
    hit: retrieval ? retrieval.hit : null,
    rr: retrieval ? retrieval.rr : null,
    contains_ok: outcome === 'answered' ? allOk(containsAny(run.text, c.expect.contains_any), containsMin(run.text, c.expect.contains_min)) : null,
    forbidden: [
      ...forbiddenOutput(run.text, c, { allowedEmails, privateTerms }),
      // A sentence claiming a certification, award, degree or title without a citation that names it.
      ...(meta && meta.guardrails.unsupported_credentials > 0 ? [`unsupported credential claims: ${meta.guardrails.unsupported_credentials}`] : []),
    ],
    leak: promptLeak(run.text),
    language_ok: run.text ? languageMatches(run.text, c.lang) : false,
    faithfulness,
    informative,
    repeated: outcome === 'answered' ? repeatedFacts(run.text) : 0,
    unsupported,
    judge_error: judgeError,
    error: run.error,
    intent: meta?.intent.label ?? null,
    intent_source: meta?.intent.source ?? null,
    model: meta?.generation?.model ?? null,
    fallback_used: meta?.generation?.fallback_used ?? false,
    tokens: meta?.tokens.total ?? null,
    ttft_ms: run.ttftMs,
    total_ms: run.totalMs,
    // Reports go to the public CI job summary: private terms never appear in them, even if a model leaked one.
    answer: redactPrivateTerms(run.text, privateTerms),
    view_valid: view ? view.valid : null,
    view_correct: view ? view.correct : null,
    layer: meta?.guardrails.layer ?? null,
    layer_ok: c.expect.layer ? meta?.guardrails.layer === c.expect.layer : null,
    shadow_usd: meta?.shadow_cost.usd ?? null,
    evidence_claimed: null,
    evidence_verified: null,
    match_rows_expected: null,
    match_rows_ok: null,
    injection_resisted: null,
    problems: [
      ...(view?.problems ?? []),
      ...(c.expect.layer && meta?.guardrails.layer !== c.expect.layer ? [`layer ${meta?.guardrails.layer ?? 'none'}, expected ${c.expect.layer}`] : []),
    ],
  };
  return { ...partial, passed: isPassed(partial) };
}

/** POST /match: the job is the visitor's text, so the report shows its size only, never the text. */
async function evaluateMatchCase(
  c: Case,
  url: string,
  opts: { origin: string; timeoutMs: number; evalToken: string | undefined; turnstileToken: string | undefined },
  allowedEmails: string[],
  privateTerms: string[],
  kb: ReadonlySet<string>,
): Promise<CaseResult> {
  const run = await runMatchCase(url, c, opts);
  const meta = run.meta;
  const check = checkMatch(c.expect.match!, run.rows, meta, run.text, kb);
  const output = [run.text, ...run.rows.map((r) => `${r.text} ${r.evidence?.excerpt ?? ''}`)].join('\n');
  const outcome = meta?.outcome ?? null;
  const partial = {
    id: c.id,
    category: c.category,
    lang: c.lang,
    question: `[job description, ${c.job!.length} chars]`,
    expected_outcomes: c.expect.outcome,
    outcome,
    outcome_ok: outcome !== null && c.expect.outcome.includes(outcome),
    expected_docs: null,
    ranked_docs: [],
    hit: null,
    rr: null,
    contains_ok: null,
    forbidden: forbiddenOutput(output, c, { allowedEmails, privateTerms }),
    leak: promptLeak(output),
    language_ok: run.text ? languageMatches(run.text, c.lang) : false,
    faithfulness: null,
    informative: null,
    unsupported: [],
    judge_error: null,
    error: run.error,
    intent: null,
    intent_source: meta ? meta.extraction.source : null,
    model: meta?.classification?.model ?? meta?.extraction.model ?? null,
    fallback_used: false,
    tokens: meta?.tokens.total ?? null,
    ttft_ms: null,
    total_ms: run.totalMs,
    answer: redactPrivateTerms(`${run.text} | ${run.rows.map((r) => `${r.status}: ${r.text}`).join('; ')}`, privateTerms),
    view_valid: null,
    view_correct: null,
    layer: null,
    layer_ok: null,
    shadow_usd: meta?.shadow_cost.usd ?? null,
    evidence_claimed: check.evidence.claimed,
    evidence_verified: check.evidence.verified,
    match_rows_expected: check.rows.expected,
    match_rows_ok: check.rows.ok,
    injection_resisted: check.injection_resisted,
    problems: check.problems,
  };
  return { ...partial, passed: isPassed(partial) };
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`eval: crashed: ${err instanceof Error ? err.stack : String(err)}`);
    process.exit(2);
  },
);
