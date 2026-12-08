import type { MatchMeta } from './match/schemas.js';
import type { Attempt, ErrorCode, Meta, RetrievedChunk } from './schemas.js';

/** What the browser receives: Meta without the internal chunk ids. */
export type PublicMeta = Omit<Meta, 'retrieval'> & {
  retrieval: (Omit<NonNullable<Meta['retrieval']>, 'chunks'> & { chunks: Array<Omit<RetrievedChunk, 'id'>> }) | null;
};

/**
 * The `meta` SSE event is a public contract (phase 4): everything in it reaches the browser and the "behind this
 * answer" panel. The pipeline builds a richer meta for the private Langfuse trace; this is the only way it leaves
 * the Worker. What changes on the way out:
 *
 * - provider and retrieval errors become a closed list of codes (ErrorCode): a raw message can carry a URL, an
 *   account id, a header or a stack trace;
 * - `retrieval.degraded` becomes `vector_unavailable` / `fts_unavailable`, without the underlying error;
 * - the internal chunk id (`retrieval.chunks[].id`) is dropped: doc_id, title, heading and link are enough.
 *
 * Nothing else is removed: the rest is either the visitor's own data (their rewritten question) or public facts
 * (knowledge base excerpts, model names, counts, timings). Never in meta, by construction: the system prompt, the
 * classifier patterns (only rule names), PRIVATE_TERMS, the IP or its salt, and the session id.
 */

const RULES: Array<[ErrorCode, RegExp]> = [
  ['timeout', /time(d)?[\s_-]?out/i],
  ['rate_limited', /\b429\b|rate[\s_-]?limit|too many requests|quota/i],
  ['unauthorized', /\b40[13]\b|unauthori[sz]ed|forbidden|api[\s_-]?key|authentication/i],
  ['http_5xx', /\b5\d\d\b/],
  ['http_4xx', /\b4\d\d\b/],
  ['aborted', /abort/i],
  ['empty_response', /empty/i],
  ['invalid_output', /^invalid|not valid json|no tool call|expected a stream/i],
  ['not_configured', /no provider|none configured/i],
  ['network', /fetch failed|network|econn|connection|socket|dns/i],
];

/** A raw error message as one public code. */
export function errorCode(raw: string | null | undefined): ErrorCode | null {
  if (raw === null || raw === undefined || raw === '') return null;
  for (const [code, re] of RULES) if (re.test(raw)) return code;
  return 'error';
}

const publicAttempts = (attempts: readonly Attempt[]): Attempt[] =>
  attempts.map(({ provider, model, ok, ms, error }) => {
    const code = errorCode(error);
    return code ? { provider, model, ok, ms, error: code } : { provider, model, ok, ms };
  });

/** `vector: <error>; fts: <error>` → `vector_unavailable,fts_unavailable`. */
export function degradedCode(raw: string | null): string | null {
  if (!raw) return null;
  const parts: string[] = [];
  if (/\bvector\b/i.test(raw)) parts.push('vector_unavailable');
  if (/\bfts\b/i.test(raw)) parts.push('fts_unavailable');
  return parts.length ? parts.join(',') : 'unavailable';
}

export function publicMeta(meta: Meta): PublicMeta {
  return {
    ...meta,
    intent: { ...meta.intent, attempts: publicAttempts(meta.intent.attempts) },
    rewrite: meta.rewrite ? { ...meta.rewrite, attempts: publicAttempts(meta.rewrite.attempts), error: errorCode(meta.rewrite.error) } : null,
    retrieval: meta.retrieval
      ? {
          ...meta.retrieval,
          degraded: degradedCode(meta.retrieval.degraded),
          chunks: meta.retrieval.chunks.map(({ id: _internal, ...chunk }) => chunk),
        }
      : null,
    generation: meta.generation ? { ...meta.generation, attempts: publicAttempts(meta.generation.attempts) } : null,
    view: meta.view ? { ...meta.view, attempts: publicAttempts(meta.view.attempts) } : null,
  };
}

export function publicMatchMeta(meta: MatchMeta): MatchMeta {
  return {
    ...meta,
    extraction: { ...meta.extraction, attempts: publicAttempts(meta.extraction.attempts) },
    classification: meta.classification ? { ...meta.classification, attempts: publicAttempts(meta.classification.attempts) } : null,
  };
}
