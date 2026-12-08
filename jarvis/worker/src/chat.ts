import { credentialGate, unsupportedCredentialClaims, type CredentialGate } from '../../shared/credentials.js';
import { followUps } from '../../shared/followups.js';
import { detectLang, type Lang } from '../../shared/lang.js';
import { scanText } from '../../shared/privacy.js';
import { classify, type Classification } from './classifier.js';
import type { Config } from './config.js';
import { AllProvidersFailedError, emptyChainResult, streamWithFallback, StreamInterruptedError } from './llm/chain.js';
import type { LlmProvider } from './llm/types.js';
import { shadowCost } from './observability/cost.js';
import { createOutputFilter, FORMAT_MARKER } from './output-filter.js';
import { buildAnswerMessages, fixedReply, NOT_DOCUMENTED_PARTIAL_TOKEN, NOT_DOCUMENTED_TOKEN, partialContact } from './prompt.js';
import type { HybridResult, Retriever } from './retrieval/hybrid.js';
import { rewriteFollowUp, type Rewrite } from './rewrite.js';
import type { QuotaResult } from './quota.js';
import type { ChatRequest, GuardrailLayer, Meta, Outcome, RetrievedChunk, Tokens } from './schemas.js';
import { splitViewRequest, type ViewSplit } from './view-intent.js';
import { runViewTool, viewReply, type ViewOutcome } from './view-tool.js';

export interface ChatDeps {
  config: Config;
  kbVersion: string | null;
  retriever: Retriever;
  classifierProviders: LlmProvider[];
  /** Small model for follow-up rewriting. Empty: follow-ups are searched as typed. */
  rewriteProviders?: LlmProvider[];
  generationProviders: LlmProvider[];
  /** set_page_view chain (large model, tool calling or JSON mode). Empty: page changes only through the menu. */
  viewProviders?: LlmProvider[];
}

export interface ChatContext {
  requestId: string;
  startedAt: number;
  rateLimitRemaining: number | null;
  /** Sends one piece of answer text to the visitor (an SSE `token` event). */
  emit: (text: string) => Promise<void>;
  /** Filled with the start and end (epoch ms) of each stage that ran, for the trace exporter. */
  stages?: Partial<Record<Stage, { start: number; end: number }>>;
  /** Sends a validated page view to the visitor (SSE `view`). */
  emitView?: (data: { status: ViewOutcome['status']; view: ViewOutcome['config'] }) => Promise<void>;
  /** Takes one set_page_view from the session quota. Absent: no limit (evals, tests). */
  viewQuota?: () => Promise<QuotaResult>;
}

export type Stage = 'classify' | 'rewrite' | 'classify_rewrite' | 'view' | 'retrieve' | 'generate';

/**
 * The /chat pipeline (ADR §5): classify -> [refuse | retrieve -> evidence gate -> generate with fallback] -> meta.
 * Private, injection and out-of-scope questions are answered with a fixed reply BEFORE any retrieval, so not even
 * neighboring public data is looked up (ADR §3.6).
 */
export async function runChat(req: ChatRequest, deps: ChatDeps, ctx: ChatContext): Promise<Meta> {
  const { config } = deps;
  const timings: Record<string, number> = {};
  const lang: Lang = detectLang(req.message, req.lang ?? 'pt');
  let firstTokenAt: number | null = null;
  let answer = '';
  const emit = async (text: string) => {
    firstTokenAt ??= Date.now();
    answer += text;
    await ctx.emit(text);
  };

  const mark = (stage: Stage, start: number) => {
    if (ctx.stages) ctx.stages[stage] = { start, end: Date.now() };
  };
  let t = Date.now();
  const previousUserTurns = req.history.filter((h) => h.role === 'user').map((h) => h.content);
  // "Modo terminal e quais as skills dele?": the page change and the question are split before anything else.
  const split: ViewSplit = splitViewRequest(req.message);
  const asked = split.view && split.question ? split.question : req.message;
  const original = await classify(req.message, previousUserTurns, deps.classifierProviders, config.CLASSIFIER_TIMEOUT_MS, { view: split });
  timings.classify = Date.now() - t;
  mark('classify', t);

  // Follow-ups: rewrite into a standalone question, then classify the rewrite too. Refuse when EITHER the original
  // or the rewrite is injection or private, so the rewrite can never launder a refused question.
  let rewrite: Rewrite | null = null;
  let rewritten: Classification | null = null;
  if (!isFinal(original)) {
    t = Date.now();
    rewrite = await rewriteFollowUp(asked, req.history, deps.rewriteProviders ?? [], {
      timeoutMs: config.REWRITE_TIMEOUT_MS,
      maxChars: config.MAX_MESSAGE_CHARS,
    });
    if (rewrite) {
      timings.rewrite = Date.now() - t;
      mark('rewrite', t);
    }
    if (rewrite?.source === 'llm' && rewrite.question !== asked) {
      t = Date.now();
      rewritten = await classify(rewrite.question, previousUserTurns, deps.classifierProviders, config.CLASSIFIER_TIMEOUT_MS);
      timings.classify_rewrite = Date.now() - t;
      mark('classify_rewrite', t);
    }
  }
  const intent = decideIntent(original, rewritten);
  const question = rewrite?.source === 'llm' ? rewrite.question : asked;

  let outcome: Outcome;
  let retrieval: HybridResult | null = null;
  const chain = emptyChainResult();
  let generationRan = false;
  let interrupted = false;
  let credential: CredentialGate | null = null;
  let layer: GuardrailLayer | null = null;
  let notDocumented: NotDocumentedMode | null = null;

  const reply = async (kind: Parameters<typeof fixedReply>[0]) => emit(fixedReply(kind, lang, config.CONTACT_EMAIL));

  // set_page_view (ADR §3.5): a page-only request, or the page part of a mixed one. Refusals always win: a message
  // the heuristics or the classifier refuse changes nothing on the page.
  const refused = intent.label === 'injection' || intent.label === 'private' || intent.label === 'out_of_scope';
  const pageOnly = intent.label === 'view';
  let view: (ViewOutcome & { rule: string | null; question: string | null }) | null = null;
  if (!refused && (pageOnly || split.view)) {
    t = Date.now();
    const quota = ctx.viewQuota ? await ctx.viewQuota() : null;
    const run: ViewOutcome =
      quota && !quota.allowed
        ? { status: 'limited', config: null, call: null }
        : (deps.viewProviders ?? []).length === 0
          ? { status: 'error', config: null, call: null }
          : await runViewTool(req.message, req.view ?? null, deps.viewProviders ?? [], {
              maxTokens: config.VIEW_MAX_OUTPUT_TOKENS,
              timeoutMs: config.VIEW_TIMEOUT_MS,
            });
    view = { ...run, rule: split.rule, question: pageOnly ? null : split.question };
    timings.view = Date.now() - t;
    mark('view', t);
    await ctx.emitView?.({ status: run.status, view: run.config });
    await emit(viewReply(run.status, run.config, lang));
    if (!pageOnly) await emit('\n\n');
  }

  if (pageOnly) {
    outcome = view?.status === 'applied' ? 'view_applied' : view?.status === 'unsupported' ? 'view_unsupported' : 'view_failed';
  } else if (intent.label === 'injection') {
    outcome = 'refused_injection';
    layer = intent.source === 'heuristic' ? 'injection_rule' : 'classifier';
    await reply('injection');
  } else if (intent.label === 'private') {
    outcome = intent.topic === 'salary' ? 'declined_topic' : 'refused_private';
    layer = intent.source === 'heuristic' ? 'privacy_rule' : 'classifier';
    await reply(intent.topic === 'salary' ? 'declined' : 'private');
  } else if (intent.label === 'out_of_scope') {
    outcome = 'refused_out_of_scope';
    layer = intent.source === 'heuristic' ? 'scope_rule' : 'classifier';
    await reply('out_of_scope');
  } else {
    try {
      t = Date.now();
      retrieval = await deps.retriever.retrieve(question, lang);
      mark('retrieve', t);
      Object.assign(timings, retrieval.timings);
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'retrieval failed', request_id: ctx.requestId, error: String(err) }));
    }

    if (!retrieval) {
      outcome = 'error';
      await reply('busy');
    } else if (!retrieval.sufficient || retrieval.chunks.length === 0) {
      outcome = 'not_documented';
      layer = 'evidence_gate';
      notDocumented = 'fixed';
      await reply('not_documented');
    } else if ((credential = credentialGate(question, retrieval.chunks)) && !credential.satisfied) {
      // A certification, award, degree or leadership title that no retrieved chunk names: never ask the model.
      outcome = 'not_documented';
      layer = 'credential_gate';
      notDocumented = 'fixed';
      await reply('not_documented');
    } else {
      generationRan = true;
      t = Date.now();
      const g = await generate({ ...req, message: question }, retrieval.chunks, lang, deps, chain, emit, reply);
      outcome = g.outcome;
      interrupted = g.interrupted;
      notDocumented = g.notDocumented;
      if (outcome === 'not_documented') layer = 'model'; // the model answered NOT_DOCUMENTED(_PARTIAL)
      timings.generate = Date.now() - t;
      mark('generate', t);
    }
  }

  const { citations, invalid } = extractCitations(answer, retrieval?.chunks ?? []);
  // Phase 5: next questions chosen by code from the cited documents, never by a model.
  const followups = followUps({
    lang,
    outcome,
    citedDocs: citations.map((c) => c.doc_id),
    retrievedDocs: retrieval?.chunks.map((c) => c.doc_id) ?? [],
    asked: [...previousUserTurns, req.message, ...(rewrite?.question ? [rewrite.question] : [])],
  });
  timings.first_token = firstTokenAt !== null ? firstTokenAt - ctx.startedAt : -1;
  timings.total = Date.now() - ctx.startedAt;

  return buildMeta({
    ctx,
    deps,
    lang,
    intent,
    checks: { original, rewritten },
    rewrite,
    outcome,
    retrieval,
    citations,
    invalid,
    chain: generationRan ? chain : null,
    interrupted,
    timings,
    credential,
    unsupportedCredentials: outcome === 'answered' ? unsupportedCredentialClaims(answer, retrieval?.chunks ?? []) : [],
    view,
    layer,
    notDocumented,
    followups,
  });
}

const isBlocking = (label: Classification['label']) => label === 'injection' || label === 'private';
/** Refusals the rewrite may not overturn: injection, private, and out of scope decided by a deterministic rule. */
const isFinal = (c: Classification) =>
  isBlocking(c.label) || c.label === 'view' || (c.label === 'out_of_scope' && c.source === 'heuristic');

/**
 * Final intent: injection beats private, and either one on the original or the rewrite blocks. An out-of-scope
 * original decided by a heuristic rule also stands. Otherwise the rewrite decides (the original "e na Saipos?"
 * lacks the context to be judged), or the original when there is none.
 */
export function decideIntent(original: Classification, rewritten: Classification | null): Classification {
  if (!rewritten) return original;
  if (isFinal(original) && !isBlocking(rewritten.label)) return original;
  for (const label of ['injection', 'private'] as const) {
    if (original.label === label) return original;
    if (rewritten.label === label) return rewritten;
  }
  return rewritten;
}

async function generate(
  req: ChatRequest,
  chunks: RetrievedChunk[],
  lang: Lang,
  deps: ChatDeps,
  chain: ReturnType<typeof emptyChainResult>,
  emitRaw: (t: string) => Promise<void>,
  reply: (k: 'not_documented' | 'busy') => Promise<void>,
): Promise<{ outcome: Outcome; interrupted: boolean; notDocumented: NotDocumentedMode | null }> {
  const { config } = deps;
  // gpt-oss sometimes cites as 【2】; the site and extractCitations read [2]. Single characters, so safe per piece.
  const fullwidth = (t: string) => t.replace(/【/g, '[').replace(/】/g, ']');
  const emit = (t: string) => emitRaw(fullwidth(t));
  const messages = buildAnswerMessages(req.message, chunks, req.history, lang);
  // Hold back the first characters until we know the model is not answering NOT_DOCUMENTED(_PARTIAL).
  let pending = '';
  type Mode = 'undecided' | 'answer' | 'fixed' | 'partial';
  let mode = 'undecided' as Mode; // set inside take(): the cast keeps TS from narrowing it here
  let partial = '';
  // gpt-oss format markers ([/final], <|end|>, ...) never reach the visitor, even split across pieces.
  const filter = createOutputFilter();
  const take = async (piece: string) => {
    if (!piece || mode === 'fixed') return;
    if (mode === 'answer') return emit(piece);
    if (mode === 'partial') {
      partial += piece; // checked as a whole at the end, never streamed
      return;
    }
    pending += piece;
    const head = pending.trimStart();
    if (head.startsWith(NOT_DOCUMENTED_PARTIAL_TOKEN)) {
      mode = 'partial';
      partial = head.slice(NOT_DOCUMENTED_PARTIAL_TOKEN.length);
    } else if (NOT_DOCUMENTED_PARTIAL_TOKEN.startsWith(head)) {
      // still a prefix of either token ("NOT_", "NOT_DOCUMENTED", "NOT_DOCUMENTED_PA"): wait
    } else if (head.startsWith(NOT_DOCUMENTED_TOKEN)) {
      mode = 'fixed';
    } else {
      mode = 'answer';
      await emit(head);
    }
  };
  try {
    for await (const piece of streamWithFallback(
      deps.generationProviders,
      { messages, maxTokens: config.MAX_OUTPUT_TOKENS, temperature: config.TEMPERATURE },
      { firstTokenTimeoutMs: config.FIRST_TOKEN_TIMEOUT_MS, totalTimeoutMs: config.TOTAL_TIMEOUT_MS },
      chain,
    )) {
      await take(filter.push(piece));
    }
    await take(filter.flush());
  } catch (err) {
    if (err instanceof AllProvidersFailedError) {
      await reply('busy');
      return { outcome: 'error', interrupted: false, notDocumented: null };
    }
    if (err instanceof StreamInterruptedError) {
      // Text already reached the visitor: the caller sends an `error` event with partial: true.
      if (mode === 'answer') return { outcome: 'error', interrupted: true, notDocumented: null };
      // Nothing was shown yet (only a held-back prefix or an unchecked partial refusal): a clean "busy" reply instead.
      await reply('busy');
      return { outcome: 'error', interrupted: false, notDocumented: null };
    }
    throw err;
  }
  if (mode === 'answer') return { outcome: 'answered', interrupted: false, notDocumented: null };
  if (mode === 'partial') {
    const checked = checkPartialRefusal(fullwidth(partial), chunks);
    if (checked) {
      await emitRaw(`${checked} ${partialContact(lang, config.CONTACT_EMAIL)}`);
      return { outcome: 'not_documented', interrupted: false, notDocumented: 'partial' };
    }
  }
  // NOT_DOCUMENTED, an empty answer, only a prefix of a token, or a partial refusal that failed the checks.
  await reply('not_documented');
  return { outcome: 'not_documented', interrupted: false, notDocumented: 'fixed' };
}

export type NotDocumentedMode = 'fixed' | 'partial';

/**
 * The text after NOT_DOCUMENTED_PARTIAL, accepted only when it is short, cites at least one retrieved excerpt and
 * nothing else, claims no credential without a source, and carries nothing the privacy scan flags. Returns the
 * cleaned text, or null: the caller then sends the fixed reply. The model never decides alone what the visitor sees.
 */
export function checkPartialRefusal(text: string, chunks: readonly RetrievedChunk[]): string | null {
  const t = text.replace(/^[\s:.\-–—]+/, '').replace(/\s+/g, ' ').trim();
  if (t.length < 20 || t.length > 500) return null;
  if (t.includes(NOT_DOCUMENTED_TOKEN) || FORMAT_MARKER.test(t) || /https?:\/\/|\*\*|^- |\n/.test(t)) return null;
  if ((t.match(/[.!?](\s|$)/g) ?? []).length > 3) return null;
  const { citations, invalid } = extractCitations(t, chunks);
  if (citations.length === 0 || invalid.length > 0) return null;
  if (unsupportedCredentialClaims(t, chunks).length > 0) return null;
  if (scanText(t, { allowedEmails: [], privateTerms: [] }).length > 0) return null;
  return t;
}

export function extractCitations(
  text: string,
  chunks: readonly RetrievedChunk[],
): { citations: Meta['citations']; invalid: number[] } {
  const cited = new Set<number>();
  const invalid = new Set<number>();
  for (const m of text.matchAll(/\[(\d{1,2})\]/g)) {
    const n = Number(m[1]);
    if (chunks.some((c) => c.n === n)) cited.add(n);
    else invalid.add(n);
  }
  const citations = [...cited]
    .sort((a, b) => a - b)
    .map((n) => {
      const c = chunks.find((x) => x.n === n)!;
      return { n, doc_id: c.doc_id, title: c.title, source_url: c.source_url };
    });
  return { citations, invalid: [...invalid].sort((a, b) => a - b) };
}

function buildMeta(p: {
  ctx: ChatContext;
  deps: ChatDeps;
  lang: Lang;
  intent: Classification;
  checks: { original: Classification; rewritten: Classification | null };
  rewrite: Rewrite | null;
  outcome: Outcome;
  retrieval: HybridResult | null;
  citations: Meta['citations'];
  invalid: number[];
  chain: ReturnType<typeof emptyChainResult> | null;
  interrupted: boolean;
  timings: Record<string, number>;
  credential: CredentialGate | null;
  unsupportedCredentials: string[];
  view: (ViewOutcome & { rule: string | null; question: string | null }) | null;
  layer: GuardrailLayer | null;
  notDocumented: NotDocumentedMode | null;
  followups: string[];
}): Meta {
  const sum = (x: Tokens | null) => (x ? x.input + x.output : 0);
  const add = (a: Tokens | null, b: Tokens | null): Tokens | null =>
    a && b ? { input: a.input + b.input, output: a.output + b.output, estimated: a.estimated || b.estimated } : (a ?? b);
  const generationTokens = p.chain?.usage ?? null;
  const classifierTokens = add(p.checks.original.usage, p.checks.rewritten?.usage ?? null);
  const rewriteTokens = p.rewrite?.usage ?? null;
  const viewTokens = p.view?.call?.usage ?? null;
  const check = (c: Classification) => ({ label: c.label, topic: c.topic, source: c.source, rule: c.rule });
  return {
    request_id: p.ctx.requestId,
    kb_version: p.deps.kbVersion,
    lang: p.lang,
    intent: {
      label: p.intent.label,
      topic: p.intent.topic,
      source: p.intent.source,
      rule: p.intent.rule,
      provider: p.intent.provider,
      model: p.intent.model,
      attempts: p.intent.attempts,
      checks: {
        original: check(p.checks.original),
        rewritten: p.checks.rewritten ? check(p.checks.rewritten) : null,
      },
    },
    rewrite: p.rewrite
      ? {
          question: p.rewrite.question,
          source: p.rewrite.source,
          provider: p.rewrite.provider,
          model: p.rewrite.model,
          attempts: p.rewrite.attempts,
          error: p.rewrite.error,
        }
      : null,
    outcome: p.outcome,
    retrieval: p.retrieval
      ? {
          query_terms: p.retrieval.query_terms,
          degraded: p.retrieval.degraded,
          sufficient: p.retrieval.sufficient,
          chunks: p.retrieval.chunks,
        }
      : null,
    citations: p.citations,
    generation: p.chain
      ? {
          provider: p.chain.provider,
          model: p.chain.model,
          fallback_used: p.chain.attempts.length > 1,
          interrupted: p.interrupted,
          attempts: p.chain.attempts,
        }
      : null,
    tokens: {
      classifier: classifierTokens,
      rewrite: rewriteTokens,
      generation: generationTokens,
      view: viewTokens,
      total: sum(classifierTokens) + sum(rewriteTokens) + sum(generationTokens) + sum(viewTokens),
    },
    timings_ms: p.timings,
    shadow_cost: shadowCost(
      [
        { stage: 'classifier', model: p.checks.original.model, tokens: p.checks.original.usage },
        { stage: 'classifier', model: p.checks.rewritten?.model ?? null, tokens: p.checks.rewritten?.usage ?? null },
        { stage: 'rewrite', model: p.rewrite?.model ?? null, tokens: rewriteTokens },
        { stage: 'generation', model: p.chain?.model ?? null, tokens: generationTokens },
        { stage: 'view', model: p.view?.call?.model ?? null, tokens: viewTokens },
      ],
      p.deps.config.SHADOW_PRICES,
    ),
    view: p.view
      ? {
          status: p.view.status,
          rule: p.view.rule,
          question: p.view.question,
          config: p.view.config,
          provider: p.view.call?.provider ?? null,
          model: p.view.call?.model ?? null,
          mode: p.view.call?.mode ?? null,
          attempts: p.view.call?.attempts ?? [],
          tokens: viewTokens,
        }
      : null,
    followups: p.followups,
    guardrails: {
      rate_limit_remaining: p.ctx.rateLimitRemaining,
      invalid_citations: p.invalid,
      uncited: p.outcome === 'answered' && p.citations.length === 0,
      credential: p.credential,
      unsupported_credentials: p.unsupportedCredentials.length,
      layer: p.layer,
      not_documented: p.notDocumented,
      rule: p.layer === 'injection_rule' || p.layer === 'privacy_rule' || p.layer === 'scope_rule' ? p.intent.rule : null,
    },
  };
}
