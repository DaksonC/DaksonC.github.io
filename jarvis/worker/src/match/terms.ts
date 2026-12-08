import { normalize } from '../../../shared/text.js';
import { VIEW_IDS } from '../../../shared/view.js';

/**
 * Key-term gate of the job match mode (ADR §3.6). A requirement like "Production experience with Rust" retrieves
 * chunks about production experience, and a lexical or careless classifier can then say "atende" with a sentence
 * that never mentions Rust. When a requirement names technologies and none of them appears in any of the documents
 * retrieved for it, the verdict is fixed at "nao_atende" (no evidence) before any model call.
 *
 * Conservative on purpose: only tech-shaped words count (camel case, acronyms, ".", "#", "+" or digits, the site's
 * skills and a short list of technology names), so "Formação em Ciência da Computação" is left to the model, and a
 * requirement passes when any one of its terms is found ("Node.js e APIs REST" passes on Node.js).
 */

/** Technology names shaped like ordinary words, which the shape rules below cannot tell apart from them. */
const TECH_WORDS = new Set(
  [
    'rust', 'kotlin', 'scala', 'flutter', 'terraform', 'spark', 'elixir', 'erlang', 'java', 'ruby', 'rails', 'php',
    'swift', 'haskell', 'clojure', 'dart', 'vue', 'svelte', 'django', 'flask', 'fastapi', 'spring', 'laravel',
    'hadoop', 'airflow', 'snowflake', 'databricks', 'bigquery', 'gcp', 'ansible', 'pulumi', 'jenkins', 'elasticsearch',
    'mongodb', 'cassandra', 'dynamodb', 'postgres', 'postgresql', 'mysql', 'oracle', 'sap', 'salesforce', 'unity',
    'solidity', 'kubernetes', 'docker', 'kafka', 'redis', 'rabbitmq', 'python', 'golang', 'typescript', 'javascript',
    'graphql', 'grpc', 'nestjs', 'express', 'prisma', 'pytorch', 'tensorflow', 'langgraph', 'llamaindex', 'pinecone',
    'weaviate', 'qdrant', 'cobol', 'delphi', 'perl', 'lua', 'zig', 'ocaml', 'fortran', 'matlab', 'tableau', 'powerbi',
    'figma', 'shopify', 'wordpress', 'magento', 'xamarin', 'ionic', 'cypress', 'playwright', 'selenium', 'jest',
  ],
);

/** Words that look tech-shaped but say nothing about a technology. */
const GENERIC = new Set(['ai', 'ia', 'it', 'ti', 'ok', 'etc', 'ex', 'eg', 'ie', 'pt', 'en', 'br', 'us', 'uk', 'eu', 'pj', 'clt', 'ceo', 'cto', 'hr', 'rh']);

/** Synonyms a document may use instead ("SQL" is met by "PostgreSQL"). */
const VARIANTS: Record<string, string[]> = {
  sql: ['sql', 'postgres', 'mysql'],
  golang: ['golang', 'go'],
  k8s: ['k8s', 'kubernetes'],
  js: ['javascript', 'node'],
  ts: ['typescript'],
  llm: ['llm', 'language model', 'modelos de linguagem', 'gpt', 'openai'],
  llms: ['llm', 'language model', 'modelos de linguagem', 'gpt', 'openai'],
  apis: ['api'],
};

/** The tech terms a requirement names, each as the variants a document may use (normalized). */
export function keyTerms(requirement: string): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  const add = (key: string, variants: string[]) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push(variants);
  };
  const lower = normalize(requirement);
  for (const s of VIEW_IDS.skills) {
    const aliases = s.aliases.map((a) => normalize(a));
    if (aliases.some((a) => wordIn(lower, a))) add(s.id, aliases);
  }
  for (const m of requirement.matchAll(/[\p{L}\p{N}][\p{L}\p{N}.#+-]*/gu)) {
    const tok = m[0].replace(/[.-]+$/, '');
    const n = normalize(tok);
    if (n.length < 2 || GENERIC.has(n) || seen.has(n)) continue;
    const shaped =
      /\p{Lu}/u.test(tok.slice(1)) || // LangChain, OpenAI, AWS, RAG, APIs
      /[.#+]|\d/.test(tok) || // Node.js, C#, C++, S3
      TECH_WORDS.has(n);
    if (!shaped) continue;
    // Skills were added above with all their aliases ("Node.js" is nodejs).
    if (VIEW_IDS.skills.some((s) => s.aliases.some((a) => normalize(a) === n))) continue;
    add(n, VARIANTS[n] ?? [n]);
  }
  return out;
}

function wordIn(text: string, term: string): boolean {
  const t = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${t}($|[^\\p{L}\\p{N}])`, 'u').test(text);
}

/** A variant is found as a whole word when short (go, c#), as a substring otherwise (sql in postgresql). */
function found(text: string, variant: string): boolean {
  return variant.length <= 3 ? wordIn(text, variant) : text.includes(variant);
}

/**
 * null when the gate does not apply (no tech terms); otherwise whether any term appears in any of the texts.
 */
export function keyTermGate(requirement: string, texts: readonly string[]): { terms: string[]; satisfied: boolean } | null {
  const terms = keyTerms(requirement);
  if (!terms.length) return null;
  const docs = texts.map((t) => normalize(t));
  const satisfied = terms.some((variants) => variants.some((v) => docs.some((d) => found(d, v))));
  return { terms: terms.map((v) => v[0]!), satisfied };
}
