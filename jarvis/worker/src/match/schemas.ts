import { z } from 'zod';
import { Attempt, ShadowCost, Tokens } from '../schemas.js';

/** Job match mode (POST /match): what the Worker sends. Kept apart from the pipeline so the evals can import it. */

export const MatchStatus = z.enum(['atende', 'parcial', 'nao_atende']);
export type MatchStatus = z.infer<typeof MatchStatus>;

export const MatchRow = z.object({
  id: z.number().int().positive(),
  text: z.string(),
  kind: z.enum(['must', 'nice']),
  status: MatchStatus,
  /** Why the status is what it is. no_evidence and credential never reach the model. */
  reason: z.enum(['model', 'no_evidence', 'no_citation', 'negative_evidence', 'credential', 'model_failed']),
  evidence: z
    .object({ n: z.number().int(), title: z.string(), source_url: z.string(), excerpt: z.string() })
    .nullable(),
});
export type MatchRow = z.infer<typeof MatchRow>;

export const MatchMeta = z.object({
  request_id: z.string(),
  kb_version: z.string().nullable(),
  lang: z.enum(['pt', 'en']),
  outcome: z.enum(['analyzed', 'no_requirements', 'error']),
  counts: z.object({ atende: z.number(), parcial: z.number(), nao_atende: z.number(), total: z.number() }),
  removed: z.object({
    invisible_chars: z.number(),
    hidden_markup: z.number(),
    fake_delimiters: z.number(),
    injection_segments: z.number(),
    private_segments: z.number(),
    /** Requirements the model wrote that are not in the job text, or that read like instructions. */
    ungrounded_requirements: z.number(),
  }),
  extraction: z.object({
    source: z.enum(['llm', 'lexical']),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    mode: z.enum(['tools', 'json']).nullable(),
    attempts: z.array(Attempt),
  }),
  classification: z
    .object({
      provider: z.string().nullable(),
      model: z.string().nullable(),
      mode: z.enum(['tools', 'json']).nullable(),
      attempts: z.array(Attempt),
      /** Verdicts lowered by code: no valid citation, or the cited document only says he has not done it. */
      downgraded: z.number(),
    })
    .nullable(),
  tokens: z.object({ extract: Tokens.nullable(), classify: Tokens.nullable(), total: z.number() }),
  shadow_cost: ShadowCost,
  timings_ms: z.record(z.string(), z.number()),
  guardrails: z.object({ rate_limit_remaining: z.number().nullable(), session_remaining: z.number().nullable() }),
});
export type MatchMeta = z.infer<typeof MatchMeta>;
