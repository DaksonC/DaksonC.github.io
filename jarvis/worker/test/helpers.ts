import { ConfigSchema, type Config } from '../src/config.js';
import type { CompletionRequest, LlmProvider, StreamEvent } from '../src/llm/types.js';

/** Raw vars, same shape as wrangler.toml [env.local.vars]. */
export function testVars(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    JARVIS_ENV: 'test',
    ALLOWED_ORIGINS: 'https://daksonc.github.io',
    ALLOW_LOCALHOST: 'false',
    CONTACT_EMAIL: 'daksonc@gmail.com',
    MAX_BODY_BYTES: '16384',
    MAX_MESSAGE_CHARS: '1000',
    MAX_HISTORY_MESSAGES: '6',
    RATE_LIMIT_MAX: '20',
    RATE_LIMIT_WINDOW_SECONDS: '600',
    HUMAN_VERIFICATION: 'off',
    SESSION_TTL_SECONDS: '1800',
    TURNSTILE_TIMEOUT_MS: '3000',
    EMBEDDINGS_BACKEND: 'mock',
    EMBEDDING_MODEL: 'mock',
    VECTOR_BACKEND: 'memory',
    RETRIEVAL_CANDIDATES: '10',
    RETRIEVAL_TOP_K: '5',
    RRF_K: '60',
    MIN_VECTOR_SCORE: '0.5',
    MIN_TERM_OVERLAP: '0.5',
    CLASSIFIER_PROVIDERS: '',
    REWRITE_PROVIDERS: '',
    GENERATION_PROVIDERS: 'mock',
    GROQ_BASE_URL: 'https://api.groq.com/openai/v1',
    GROQ_MODEL_SMALL: 'small',
    GROQ_MODEL_LARGE: 'large',
    GROQ_LARGE_EXTRA_BODY: '{"reasoning_effort":"low"}',
    GROQ_SMALL_EXTRA_BODY: '{"reasoning_effort":"low"}',
    WORKERS_AI_MODEL_SMALL: '@cf/small',
    WORKERS_AI_MODEL_LARGE: '@cf/large',
    WORKERS_AI_EXTRA_BODY: '{"reasoning_effort":"low"}',
    GEMINI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    GEMINI_MODEL_SMALL: 'g-small',
    GEMINI_MODEL_LARGE: 'g-large',
    OLLAMA_BASE_URL: 'http://localhost:11434/v1',
    OLLAMA_MODEL_SMALL: 'o-small',
    OLLAMA_MODEL_LARGE: 'o-large',
    LANGFUSE_HOST: 'https://cloud.langfuse.com',
    LANGFUSE_SAMPLE_RATE: '0.25',
    SHADOW_PRICES: '{"groq-model":{"input":1,"output":2},"mock-extractive":{"input":0,"output":0}}',
    STATS_MIN_CITY_SESSIONS: '3',
    STATS_VISIT_RATE_MAX: '60',
    STATS_RATE_MAX: '30',
    STATS_TEST_GEO: '{}',
    TOOL_CALLING_PROVIDERS: 'groq,gemini,ollama,mock',
    VIEW_PROVIDERS: 'mock',
    VIEW_MAX_OUTPUT_TOKENS: '500',
    VIEW_TIMEOUT_MS: '1000',
    VIEW_MAX_PER_SESSION: '15',
    MATCH_MAX_CHARS: '8000',
    MATCH_MAX_BODY_BYTES: '40000',
    MATCH_MAX_PER_SESSION: '3',
    MATCH_MAX_REQUIREMENTS: '15',
    MATCH_EXTRACT_PROVIDERS: 'mock',
    MATCH_EXTRACT_MAX_OUTPUT_TOKENS: '900',
    MATCH_PROVIDERS: 'mock',
    MATCH_MAX_OUTPUT_TOKENS: '2000',
    MATCH_TIMEOUT_MS: '2000',
    MATCH_CHUNKS_PER_REQUIREMENT: '2',
    MAX_OUTPUT_TOKENS: '700',
    TEMPERATURE: '0.2',
    CLASSIFIER_TIMEOUT_MS: '200',
    REWRITE_TIMEOUT_MS: '200',
    FIRST_TOKEN_TIMEOUT_MS: '200',
    TOTAL_TIMEOUT_MS: '1000',
    ...overrides,
  };
}

/** A valid config. */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return ConfigSchema.parse(testVars(overrides));
}

type Script =
  | { kind: 'text'; pieces: string[]; delayMs?: number; failAfter?: number }
  | { kind: 'throw'; message: string }
  | { kind: 'hang' };

/** Fake LLM provider driven by a script. Records every request. */
export class FakeProvider implements LlmProvider {
  calls: CompletionRequest[] = [];
  constructor(
    readonly name: string,
    private readonly script: Script,
    readonly model = `${name}-model`,
  ) {}

  async *stream(req: CompletionRequest): AsyncGenerator<StreamEvent> {
    this.calls.push(req);
    const s = this.script;
    if (s.kind === 'throw') throw new Error(s.message);
    if (s.kind === 'hang') {
      await new Promise<void>((resolve) => req.signal.addEventListener('abort', () => resolve()));
      throw new Error('aborted');
    }
    for (let i = 0; i < s.pieces.length; i++) {
      if (s.failAfter !== undefined && i === s.failAfter) throw new Error('connection reset');
      if (s.delayMs) await new Promise((r) => setTimeout(r, s.delayMs));
      yield { type: 'text', text: s.pieces[i]! };
    }
    yield { type: 'usage', usage: { input: 10, output: s.pieces.length, estimated: false } };
  }
}

/**
 * Minimal D1 stand-in for handler tests: every SELECT returns no rows, the rate limit upsert counts per key, and
 * every write is recorded in `writes` (SQL + bound values).
 */
export class FakeD1 {
  writes: Array<{ sql: string; values: unknown[] }> = [];
  private counts = new Map<string, number>();

  prepare(sql: string) {
    let values: unknown[] = [];
    const stmt = {
      bind: (...v: unknown[]) => {
        values = v;
        return stmt;
      },
      first: async () => {
        if (sql.includes('rate_limits') || sql.includes('session_usage')) {
          const key = String(values[0]);
          const n = (this.counts.get(key) ?? 0) + 1;
          this.counts.set(key, n);
          return { count: n };
        }
        return null;
      },
      all: async () => ({ results: [] }),
      run: async () => {
        this.writes.push({ sql, values });
        return { success: true, meta: {} };
      },
    };
    return stmt;
  }
}

/** ExecutionContext that keeps the waitUntil promises so tests can await them. */
export function fakeCtx(): ExecutionContext & { settle: () => Promise<unknown> } {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    passThroughOnException: () => {},
    props: {},
    settle: () => Promise.allSettled(pending),
  } as unknown as ExecutionContext & { settle: () => Promise<unknown> };
}

/** Reads a whole SSE body into a list of events. */
export async function readSse(res: Response): Promise<Array<{ event: string; data: unknown }>> {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => ({
      event: /^event: (.+)$/m.exec(block)?.[1] ?? '',
      data: JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null') as unknown,
    }));
}
