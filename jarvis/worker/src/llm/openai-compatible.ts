import { z } from 'zod';
import { sseData } from './sse.js';
import { ProviderError, type CompletionRequest, type LlmProvider, type StreamEvent } from './types.js';

const Chunk = z
  .object({
    choices: z
      .array(
        z
          .object({
            delta: z
              .object({
                content: z.string().nullish(),
                tool_calls: z
                  .array(
                    z
                      .object({
                        index: z.number().nullish(),
                        function: z.object({ name: z.string().nullish(), arguments: z.string().nullish() }).loose().nullish(),
                      })
                      .loose(),
                  )
                  .nullish(),
              })
              .loose()
              .nullish(),
          })
          .loose(),
      )
      .nullish(),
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
  /** Sends `tools` when the request has them (config TOOL_CALLING_PROVIDERS). */
  supportsTools?: boolean;
  fetchImpl?: typeof fetch;
}

/** Groq, Gemini (OpenAI-compatible endpoint) and Ollama all speak this protocol. */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;
  readonly supportsTools: boolean;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.name = opts.name;
    this.model = opts.model;
    this.supportsTools = opts.supportsTools ?? false;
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
        ...(req.tools && this.supportsTools
          ? {
              tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
              tool_choice: req.toolChoice ?? 'auto',
            }
          : {}),
        ...this.opts.extraBody,
      }),
    });
    if (!res.ok || !res.body) {
      // Never include the response body: it can echo the prompt.
      throw new ProviderError(this.name, `HTTP ${res.status}`, res.status);
    }
    // Streamed tool calls arrive in pieces (name first, then fragments of the arguments), keyed by index.
    const calls = new Map<number, { name: string; arguments: string }>();
    for await (const data of sseData(res.body)) {
      if (data === '[DONE]') break;
      const parsed = Chunk.safeParse(safeJson(data));
      if (!parsed.success) continue;
      const delta = parsed.data.choices?.[0]?.delta;
      const text = delta?.content;
      if (text) yield { type: 'text', text };
      for (const tc of delta?.tool_calls ?? []) {
        const i = tc.index ?? 0;
        const call = calls.get(i) ?? { name: '', arguments: '' };
        if (tc.function?.name) call.name += tc.function.name;
        if (tc.function?.arguments) call.arguments += tc.function.arguments;
        calls.set(i, call);
      }
      const usage = parsed.data.usage ?? parsed.data.x_groq?.usage;
      if (usage) {
        yield { type: 'usage', usage: { input: usage.prompt_tokens, output: usage.completion_tokens, estimated: false } };
      }
    }
    for (const call of calls.values()) if (call.name) yield { type: 'tool_call', name: call.name, arguments: call.arguments };
  }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
