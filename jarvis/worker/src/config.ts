import { z } from 'zod';

export const PROVIDER_NAMES = ['groq', 'workers-ai', 'gemini', 'ollama', 'mock'] as const;
export const ProviderName = z.enum(PROVIDER_NAMES);
export type ProviderName = z.infer<typeof ProviderName>;

const csv = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  );
const providers = csv.pipe(z.array(ProviderName));
/** Optional secret: an empty value (e.g. `KEY=` in .dev.vars) counts as unset. */
const secret = (schema: z.ZodString) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());
const posInt = z.coerce.number().int().positive();
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const jsonObject = z
  .string()
  .default('{}')
  .transform((s, ctx) => {
    try {
      const v: unknown = JSON.parse(s || '{}');
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      /* reported below */
    }
    ctx.addIssue({ code: 'custom', message: 'must be a JSON object' });
    return z.NEVER;
  });

/**
 * Every model, limit and threshold comes from wrangler.toml [vars] (or .dev.vars). Nothing here has a default
 * that changes behavior: a missing var is a startup error, so configuration mistakes are loud.
 */
export const ConfigSchema = z.object({
  JARVIS_ENV: z.string().min(1),
  ALLOWED_ORIGINS: csv,
  ALLOW_LOCALHOST: bool,
  CONTACT_EMAIL: z.email(),

  MAX_BODY_BYTES: posInt,
  MAX_MESSAGE_CHARS: posInt,
  MAX_HISTORY_MESSAGES: z.coerce.number().int().min(0),

  RATE_LIMIT_MAX: posInt,
  RATE_LIMIT_WINDOW_SECONDS: posInt,

  // Bot protection (ADR §3.6). "turnstile": first message needs a Turnstile token, then a signed session token.
  HUMAN_VERIFICATION: z.enum(['turnstile', 'off']),
  SESSION_TTL_SECONDS: posInt,
  TURNSTILE_TIMEOUT_MS: posInt,

  EMBEDDINGS_BACKEND: z.enum(['workers-ai', 'mock']),
  EMBEDDING_MODEL: z.string().min(1),
  VECTOR_BACKEND: z.enum(['vectorize', 'memory']),
  RETRIEVAL_CANDIDATES: posInt,
  RETRIEVAL_TOP_K: posInt,
  RRF_K: posInt,
  MIN_VECTOR_SCORE: z.coerce.number().min(-1).max(1),
  MIN_TERM_OVERLAP: z.coerce.number().min(0).max(1),

  CLASSIFIER_PROVIDERS: providers,
  /** Small model that rewrites follow-ups into standalone questions (only when there is history). */
  REWRITE_PROVIDERS: providers,
  GENERATION_PROVIDERS: providers,
  GROQ_BASE_URL: z.url(),
  GROQ_MODEL_SMALL: z.string().min(1),
  GROQ_MODEL_LARGE: z.string().min(1),
  GROQ_LARGE_EXTRA_BODY: jsonObject,
  GROQ_SMALL_EXTRA_BODY: jsonObject,
  WORKERS_AI_MODEL_SMALL: z.string().min(1),
  WORKERS_AI_MODEL_LARGE: z.string().min(1),
  /** Extra fields merged into every Workers AI request (reasoning models need reasoning_effort to leave room for the answer). */
  WORKERS_AI_EXTRA_BODY: jsonObject,
  GEMINI_BASE_URL: z.url(),
  GEMINI_MODEL_SMALL: z.string().min(1),
  GEMINI_MODEL_LARGE: z.string().min(1),
  OLLAMA_BASE_URL: z.url(),
  OLLAMA_MODEL_SMALL: z.string().min(1),
  OLLAMA_MODEL_LARGE: z.string().min(1),

  // Observability (ADR §3.8)
  LANGFUSE_HOST: z.url(),
  /** Fraction of ordinary answers traced; errors, refusals and "not documented" are always traced. */
  LANGFUSE_SAMPLE_RATE: z.coerce.number().min(0).max(1),
  /** USD per 1M tokens by model name: {"model": {"input": 0.33, "output": 0.71}}. */
  SHADOW_PRICES: jsonObject.pipe(z.record(z.string(), z.object({ input: z.number().min(0), output: z.number().min(0) }))),
  /** Cloudflare AI Gateway id for the Workers AI binding calls. Empty = direct. */
  AI_GATEWAY_ID: z.string().default(''),

  // Anonymous visit statistics (ADR §3.10)
  /** A city shows by name in GET /stats only from this many sessions in the period; below it, "other cities". */
  STATS_MIN_CITY_SESSIONS: posInt,
  /** /visit events per IP per minute (in-memory, per isolate). */
  STATS_VISIT_RATE_MAX: posInt,
  /** /stats requests per IP per 10 minutes (in-memory, per isolate), wrong tokens included. */
  STATS_RATE_MAX: posInt,
  /** Local only: geo used when request.cf is empty. Ignored in production. {"country":"BR","regionCode":"SC","city":"..."} */
  STATS_TEST_GEO: jsonObject.pipe(z.object({ country: z.string().optional(), regionCode: z.string().optional(), city: z.string().optional() })),

  // Generative UI (ADR §3.5): set_page_view with tool calling, JSON mode for providers without it.
  /** Providers whose models take `tools` (OpenAI format). The others get JSON mode with the same schema. */
  TOOL_CALLING_PROVIDERS: providers,
  /** Chain for set_page_view (large model). */
  VIEW_PROVIDERS: providers,
  VIEW_MAX_OUTPUT_TOKENS: posInt,
  VIEW_TIMEOUT_MS: posInt,
  /** set_page_view calls per chat session (token in X-Jarvis-Session). Then only the buttons. */
  VIEW_MAX_PER_SESSION: posInt,

  // Job match mode (POST /match)
  /** Longest job description accepted, in characters. */
  MATCH_MAX_CHARS: posInt,
  /** Body limit of /match (the description is longer than a chat message). */
  MATCH_MAX_BODY_BYTES: posInt,
  /** Analyses per chat session. */
  MATCH_MAX_PER_SESSION: posInt,
  MATCH_MAX_REQUIREMENTS: posInt,
  /** Requirement extraction (small model). */
  MATCH_EXTRACT_PROVIDERS: providers,
  MATCH_EXTRACT_MAX_OUTPUT_TOKENS: posInt,
  /** Requirement classification against the evidence (large model). */
  MATCH_PROVIDERS: providers,
  MATCH_MAX_OUTPUT_TOKENS: posInt,
  MATCH_TIMEOUT_MS: posInt,
  /** Chunks per requirement sent to the classifier. */
  MATCH_CHUNKS_PER_REQUIREMENT: posInt,

  MAX_OUTPUT_TOKENS: posInt,
  TEMPERATURE: z.coerce.number().min(0).max(2),
  CLASSIFIER_TIMEOUT_MS: posInt,
  REWRITE_TIMEOUT_MS: posInt,
  FIRST_TOKEN_TIMEOUT_MS: posInt,
  TOTAL_TIMEOUT_MS: posInt,

  // Secrets (wrangler secret put / .dev.vars). Optional: a provider without its key is skipped.
  GROQ_API_KEY: secret(z.string()),
  GEMINI_API_KEY: secret(z.string()),
  IP_HASH_SALT: secret(z.string()),
  /** Lets the eval runner skip the per-IP rate limit (header X-Eval-Token). Unset = no bypass. */
  EVAL_TOKEN: secret(z.string().min(16, 'EVAL_TOKEN must have at least 16 characters')),
  /** Turnstile secret key. Locally, Cloudflare's public dummy key that always passes. */
  TURNSTILE_SECRET: secret(z.string()),
  /** Langfuse Hobby project keys. Without both, nothing is traced and everything else works. */
  LANGFUSE_PUBLIC_KEY: secret(z.string()),
  LANGFUSE_SECRET_KEY: secret(z.string()),
  /** Only for an authenticated AI Gateway (header cf-aig-authorization). */
  AI_GATEWAY_TOKEN: secret(z.string()),
  /** Bearer token of GET /stats (the private panel). Unset = /stats answers 503. */
  STATS_TOKEN: secret(z.string().min(32, 'STATS_TOKEN must have at least 32 characters')),
  /** HMAC key of the session token. */
  SESSION_SECRET: secret(z.string().min(32, 'SESSION_SECRET must have at least 32 characters')),
});

export type Config = z.infer<typeof ConfigSchema>;

const cache = new WeakMap<object, Config>();

/**
 * wrangler.toml keeps most vars inside one object var, SETTINGS, because the Workers Free plan counts at most 64
 * variables per Worker (secrets included) and the flat list had 75. This puts its keys back at the top level, as the
 * strings the schema expects; a top-level var with the same name (a secret, a .dev.vars entry, a test) wins.
 */
export function flattenSettings(env: object): Record<string, unknown> {
  const all = env as Record<string, unknown>;
  const settings = all.SETTINGS;
  if (settings === undefined) return all;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('invalid configuration: SETTINGS must be an object of vars');
  }
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings as Record<string, unknown>)) {
    flat[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  const { SETTINGS: _settings, ...top } = all;
  return { ...flat, ...top };
}

/** Parses the env once per isolate. Throws a readable error listing every bad var. */
export function loadConfig(env: object): Config {
  const hit = cache.get(env);
  if (hit) return hit;
  const parsed = ConfigSchema.safeParse(flattenSettings(env));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`invalid configuration: ${issues}`);
  }
  cache.set(env, parsed.data);
  return parsed.data;
}
