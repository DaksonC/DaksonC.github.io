import { z } from 'zod';
import type { AiLike, AiRunOptions } from '../env.js';
import { sseData } from './sse.js';
import { ProviderError, type CompletionRequest, type LlmProvider, type StreamEvent } from './types.js';

const Event = z
  .object({
    response: z.string().nullish(),
    choices: z.array(z.object({ delta: z.object({ content: z.string().nullish() }).loose().nullish() }).loose()).nullish(),
    usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).loose().nullish(),
  })
  .loose();

/**
 * Workers AI through the binding (fallback 1, ADR §3.2). Expects a model that takes `messages`
 * (e.g. @cf/openai/gpt-oss-20b). Counts against the 10k neurons/day free allocation.
 * `extraBody` is merged into the inputs: gpt-oss reasons before answering and, without
 * `reasoning_effort: "low"`, spends a small max_tokens budget on reasoning and returns no text.
 */
export class WorkersAiProvider implements LlmProvider {
  readonly name = 'workers-ai';

  constructor(
    private readonly ai: AiLike,
    readonly model: string,
    private readonly runOptions: AiRunOptions = {},
    private readonly extraBody: Record<string, unknown> = {},
  ) {}

  async *stream(req: CompletionRequest): AsyncGenerator<StreamEvent> {
    let out: unknown;
    try {
      out = await this.ai.run(this.model, {
        messages: req.messages,
        max_tokens: req.maxTokens,
        temperature: req.temperature,
        stream: true,
        ...this.extraBody,
      }, this.runOptions);
    } catch (err) {
      throw new ProviderError(this.name, err instanceof Error ? err.message : String(err));
    }
    if (!(out instanceof ReadableStream)) throw new ProviderError(this.name, 'expected a stream');
    for await (const data of sseData(out as ReadableStream<Uint8Array>)) {
      if (req.signal.aborted) throw new ProviderError(this.name, 'aborted');
      if (data === '[DONE]') break;
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch {
        continue;
      }
      const ev = Event.safeParse(json);
      if (!ev.success) continue;
      const text = ev.data.response ?? ev.data.choices?.[0]?.delta?.content;
      if (text) yield { type: 'text', text };
      if (ev.data.usage) {
        yield {
          type: 'usage',
          usage: { input: ev.data.usage.prompt_tokens, output: ev.data.usage.completion_tokens, estimated: false },
        };
      }
    }
  }
}
