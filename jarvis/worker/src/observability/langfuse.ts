import { maskPii } from '../../../shared/mask.js';
import type { MatchMeta } from '../match/pipeline.js';
import type { Stage } from '../chat.js';
import type { Meta } from '../schemas.js';

/**
 * One Langfuse trace per /chat request (ADR §3.8), sent with plain fetch inside ctx.waitUntil.
 *
 * Transport: OTLP/HTTP JSON to {LANGFUSE_HOST}/api/public/otel/v1/traces. The legacy /api/public/ingestion was
 * sunset on Langfuse Cloud on 2026-11-16, and no SDK is needed for a handful of spans. Basic auth with the project
 * keys; `x-langfuse-ingestion-version: 4` makes the data show up in real time.
 *
 * Privacy (ADR §3.2): the visitor's message, the rewritten question and the answer are masked (e-mail, phone, CPF)
 * before leaving the Worker. History is not sent at all, only its size. Retrieved chunks are public content.
 */
export interface TraceInput {
  meta: Meta;
  message: string;
  answer: string;
  historyLength: number;
  sessionId: string | null;
  humanVia: string;
  env: string;
  startedAt: number;
  endedAt: number;
  stages: Partial<Record<Stage, { start: number; end: number }>>;
}

export interface LangfuseOptions {
  host: string;
  publicKey: string;
  secretKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Errors, refusals and "not documented" are always traced; the rest at `rate`. */
export function shouldTrace(meta: Meta, rate: number, random: () => number = Math.random): { sampled: boolean; reason: string } {
  if (meta.outcome !== 'answered' || meta.generation?.interrupted) return { sampled: true, reason: `always:${meta.outcome}` };
  return random() < rate ? { sampled: true, reason: 'sampled' } : { sampled: false, reason: 'sampled_out' };
}

/** Langfuse uses the OTel trace id (32 hex) as its trace id; ours is the request UUID without dashes. */
export function traceIdFor(requestId: string): string {
  return requestId.replace(/-/g, '').toLowerCase();
}

type AttrValue = string | number | boolean | string[];
type OtlpAttr = { key: string; value: Record<string, unknown> };

function attr(key: string, value: AttrValue | null | undefined): OtlpAttr[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return [{ key, value: { arrayValue: { values: value.map((v) => ({ stringValue: v })) } } }];
  if (typeof value === 'boolean') return [{ key, value: { boolValue: value } }];
  if (typeof value === 'number') return [{ key, value: Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value } }];
  return [{ key, value: { stringValue: value } }];
}

const json = (v: unknown) => JSON.stringify(v);
const nanos = (ms: number) => `${Math.round(ms)}000000`;

function spanId(): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

interface SpanSpec {
  name: string;
  type: 'span' | 'generation' | 'retriever' | 'guardrail';
  start: number;
  end: number;
  input?: unknown;
  output?: unknown;
  metadata?: Record<string, unknown>;
  level?: 'DEFAULT' | 'WARNING' | 'ERROR';
  statusMessage?: string;
  model?: string | null;
  usage?: { input: number; output: number } | null;
  cost?: { input: number; output: number; total: number } | null;
  completionStart?: number | null;
}

/** Builds the OTLP JSON body. Exported for tests. */
export function buildOtlp(t: TraceInput, sampleReason: string): unknown {
  const { meta } = t;
  const traceId = traceIdFor(meta.request_id);
  const rootId = spanId();
  const masked = maskPii(t.message);
  const maskedAnswer = maskPii(t.answer);
  const common = [
    ...attr('langfuse.session.id', t.sessionId),
    ...attr('langfuse.environment', t.env),
    ...attr('langfuse.release', meta.kb_version),
  ];

  const specs: SpanSpec[] = [];
  const stage = (s: Stage) => t.stages[s];
  const genCost = (s: 'classifier' | 'rewrite' | 'generation', model: string | null) => {
    const items = meta.shadow_cost.items.filter((i) => i.stage === s && i.model === model && i.priced);
    if (!items.length) return null;
    const input = items.reduce((n, i) => n + i.input_usd, 0);
    const output = items.reduce((n, i) => n + i.output_usd, 0);
    return { input, output, total: input + output };
  };

  const cls = stage('classify');
  if (cls) {
    const c = meta.intent.checks.original;
    specs.push({
      name: 'classify',
      type: c.source === 'llm' ? 'generation' : 'span',
      ...cls,
      input: { question: masked },
      output: c,
      model: c.source === 'llm' ? meta.intent.model : null,
      metadata: { attempts: meta.intent.attempts },
    });
  }
  const rw = stage('rewrite');
  if (rw && meta.rewrite) {
    specs.push({
      name: 'rewrite',
      type: meta.rewrite.model ? 'generation' : 'span',
      ...rw,
      input: { question: masked, history_messages: t.historyLength },
      output: { question: maskPii(meta.rewrite.question), source: meta.rewrite.source },
      model: meta.rewrite.model,
      usage: meta.tokens.rewrite,
      cost: genCost('rewrite', meta.rewrite.model),
      level: meta.rewrite.source === 'fallback' ? 'WARNING' : 'DEFAULT',
      ...(meta.rewrite.error ? { statusMessage: meta.rewrite.error } : {}),
      metadata: { attempts: meta.rewrite.attempts },
    });
  }
  const crw = stage('classify_rewrite');
  if (crw && meta.intent.checks.rewritten) {
    specs.push({ name: 'classify_rewrite', type: 'span', ...crw, output: meta.intent.checks.rewritten });
  }
  const ret = stage('retrieve');
  if (ret && meta.retrieval) {
    specs.push({
      name: 'retrieve',
      type: 'retriever',
      ...ret,
      input: { query: maskPii(meta.rewrite?.question ?? t.message), terms: meta.retrieval.query_terms },
      output: meta.retrieval.chunks.map((c) => ({ n: c.n, doc_id: c.doc_id, heading: c.heading, scores: c.scores, text: c.text })),
      level: meta.retrieval.degraded ? 'WARNING' : 'DEFAULT',
      ...(meta.retrieval.degraded ? { statusMessage: meta.retrieval.degraded } : {}),
      metadata: { sufficient: meta.retrieval.sufficient },
    });
  }
  const gen = stage('generate');
  if (gen && meta.generation) {
    const g = meta.generation;
    const ttft = meta.timings_ms.first_token;
    specs.push({
      name: 'generate',
      type: 'generation',
      ...gen,
      input: { question: maskPii(meta.rewrite?.question ?? t.message), documents: meta.retrieval?.chunks.map((c) => c.doc_id) ?? [] },
      output: maskedAnswer,
      model: g.model,
      usage: meta.tokens.generation,
      cost: genCost('generation', g.model),
      completionStart: ttft !== undefined && ttft >= 0 ? t.startedAt + ttft : null,
      level: g.interrupted || meta.outcome === 'error' ? 'ERROR' : g.fallback_used ? 'WARNING' : 'DEFAULT',
      ...(g.interrupted ? { statusMessage: 'stream interrupted' } : {}),
      metadata: { provider: g.provider, fallback_used: g.fallback_used, interrupted: g.interrupted, attempts: g.attempts },
    });
  }
  specs.push({
    name: 'guardrails',
    type: 'guardrail',
    start: t.endedAt,
    end: t.endedAt,
    output: {
      outcome: meta.outcome,
      human_verification: t.humanVia,
      invalid_citations: meta.guardrails.invalid_citations,
      uncited: meta.guardrails.uncited,
      rate_limit_remaining: meta.guardrails.rate_limit_remaining,
    },
    level: meta.guardrails.invalid_citations.length || meta.guardrails.uncited ? 'WARNING' : 'DEFAULT',
  });

  const child = (s: SpanSpec) => ({
    traceId,
    spanId: spanId(),
    parentSpanId: rootId,
    name: s.name,
    kind: 1,
    startTimeUnixNano: nanos(s.start),
    endTimeUnixNano: nanos(Math.max(s.end, s.start)),
    status: s.level === 'ERROR' ? { code: 2, message: s.statusMessage ?? '' } : { code: 0 },
    attributes: [
      ...common,
      ...attr('langfuse.observation.type', s.type),
      ...attr('langfuse.observation.level', s.level ?? 'DEFAULT'),
      ...attr('langfuse.observation.status_message', s.statusMessage),
      ...(s.input !== undefined ? attr('langfuse.observation.input', json(s.input)) : []),
      ...(s.output !== undefined ? attr('langfuse.observation.output', json(s.output)) : []),
      ...attr('langfuse.observation.model.name', s.model ?? null),
      ...(s.usage ? attr('langfuse.observation.usage_details', json({ input: s.usage.input, output: s.usage.output })) : []),
      ...(s.cost ? attr('langfuse.observation.cost_details', json(s.cost)) : []),
      ...(s.completionStart ? attr('langfuse.observation.completion_start_time', new Date(s.completionStart).toISOString()) : []),
      ...Object.entries(s.metadata ?? {}).flatMap(([k, v]) => attr(`langfuse.observation.metadata.${k}`, json(v))),
    ],
  });

  const root = {
    traceId,
    spanId: rootId,
    name: 'chat',
    kind: 2,
    startTimeUnixNano: nanos(t.startedAt),
    endTimeUnixNano: nanos(t.endedAt),
    status: meta.outcome === 'error' ? { code: 2, message: 'error' } : { code: 0 },
    attributes: [
      ...common,
      ...attr('langfuse.trace.name', 'chat'),
      ...attr('langfuse.trace.tags', [meta.outcome, meta.intent.label, meta.lang]),
      ...attr('langfuse.observation.type', 'span'),
      ...attr('langfuse.observation.input', json({ message: masked, lang: meta.lang, history_messages: t.historyLength })),
      ...attr('langfuse.observation.output', json({ answer: maskedAnswer, outcome: meta.outcome, citations: meta.citations })),
      ...attr('langfuse.trace.metadata.outcome', meta.outcome),
      ...attr('langfuse.trace.metadata.intent', meta.intent.label),
      ...attr('langfuse.trace.metadata.kb_version', meta.kb_version),
      ...attr('langfuse.trace.metadata.sample', sampleReason),
      ...attr('langfuse.trace.metadata.shadow_cost_usd', String(meta.shadow_cost.usd)),
      ...attr('langfuse.observation.metadata.shadow_cost', json(meta.shadow_cost)),
      ...attr('langfuse.observation.metadata.timings_ms', json(meta.timings_ms)),
      ...attr('langfuse.observation.metadata.tokens', json(meta.tokens)),
    ],
  };

  return {
    resourceSpans: [
      {
        resource: { attributes: [...attr('service.name', 'jarvis'), ...attr('deployment.environment', t.env)] },
        scopeSpans: [{ scope: { name: 'jarvis-worker', version: '2' }, spans: [root, ...specs.map(child)] }],
      },
    ],
  };
}

export interface MatchTraceInput {
  meta: MatchMeta;
  /** Length only: the description itself never leaves the Worker for Langfuse. */
  jobChars: number;
  sessionId: string | null;
  env: string;
  startedAt: number;
  endedAt: number;
}

/**
 * Trace of one /match. The job description and the requirement texts are the visitor's data (ADR §3.3): the trace
 * carries their size, the statuses, the documents cited, tokens and timings, never the text. Masking is total here.
 */
export function buildMatchOtlp(t: MatchTraceInput): unknown {
  const { meta } = t;
  const common = [
    ...attr('langfuse.session.id', t.sessionId),
    ...attr('langfuse.environment', t.env),
    ...attr('langfuse.release', meta.kb_version),
  ];
  const root = {
    traceId: traceIdFor(meta.request_id),
    spanId: spanId(),
    name: 'match',
    kind: 2,
    startTimeUnixNano: nanos(t.startedAt),
    endTimeUnixNano: nanos(t.endedAt),
    status: meta.outcome === 'error' ? { code: 2, message: 'error' } : { code: 0 },
    attributes: [
      ...common,
      ...attr('langfuse.trace.name', 'match'),
      ...attr('langfuse.trace.tags', ['match', meta.outcome, meta.lang]),
      ...attr('langfuse.observation.type', 'span'),
      ...attr('langfuse.observation.input', json({ job_description: `[${t.jobChars} chars, not recorded]`, lang: meta.lang })),
      ...attr('langfuse.observation.output', json({ outcome: meta.outcome, counts: meta.counts })),
      ...attr('langfuse.trace.metadata.outcome', meta.outcome),
      ...attr('langfuse.trace.metadata.shadow_cost_usd', String(meta.shadow_cost.usd)),
      ...attr('langfuse.observation.metadata.removed', json(meta.removed)),
      ...attr('langfuse.observation.metadata.extraction', json(meta.extraction)),
      ...attr('langfuse.observation.metadata.classification', json(meta.classification)),
      ...attr('langfuse.observation.metadata.tokens', json(meta.tokens)),
      ...attr('langfuse.observation.metadata.timings_ms', json(meta.timings_ms)),
    ],
  };
  return {
    resourceSpans: [
      {
        resource: { attributes: [...attr('service.name', 'jarvis'), ...attr('deployment.environment', t.env)] },
        scopeSpans: [{ scope: { name: 'jarvis-worker', version: '2' }, spans: [root] }],
      },
    ],
  };
}

export function exportMatchTrace(o: LangfuseOptions, t: MatchTraceInput): Promise<boolean> {
  return post(o, '/api/public/otel/v1/traces', buildMatchOtlp(t), { 'x-langfuse-ingestion-version': '4' });
}

function basicAuth(o: LangfuseOptions): string {
  return `Basic ${btoa(`${o.publicKey}:${o.secretKey}`)}`;
}

async function post(o: LangfuseOptions, path: string, body: unknown, extra: Record<string, string> = {}): Promise<boolean> {
  try {
    const res = await (o.fetchImpl ?? fetch)(`${o.host.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: basicAuth(o), ...extra },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(o.timeoutMs ?? 5000),
    });
    // Never log the body: it can echo what we sent.
    if (!res.ok) console.warn(JSON.stringify({ level: 'warn', msg: 'langfuse rejected', path, status: res.status }));
    return res.ok;
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'langfuse unreachable', path, error: err instanceof Error ? err.name : 'error' }));
    return false;
  }
}

export function exportTrace(o: LangfuseOptions, t: TraceInput, sampleReason: string): Promise<boolean> {
  return post(o, '/api/public/otel/v1/traces', buildOtlp(t, sampleReason), { 'x-langfuse-ingestion-version': '4' });
}

/** 👍/👎 as a BOOLEAN score on the trace (POST /api/public/scores takes an array). */
export function exportFeedbackScore(
  o: LangfuseOptions,
  f: { requestId: string; rating: 'up' | 'down'; comment: string | null; env: string },
): Promise<boolean> {
  return post(o, '/api/public/scores', [
    {
      id: `feedback-${f.requestId}`,
      traceId: traceIdFor(f.requestId),
      name: 'user-feedback',
      value: f.rating === 'up' ? 1 : 0,
      dataType: 'BOOLEAN',
      ...(f.comment ? { comment: maskPii(f.comment) } : {}),
      environment: f.env.toLowerCase().replace(/[^a-z0-9_-]/g, '-'),
    },
  ]);
}
