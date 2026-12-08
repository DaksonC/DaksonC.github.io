import { ConfigSchema, type Config } from '../src/config.js';
import type { CompletionRequest, LlmProvider, StreamEvent } from '../src/llm/types.js';

/** A valid config, same shape as wrangler.toml [env.local.vars]. */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return ConfigSchema.parse({
    JARVIS_ENV: 'test',
    ALLOWED_ORIGINS: 'https://daksonc.github.io',
    ALLOW_LOCALHOST: 'false',
    CONTACT_EMAIL: 'daksonc@gmail.com',
    MAX_BODY_BYTES: '16384',
    MAX_MESSAGE_CHARS: '1000',
    MAX_HISTORY_MESSAGES: '6',
    RATE_LIMIT_MAX: '20',
    RATE_LIMIT_WINDOW_SECONDS: '600',
    EMBEDDINGS_BACKEND: 'mock',
    EMBEDDING_MODEL: 'mock',
    VECTOR_BACKEND: 'memory',
    RETRIEVAL_CANDIDATES: '10',
    RETRIEVAL_TOP_K: '5',
    RRF_K: '60',
    MIN_VECTOR_SCORE: '0.5',
    MIN_TERM_OVERLAP: '0.5',
    CLASSIFIER_PROVIDERS: '',
    GENERATION_PROVIDERS: 'mock',
    GROQ_BASE_URL: 'https://api.groq.com/openai/v1',
    GROQ_MODEL_SMALL: 'small',
    GROQ_MODEL_LARGE: 'large',
    GROQ_LARGE_EXTRA_BODY: '{"reasoning_effort":"low"}',
    WORKERS_AI_MODEL_SMALL: '@cf/small',
    WORKERS_AI_MODEL_LARGE: '@cf/large',
    GEMINI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    GEMINI_MODEL_SMALL: 'g-small',
    GEMINI_MODEL_LARGE: 'g-large',
    OLLAMA_BASE_URL: 'http://localhost:11434/v1',
    OLLAMA_MODEL_SMALL: 'o-small',
    OLLAMA_MODEL_LARGE: 'o-large',
    MAX_OUTPUT_TOKENS: '700',
    TEMPERATURE: '0.2',
    CLASSIFIER_TIMEOUT_MS: '200',
    FIRST_TOKEN_TIMEOUT_MS: '200',
    TOTAL_TIMEOUT_MS: '1000',
    ...overrides,
  });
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
