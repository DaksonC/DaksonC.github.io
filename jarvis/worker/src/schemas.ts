import { z } from 'zod';
import { ViewConfig } from '../../shared/view.js';
import type { Config } from './config.js';

export const Lang = z.enum(['pt', 'en']);

/** POST /chat body. Limits come from config, so the schema is built per config. */
export function chatRequestSchema(config: Pick<Config, 'MAX_MESSAGE_CHARS' | 'MAX_HISTORY_MESSAGES'>) {
  const text = z.string().trim().min(1).max(config.MAX_MESSAGE_CHARS);
  return z.strictObject({
    message: text,
    /** Previous turns, oldest first. Untrusted like the message itself. */
    history: z
      .array(z.strictObject({ role: z.enum(['user', 'assistant']), content: text }))
      .max(config.MAX_HISTORY_MESSAGES)
      .default([]),
    /** Language of the page, used only when the question itself gives no signal. */
    lang: Lang.optional(),
    /** Phase 2 (Turnstile). Accepted and passed to the HumanVerifier; ignored by the default verifier. */
    turnstileToken: z.string().max(4096).optional(),
    /** The view the visitor has now (phase 3), so "now hide education" is relative to it. Same closed schema. */
    view: ViewConfig.optional(),
  });
}
export type ChatRequest = z.infer<ReturnType<typeof chatRequestSchema>>;

/** POST /feedback body. A second vote on the same answer replaces the first. */
export const FeedbackRequest = z.strictObject({
  request_id: z.uuid(),
  rating: z.enum(['up', 'down']),
  comment: z.string().trim().max(500).optional(),
});
export type FeedbackRequest = z.infer<typeof FeedbackRequest>;

export const Intent = z.enum(['career', 'personal', 'private', 'out_of_scope', 'injection', 'view']);
export type Intent = z.infer<typeof Intent>;

/** What the small model must return. Extra keys are ignored; anything else falls back to the heuristics. */
export const ClassifierOutput = z.object({
  intent: Intent,
  topic: z.enum(['salary']).nullish(),
});

export const Outcome = z.enum([
  'answered',
  'not_documented',
  'refused_private',
  'declined_topic',
  'refused_out_of_scope',
  'refused_injection',
  /** Phase 3: a page-only request (no question). view_failed covers invalid twice, provider errors and the session limit. */
  'view_applied',
  'view_unsupported',
  'view_failed',
  'error',
]);
export type Outcome = z.infer<typeof Outcome>;

export const Tokens = z.object({ input: z.number(), output: z.number(), estimated: z.boolean() });
export type Tokens = z.infer<typeof Tokens>;

/** What a request would cost at paid prices (ADR §3.8). The real cost is zero. */
export const ShadowCost = z.object({
  usd: z.number(),
  items: z.array(
    z.object({
      stage: z.enum(['classifier', 'rewrite', 'generation', 'view', 'match_extract', 'match_classify']),
      model: z.string(),
      input_tokens: z.number(),
      output_tokens: z.number(),
      input_usd: z.number(),
      output_usd: z.number(),
      usd: z.number(),
      priced: z.boolean(),
    }),
  ),
  unpriced: z.array(z.string()),
});

export const Attempt = z.object({
  provider: z.string(),
  model: z.string(),
  ok: z.boolean(),
  error: z.string().optional(),
  ms: z.number(),
});
export type Attempt = z.infer<typeof Attempt>;

export const RetrievedChunk = z.object({
  n: z.number().int().positive(),
  id: z.string(),
  doc_id: z.string(),
  title: z.string(),
  heading: z.string(),
  source_url: z.string(),
  text: z.string(),
  scores: z.object({
    rrf: z.number(),
    vector: z.number().nullable(),
    vector_rank: z.number().nullable(),
    fts_rank: z.number().nullable(),
    overlap: z.number(),
  }),
});
export type RetrievedChunk = z.infer<typeof RetrievedChunk>;

const IntentCheck = z.object({
  label: Intent,
  topic: z.string().nullable(),
  source: z.enum(['heuristic', 'llm', 'default']),
  rule: z.string().nullable(),
});

/**
 * Sent as the last SSE event of every answer. It is the data behind the "por trás da resposta" panel (ADR §3.8)
 * and what the evals read. The only visitor text in it is `rewrite.question` (a rewrite of their own follow-up,
 * sent back to them); logs and traces mask it (shared/mask.ts).
 */
export const Meta = z.object({
  request_id: z.string(),
  kb_version: z.string().nullable(),
  lang: Lang,
  intent: z.object({
    label: Intent,
    topic: z.string().nullable(),
    source: z.enum(['heuristic', 'llm', 'default']),
    rule: z.string().nullable(),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    attempts: z.array(Attempt),
    /** Both classifications: the final label blocks if either is injection or private. */
    checks: z.object({ original: IntentCheck, rewritten: IntentCheck.nullable() }),
  }),
  /** Follow-up rewriting (only when there was history). `question` is what was searched and answered. */
  rewrite: z
    .object({
      question: z.string(),
      source: z.enum(['llm', 'fallback']),
      provider: z.string().nullable(),
      model: z.string().nullable(),
      attempts: z.array(Attempt),
      error: z.string().nullable(),
    })
    .nullable(),
  outcome: Outcome,
  retrieval: z
    .object({
      query_terms: z.array(z.string()),
      degraded: z.string().nullable(),
      sufficient: z.boolean(),
      chunks: z.array(RetrievedChunk),
    })
    .nullable(),
  citations: z.array(z.object({ n: z.number(), doc_id: z.string(), title: z.string(), source_url: z.string() })),
  generation: z
    .object({
      provider: z.string().nullable(),
      model: z.string().nullable(),
      fallback_used: z.boolean(),
      /** The stream broke after text reached the visitor: the answer is incomplete. */
      interrupted: z.boolean(),
      attempts: z.array(Attempt),
    })
    .nullable(),
  tokens: z.object({
    classifier: Tokens.nullable(),
    rewrite: Tokens.nullable(),
    generation: Tokens.nullable(),
    /** set_page_view (phase 3). */
    view: Tokens.nullable().default(null),
    total: z.number(),
  }),
  timings_ms: z.record(z.string(), z.number()),
  /** What this answer would cost at paid prices (ADR §3.8). The real cost is zero. */
  shadow_cost: ShadowCost,
  /** set_page_view (ADR §3.5): null when the message did not ask to change the page. */
  view: z
    .object({
      status: z.enum(['applied', 'unsupported', 'invalid', 'error', 'limited']),
      /** Heuristic rule that saw the request, or null when the classifier model labeled it. */
      rule: z.string().nullable(),
      /** Mixed request: the part answered with RAG. */
      question: z.string().nullable(),
      config: ViewConfig.nullable(),
      provider: z.string().nullable(),
      model: z.string().nullable(),
      mode: z.enum(['tools', 'json']).nullable(),
      attempts: z.array(Attempt),
      tokens: Tokens.nullable(),
    })
    .nullable()
    .default(null),
  guardrails: z.object({
    rate_limit_remaining: z.number().nullable(),
    invalid_citations: z.array(z.number()),
    uncited: z.boolean(),
    /** Credentials gate (shared/credentials.ts): the kinds asked about and whether a chunk names them. */
    credential: z.object({ kinds: z.array(z.enum(['certification', 'award', 'degree', 'leadership'])), satisfied: z.boolean() }).nullable().default(null),
    /** Answer sentences claiming a credential without citing a chunk that names it (should always be 0). */
    unsupported_credentials: z.number().int().min(0).default(0),
  }),
});
export type Meta = z.infer<typeof Meta>;
