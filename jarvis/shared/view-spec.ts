/**
 * Hand-maintained part of the page-view schema (ADR §3.5). The IDs of sections, skills and experiences are NOT here:
 * scripts/build-view.ts extracts them from index.html, pt/index.html and knowledge/, and writes shared/view-ids.json
 * plus the data block of assets/js/view-core.js. Change a theme or layout here, then run `npm run build:view`.
 */
export const THEMES = ['classico', 'terminal', 'minimalista', 'alto-contraste', 'escuro', 'claro', 'holograma'] as const;
export const LAYOUTS = ['pagina-unica', 'timeline', 'cards', 'curriculo-compacto'] as const;
export const LANGS = ['pt', 'en'] as const;

export const DEFAULT_THEME = 'classico';
export const DEFAULT_LAYOUT = 'pagina-unica';

export const VIEW_LIMITS = {
  /** Skills plus experiences highlighted at once. */
  maxHighlight: 12,
  /** Longest accepted ?view= value, in characters. */
  maxEncoded: 600,
} as const;

/**
 * Other names a skill goes by, used to map free text (a job requirement, "só backend em Go") to skill IDs.
 * Matched as whole words on normalized text. The label from the HTML is always included.
 */
export const SKILL_ALIASES: Readonly<Record<string, readonly string[]>> = {
  go: ['go', 'golang'],
  python: ['python'],
  nodejs: ['node.js', 'nodejs', 'node'],
  openai: ['openai', 'gpt'],
  langchain: ['langchain'],
  rag: ['rag', 'retrieval-augmented generation', 'retrieval augmented generation'],
  agents: ['agents', 'agentes', 'ai agents', 'agentes de ia', 'tool calling'],
  aws: ['aws', 'amazon web services'],
  azure: ['azure'],
  redis: ['redis'],
  kafka: ['kafka'],
  rabbitmq: ['rabbitmq'],
  docker: ['docker'],
  kubernetes: ['kubernetes', 'k8s'],
  react: ['react', 'react.js', 'reactjs'],
  nextjs: ['next.js', 'nextjs'],
  angular: ['angular'],
};
