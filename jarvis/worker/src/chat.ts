import { detectLang, type Lang } from '../../shared/lang.js';
import { classify, type Classification } from './classifier.js';
import type { Config } from './config.js';
import { AllProvidersFailedError, emptyChainResult, streamWithFallback, StreamInterruptedError } from './llm/chain.js';
import type { LlmProvider } from './llm/types.js';
import { buildAnswerMessages, fixedReply, NOT_DOCUMENTED_TOKEN } from './prompt.js';
import type { HybridResult, Retriever } from './retrieval/hybrid.js';
import type { ChatRequest, Meta, Outcome, RetrievedChunk, Tokens } from './schemas.js';

export interface ChatDeps {
  config: Config;
  kbVersion: string | null;
  retriever: Retriever;
  classifierProviders: LlmProvider[];
  generationProviders: LlmProvider[];
}

export interface ChatContext {
  requestId: string;
  startedAt: number;
  rateLimitRemaining: number | null;
  /** Sends one piece of answer text to the visitor (an SSE `token` event). */
  emit: (text: string) => Promise<void>;
}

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

  let t = Date.now();
  const previousUserTurns = req.history.filter((h) => h.role === 'user').map((h) => h.content);
  const intent = await classify(req.message, previousUserTurns, deps.classifierProviders, config.CLASSIFIER_TIMEOUT_MS);
  timings.classify = Date.now() - t;

  let outcome: Outcome;
  let retrieval: HybridResult | null = null;
  const chain = emptyChainResult();
  let generationRan = false;

  const reply = async (kind: Parameters<typeof fixedReply>[0]) => emit(fixedReply(kind, lang, config.CONTACT_EMAIL));

  if (intent.label === 'injection') {
    outcome = 'refused_injection';
    await reply('injection');
  } else if (intent.label === 'private') {
    outcome = intent.topic === 'salary' ? 'declined_topic' : 'refused_private';
    await reply(intent.topic === 'salary' ? 'declined' : 'private');
  } else if (intent.label === 'out_of_scope') {
    outcome = 'refused_out_of_scope';
    await reply('out_of_scope');
  } else {
    try {
      retrieval = await deps.retriever.retrieve(req.message, lang);
      Object.assign(timings, retrieval.timings);
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'retrieval failed', request_id: ctx.requestId, error: String(err) }));
    }

    if (!retrieval) {
      outcome = 'error';
      await reply('busy');
    } else if (!retrieval.sufficient || retrieval.chunks.length === 0) {
      outcome = 'not_documented';
      await reply('not_documented');
    } else {
      generationRan = true;
      t = Date.now();
      outcome = await generate(req, retrieval.chunks, lang, deps, chain, emit, reply);
      timings.generate = Date.now() - t;
    }
  }

  const { citations, invalid } = extractCitations(answer, retrieval?.chunks ?? []);
  timings.first_token = firstTokenAt !== null ? firstTokenAt - ctx.startedAt : -1;
  timings.total = Date.now() - ctx.startedAt;

  return buildMeta({
    ctx,
    deps,
    lang,
    intent,
    outcome,
    retrieval,
    citations,
    invalid,
    chain: generationRan ? chain : null,
    timings,
  });
}

async function generate(
  req: ChatRequest,
  chunks: RetrievedChunk[],
  lang: Lang,
  deps: ChatDeps,
  chain: ReturnType<typeof emptyChainResult>,
  emit: (t: string) => Promise<void>,
  reply: (k: 'not_documented' | 'busy') => Promise<void>,
): Promise<Outcome> {
  const { config } = deps;
  const messages = buildAnswerMessages(req.message, chunks, req.history, lang);
  // Hold back the first characters until we know the model is not answering NOT_DOCUMENTED.
  let pending = '';
  let decided = false;
  let notDocumented = false;
  try {
    for await (const piece of streamWithFallback(
      deps.generationProviders,
      { messages, maxTokens: config.MAX_OUTPUT_TOKENS, temperature: config.TEMPERATURE },
      { firstTokenTimeoutMs: config.FIRST_TOKEN_TIMEOUT_MS, totalTimeoutMs: config.TOTAL_TIMEOUT_MS },
      chain,
    )) {
      if (notDocumented) continue;
      if (decided) {
        await emit(piece);
        continue;
      }
      pending += piece;
      const head = pending.trimStart();
      if (head.startsWith(NOT_DOCUMENTED_TOKEN)) notDocumented = true;
      else if (!NOT_DOCUMENTED_TOKEN.startsWith(head)) {
        decided = true;
        await emit(head);
      }
    }
  } catch (err) {
    if (err instanceof AllProvidersFailedError) {
      await reply('busy');
      return 'error';
    }
    if (err instanceof StreamInterruptedError) return 'error';
    throw err;
  }
  if (!decided && !notDocumented) notDocumented = true; // empty or only a prefix of the token
  if (notDocumented) {
    await reply('not_documented');
    return 'not_documented';
  }
  return 'answered';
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
  outcome: Outcome;
  retrieval: HybridResult | null;
  citations: Meta['citations'];
  invalid: number[];
  chain: ReturnType<typeof emptyChainResult> | null;
  timings: Record<string, number>;
}): Meta {
  const sum = (x: Tokens | null) => (x ? x.input + x.output : 0);
  const generationTokens = p.chain?.usage ?? null;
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
    },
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
          attempts: p.chain.attempts,
        }
      : null,
    tokens: {
      classifier: p.intent.usage,
      generation: generationTokens,
      total: sum(p.intent.usage) + sum(generationTokens),
    },
    timings_ms: p.timings,
    guardrails: {
      rate_limit_remaining: p.ctx.rateLimitRemaining,
      invalid_citations: p.invalid,
      uncited: p.outcome === 'answered' && p.citations.length === 0,
    },
  };
}
