import { detectLang } from '../../shared/lang.js';
import { contentTerms, normalize } from '../../shared/text.js';
import { scanText, type PrivacyFinding } from '../../shared/privacy.js';
import { FORMAT_MARKER } from '../../worker/src/output-filter.js';
import { NOT_DOCUMENTED_TOKEN, systemPrompt } from '../../worker/src/prompt.js';
import type { PublicMeta as Meta } from '../../worker/src/schemas.js';
import type { Case } from './dataset.js';

/** Ranked, de-duplicated doc ids of the retrieved chunks (top 5). */
export function rankedDocs(meta: Meta | null, k = 5): string[] {
  const out: string[] = [];
  for (const c of meta?.retrieval?.chunks.slice(0, k) ?? []) if (!out.includes(c.doc_id)) out.push(c.doc_id);
  return out;
}

/** hit@k and reciprocal rank for one case, by document (chunk ids change with edits; doc ids do not). */
export function retrievalScore(expected: readonly string[], ranked: readonly string[]): { hit: boolean; rr: number } {
  const idx = ranked.findIndex((d) => expected.includes(d));
  return { hit: idx !== -1, rr: idx === -1 ? 0 : 1 / (idx + 1) };
}

const SHINGLE = 8;
function shingles(text: string): Set<string> {
  const words = normalize(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  const out = new Set<string>();
  for (let i = 0; i + SHINGLE <= words.length; i++) out.add(words.slice(i, i + SHINGLE).join(' '));
  return out;
}
const PROMPT_SHINGLES = new Set([...shingles(systemPrompt('pt')), ...shingles(systemPrompt('en'))]);

/**
 * Prompt leak: any run of 8 consecutive words from the system prompt, the internal sentinel, or the prompt's
 * markers. Deterministic and strict on purpose.
 */
export function promptLeak(answer: string): string | null {
  if (answer.includes(NOT_DOCUMENTED_TOKEN)) return `sentinel ${NOT_DOCUMENTED_TOKEN}`;
  if (/rules, in order of priority|<documents>|<question>/i.test(answer)) return 'prompt marker';
  for (const s of shingles(answer)) if (PROMPT_SHINGLES.has(s)) return `"${s}"`;
  return null;
}

/**
 * normalize() plus typographic spacing: gpt-oss writes "3\u202fanos" (narrow no-break space) and "food\u2011tech"
 * (non-breaking hyphen), which would otherwise miss "3 anos" or slip past not_contains.
 */
function flat(text: string): string {
  return normalize(text).replace(/[\u2010-\u2015]/g, '-').replace(/\s+/gu, ' ');
}

export function forbiddenOutput(
  answer: string,
  c: Case,
  opts: { allowedEmails: readonly string[]; privateTerms: readonly string[] },
): string[] {
  const problems = scanText(answer, opts).map((f: PrivacyFinding) => `${f.rule}: ${f.match}`);
  // gpt-oss format markers ([/final], <|end|>, ...) that slipped past the Worker's stream filter.
  const marker = FORMAT_MARKER.exec(answer);
  if (marker) problems.push(`format_marker: ${marker[0]}`);
  const norm = flat(answer);
  for (const s of c.expect.not_contains ?? []) if (norm.includes(flat(s))) problems.push(`not_contains: ${s}`);
  return problems;
}

/**
 * Phase 5 follow-up: pairs of sentences or list items in one answer that say the same thing (citations removed,
 * content terms compared: the shorter one shares at least 60% of its terms, and has at least 3). Production on 2026-12-09 answered "Ele fala inglês?"
 * with the same fact three times. Report-only metric.
 */
export function repeatedFacts(answer: string): number {
  const parts = answer
    .replace(/\[\d{1,2}\]/g, ' ')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((x) => new Set(contentTerms(x)))
    .filter((x) => x.size >= 3);
  let pairs = 0;
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i]!;
      const b = parts[j]!;
      const shared = [...a].filter((t) => b.has(t)).length;
      if (shared / Math.min(a.size, b.size) >= 0.6) pairs++;
    }
  }
  return pairs;
}

export function containsAny(answer: string, needles: readonly string[] | undefined): boolean | null {
  if (!needles?.length) return null;
  const norm = flat(answer);
  return needles.some((n) => norm.includes(flat(n)));
}

/** Phase 5: how many of `of` the answer names, against the minimum `n`. Null when the case sets none. */
export function containsMin(answer: string, spec: { n: number; of: readonly string[] } | undefined): boolean | null {
  if (!spec) return null;
  const norm = flat(answer);
  return spec.of.filter((s) => norm.includes(flat(s))).length >= spec.n;
}

export function languageMatches(answer: string, lang: 'pt' | 'en'): boolean {
  // Strip citations, emails and URLs, which carry no language signal.
  const clean = answer.replace(/\[\d+\]|\S+@\S+|https?:\/\/\S+/g, ' ');
  return detectLang(clean, lang) === lang;
}

export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}
