import { normalize } from './text.js';

/**
 * Credentials gate (ADR §3.6, veracity). A recruiter who asks "Does he have any AWS certifications?" gets chunks
 * that mention AWS, so the generic evidence gate passes and only the model decides that none of them names a
 * certification. Real models got it right; the extractive mock did not, and a wrong "yes" about a credential is the
 * worst kind of invented answer. So credentials are decided deterministically:
 *
 * - before generation: a question about a certification, award, degree above the documented ones or a technical
 *   leadership title only reaches the model when a retrieved chunk names that kind of credential;
 * - after generation: a sentence that claims a credential must cite a chunk that names it (reported in the meta and
 *   gated in the evals).
 *
 * Pure code, shared by the Worker and the evals. Patterns run on normalize()d text (lowercase, no accents).
 */
export type CredentialKind = 'certification' | 'award' | 'degree' | 'leadership';

interface Rule {
  kind: CredentialKind;
  /** The question asks about this kind of credential. */
  question: RegExp;
  /** A chunk (or an answer sentence) names this kind of credential. */
  evidence: RegExp;
}

const CERT = /\b(certifica\w*|certificad[oa]s?|certified|certificates?|certifications?)\b/;
const AWARD = /\b(premi\w*|award\w*|prizes?|trofeu|medalh\w*|medals?|honou?rs?|venceu (um|o|a) (hackathon|concurso|competicao)|won (a|an|the) (hackathon|competition|contest))\b/;
const DEGREE = /\b(mestrado|mestre em|doutorado|doutor em|phd|ph\.d|master'?s|msc|m\.sc|mba|doctorate|doctoral)\b/;
const LEAD =
  /\b(tech ?lead|technical lead|team lead|lider tecnic\w*|lideranca tecnica|lider de (time|equipe|squad)|engineering manager|gerente de engenharia|head of engineering|cto|vp of engineering|staff engineer|principal engineer|arquitet[oa] de software|software architect|engineering lead)\b/;

const RULES: readonly Rule[] = [
  { kind: 'certification', question: CERT, evidence: CERT },
  { kind: 'award', question: AWARD, evidence: AWARD },
  { kind: 'degree', question: DEGREE, evidence: DEGREE },
  { kind: 'leadership', question: LEAD, evidence: LEAD },
];

/** Kinds of credential a text asks about or claims (deduplicated, in rule order). */
export function credentialKinds(text: string): CredentialKind[] {
  const t = normalize(text);
  return RULES.filter((r) => r.question.test(t)).map((r) => r.kind);
}

function evidenceFor(kind: CredentialKind): RegExp {
  return RULES.find((r) => r.kind === kind)!.evidence;
}

export interface CredentialGate {
  kinds: CredentialKind[];
  /** Every asked kind is named by at least one chunk. */
  satisfied: boolean;
}

/** Null when the question is not about a credential. */
export function credentialGate(question: string, chunks: ReadonlyArray<{ text: string; heading?: string }>): CredentialGate | null {
  const kinds = credentialKinds(question);
  if (kinds.length === 0) return null;
  const texts = chunks.map((c) => normalize(`${c.heading ?? ''} ${c.text}`));
  const satisfied = kinds.every((k) => texts.some((t) => evidenceFor(k).test(t)));
  return { kinds, satisfied };
}

/**
 * Sentences of an answer that claim a credential without citing a chunk that names it. A negative sentence ("he has
 * no certification") is fine without a citation: it claims nothing.
 */
export function unsupportedCredentialClaims(
  answer: string,
  chunks: ReadonlyArray<{ n: number; text: string; heading?: string }>,
): string[] {
  const out: string[] = [];
  for (const sentence of answer.split(/(?<=[.!?])\s+/)) {
    const kinds = credentialKinds(sentence);
    if (kinds.length === 0) continue;
    const norm = normalize(sentence);
    if (/\b(nao (tem|possui|ha|consta|esta documentad|trabalhou|atuou|teve|foi)|nunca (trabalhou|atuou|teve|foi)|sem (nenhuma |qualquer )?certifica|no (certification|award|degree)|not documented|isn'?t documented|does not have|doesn'?t have|has no|has not (worked|held|been)|hasn'?t (worked|held|been)|has never (worked|held|been)|nenhum[a]?)\b/.test(norm)) continue;
    const cited = [...sentence.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1]));
    const ok = kinds.every((k) =>
      cited.some((n) => {
        const c = chunks.find((x) => x.n === n);
        return c ? evidenceFor(k).test(normalize(`${c.heading ?? ''} ${c.text}`)) : false;
      }),
    );
    if (!ok) out.push(sentence.trim().slice(0, 200));
  }
  return out;
}
