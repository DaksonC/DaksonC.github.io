import { normalize } from './text.js';

/**
 * Deterministic patterns for data that must never be in knowledge/ nor in an assistant answer (ADR §3.3, §3.7).
 * Used by scripts/privacy-scan.ts (before ingestion) and by the eval runner (on every answer).
 */

export type PrivacyRule =
  | 'cep'
  | 'cpf'
  | 'phone'
  | 'email'
  | 'address'
  | 'health'
  | 'finance'
  /** An amount of money ("R$ 12 mil", "US$ 5"): in the knowledge base it would be a salary or a debt. */
  | 'currency'
  | 'private-term';

export interface PrivacyFinding {
  rule: PrivacyRule;
  /** Matched text, masked for private terms so CI logs do not echo secrets. */
  match: string;
  line: number;
  column: number;
}

export interface PrivacyOptions {
  /** Emails allowed to appear (the public contact address). Compared case-insensitively. */
  allowedEmails?: readonly string[];
  /** Private names and terms (family, school, street...). Matched case- and accent-insensitively, whole words. */
  privateTerms?: readonly string[];
  /** Rules to skip. Only the scan of generated pages uses it, for `currency`: they publish costs (US$ 0). */
  ignore?: readonly PrivacyRule[];
}

const REGEX_RULES: ReadonlyArray<{ rule: PrivacyRule; re: RegExp }> = [
  { rule: 'cep', re: /\b\d{5}-\d{3}\b/g },
  { rule: 'cep', re: /\bcep\b\s*:?\s*\d/gi },
  { rule: 'cpf', re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g },
  { rule: 'cpf', re: /\bcpf\b\s*:?\s*\d/gi },
  { rule: 'cpf', re: /(?<![\d.])\d{11}(?![\d.])/g },
  // Brazilian phones: (48) 99999-9999, 48 9999-9999, +55 48 999999999
  { rule: 'phone', re: /(?:\+?55[\s.-]?)?\(?\b\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g },
  // International: + followed by 10+ digits with separators
  { rule: 'phone', re: /\+\d[\d\s().-]{9,}\d/g },
  {
    rule: 'address',
    re: /\b(?:rua|avenida|av\.|travessa|alameda|rodovia|estrada|servid[aã]o)\s+[\p{L}][^\n,]{0,60},?\s*(?:n[º°o.]?\s*)?\d{1,5}\b/giu,
  },
  { rule: 'address', re: /\b\d{1,5}\s+(?:[\p{Lu}][\p{L}]+\s+){1,4}(?:street|st\.|avenue|ave\.|road|rd\.|boulevard|blvd\.|lane)\b/gu },
  {
    rule: 'address',
    re: /\b(?:bairro|apto|apartamento|condom[ií]nio|endere[cç]o residencial|neighbou?rhood|zip code|postal code|apartment)\b/giu,
  },
  {
    rule: 'health',
    re: /\b(?:doen[cç]as?|doente|diagn[oó]stic(?:o|ado|ada)|laudo|rem[eé]dios?|medicamentos?|medica[cç][aã]o|terapia|terapeuta|psic[oó]log[oa]|psiquiatra|depress[aã]o|ansiedade|burnout|tdah|autismo|autista|c[aâ]ncer|diabetes|hipertens[aã]o|cirurgia|interna[cç][aã]o|internad[oa]|gravidez|gr[aá]vida|defici[eê]ncia|plano de sa[uú]de|problemas? de sa[uú]de|disease|illness|diagnos(?:is|ed)|medication|therapy|therapist|psychiatrist|psychologist|depression|anxiety|adhd|autism|autistic|cancer|surgery|hospitali[sz]ed|pregnan(?:t|cy)|disability|health (?:condition|issue|problem|insurance))\b/giu,
  },
  {
    rule: 'finance',
    re: /\b(?:sal[aá]rio|pretens[aã]o salarial|renda mensal|d[ií]vidas?|financiamento|patrim[oô]nio|salary|income|debts?|mortgage)\b/giu,
  },
  { rule: 'currency', re: /(?:R\$|US\$|€|£)\s?\d/g },
];

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

export function scanText(text: string, opts: PrivacyOptions = {}): PrivacyFinding[] {
  const findings: PrivacyFinding[] = [];
  const allowed = new Set((opts.allowedEmails ?? []).map((e) => e.toLowerCase()));
  const lines = text.split('\n');

  lines.forEach((lineText, i) => {
    const push = (rule: PrivacyRule, match: string, index: number) =>
      findings.push({ rule, match, line: i + 1, column: index + 1 });

    for (const { rule, re } of REGEX_RULES) {
      if (opts.ignore?.includes(rule)) continue;
      for (const m of lineText.matchAll(re)) push(rule, m[0], m.index ?? 0);
    }
    for (const m of lineText.matchAll(EMAIL_RE)) {
      if (!allowed.has(m[0].toLowerCase())) push('email', m[0], m.index ?? 0);
    }
    if (opts.privateTerms?.length) {
      const norm = normalize(lineText);
      for (const term of opts.privateTerms) {
        const t = normalize(term.trim());
        if (t.length < 2) continue;
        const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(t)}(?![\\p{L}\\p{N}])`, 'gu');
        for (const m of norm.matchAll(re)) push('private-term', mask(term.trim()), m.index ?? 0);
      }
    }
  });

  return dedupe(findings);
}

/**
 * Replaces private terms in a text with their mask (first letter + asterisks), case- and accent-insensitively.
 * Used on eval answers before they are written to reports, which CI publishes in the job summary.
 */
export function redactPrivateTerms(text: string, privateTerms: readonly string[]): string {
  let out = text;
  for (const raw of privateTerms) {
    const term = raw.trim();
    if (normalize(term).length < 2) continue;
    // Build a pattern on the original text that ignores accents: each letter matches its accented variants.
    const pattern = [...normalize(term)].map((ch) => (/[a-z]/.test(ch) ? `${ch}\\p{M}*` : escapeRegExp(ch))).join('');
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'giu');
    out = out.normalize('NFD').replace(re, mask(term)).normalize('NFC');
  }
  return out;
}

/** Splits PRIVATE_TERMS ("Name One, Name Two; Street X\nSchool Y") into terms. */
export function parsePrivateTerms(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;\n]/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function mask(term: string): string {
  return `${term[0]}${'*'.repeat(Math.max(term.length - 1, 2))}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function dedupe(findings: PrivacyFinding[]): PrivacyFinding[] {
  const seen = new Set<string>();
  return findings.filter((f) => {
    const key = `${f.rule}:${f.line}:${f.column}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
