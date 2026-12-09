import MAP from './followups.json' with { type: 'json' };
import type { Lang } from './lang.js';
import { normalize } from './text.js';

/**
 * Follow-up suggestions under an answer (phase 5). Pure code over the versioned map in followups.json: no model call,
 * no visitor text kept. The Worker sends the ranked candidates in meta.followups; the site shows the first ones the
 * visitor has not asked yet in the whole conversation (it remembers more turns than the Worker receives).
 */
export const FOLLOWUP_CANDIDATES = 5;

type LangMap = { by_doc: Record<string, string[]>; fallback: string[] };
const BY_LANG = MAP as unknown as Record<Lang, LangMap>;

/** Case, accents and punctuation do not make a question new: "Ele fala inglês?" = "ele fala ingles". */
export function sameQuestionKey(q: string): string {
  return normalize(q).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export interface FollowUpInput {
  lang: Lang;
  outcome: string;
  /** doc_id of the cited excerpts, in citation order. */
  citedDocs: readonly string[];
  /** doc_id of the retrieved excerpts, in rank order (used when the answer cited few documents). */
  retrievedDocs?: readonly string[];
  /** Questions already asked in this conversation (history user turns, the question, its rewrite). */
  asked: readonly string[];
}

/**
 * Answered: questions about the cited documents first (one per document, round robin), then the retrieved ones,
 * then the general list. A refusal or "not documented": two questions the knowledge base answers. Page changes,
 * job matches and errors: none.
 */
export function followUps(input: FollowUpInput): string[] {
  const map = BY_LANG[input.lang];
  const seen = new Set(input.asked.map(sameQuestionKey));
  const out: string[] = [];
  const add = (q: string | undefined, max: number) => {
    if (!q || out.length >= max) return;
    const key = sameQuestionKey(q);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(q);
  };

  if (input.outcome === 'answered') {
    const docs = [...new Set([...input.citedDocs, ...(input.retrievedDocs ?? [])])].filter((d) => map.by_doc[d]);
    // Round robin over the documents: each turn takes the next question of each one that is still new.
    const queues = docs.map((d) => [...map.by_doc[d]!]);
    while (out.length < FOLLOWUP_CANDIDATES && queues.some((q) => q.length)) {
      for (const q of queues) {
        while (q.length) {
          const before = out.length;
          add(q.shift(), FOLLOWUP_CANDIDATES);
          if (out.length > before) break;
        }
      }
    }
    for (const q of map.fallback) add(q, FOLLOWUP_CANDIDATES);
    return out;
  }
  if (input.outcome === 'not_documented' || /^(refused_|declined_)/.test(input.outcome)) {
    for (const q of map.fallback) add(q, FOLLOWUP_CANDIDATES);
    return out;
  }
  return out;
}
