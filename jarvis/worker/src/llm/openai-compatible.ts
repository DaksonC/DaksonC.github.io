import { z } from 'zod';
import { sseData } from './sse.js';
import { ProviderError, type CompletionRequest, type LlmProvider, type StreamEvent } from './types.js';

const Chunk = z
  .object({
    choices: z.array(z.object({ delta: z.object({ content: z.string().nullish() }).loose().nullish() }).loose()).nullish(),
    usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).loose().nullish(),
    x_groq: z.object({ usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).loose().nullish() }).loose().nullish(),
  })
  .loose();

export interface OpenAiCompatibleOptions {
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Merged into the request body (e.g. {"reasoning_effort":"low"} for gpt-oss on Groq). */
  extraBody?: Record<string, unknown>;
  /** Extra request headers (e.g. cf-aig-authorization for an authenticated AI Gateway). */
  extraHeaders?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

/** Groq, Gemini (OpenAI-compatible endpoint) and Ollama all speak this protocol. */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.name = opts.name;
    this.model = opts.model;
  }

  async *stream(req: CompletionRequest): AsyncGenerator<StreamEvent> {
    const doFetch = this.opts.fetchImpl ?? fetch;
    const res = await doFetch(`${this.opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: req.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(this.opts.apiKey ? { Authorization: `Bearer ${this.opts.apiKey}` } : {}),
        ...this.opts.extraHeaders,
      },
      body: JSON.stringify({
        model: this.model,
        messages: req.messages,
        max_tokens: req.maxTokens,
        temperature: req.temperature,
        stream: true,
        stream_options: { include_usage: true },
        ...(req.json ? { response_format: { type: 'json_object' } } : {}),
        ...this.opts.extraBody,
      }),
    });
    if (!res.ok || !res.body) {
      // Never include the response body: it can echo the prompt.
      throw new ProviderError(this.name, `HTTP ${res.status}`, res.status);
    }
    for await (const data of sseData(res.body)) {
      if (data === '[DONE]') break;
      const parsed = Chunk.safeParse(safeJson(data));
      if (!parsed.success) continue;
      const text = parsed.data.choices?.[0]?.delta?.content;
      if (text) yield { type: 'text', text };
      const usage = parsed.data.usage ?? parsed.data.x_groq?.usage;
      if (usage) {
        yield { type: 'usage', usage: { input: usage.prompt_tokens, output: usage.completion_tokens, estimated: false } };
      }
    }
  }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
