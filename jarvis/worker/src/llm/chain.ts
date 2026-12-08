import type { Attempt, Tokens } from '../schemas.js';
import { estimateTokens, type CompletionRequest, type LlmProvider, type StreamEvent } from './types.js';

export interface ChainOptions {
  /** Time allowed for a provider to produce its first token before falling back to the next one. */
  firstTokenTimeoutMs: number;
  /** Time allowed for the whole answer once streaming started. */
  totalTimeoutMs: number;
}

export interface ChainResult {
  provider: string | null;
  model: string | null;
  attempts: Attempt[];
  usage: Tokens | null;
  firstTokenMs: number | null;
}

export class AllProvidersFailedError extends Error {
  constructor(readonly attempts: Attempt[]) {
    super(`all providers failed: ${attempts.map((a) => `${a.provider}(${a.error ?? 'error'})`).join(', ') || 'none configured'}`);
  }
}

export class StreamInterruptedError extends Error {}

type Req = Omit<CompletionRequest, 'signal'>;

/**
 * Streams from the first provider that answers, in order (Groq -> Workers AI -> Gemini, from config).
 * Fallback happens only before the first token: after that, text already reached the visitor, so a failure
 * ends the answer with StreamInterruptedError instead of mixing two models in one reply.
 * `result` is filled in as the stream progresses and is complete when the generator finishes.
 */
export async function* streamWithFallback(
  providers: readonly LlmProvider[],
  req: Req,
  opts: ChainOptions,
  result: ChainResult,
): AsyncGenerator<string> {
  for (const provider of providers) {
    const started = Date.now();
    const controller = new AbortController();
    const attempt: Attempt = { provider: provider.name, model: provider.model, ok: false, ms: 0 };
    result.attempts.push(attempt);
    const iterator = provider.stream({ ...req, signal: controller.signal })[Symbol.asyncIterator]();
    let output = '';
    let usage: Tokens | null = null;

    // Phase 1: wait for the first text, with a timeout. Usage events before text are kept.
    let first: string | null = null;
    try {
      while (first === null) {
        const next = await withTimeout(iterator.next(), opts.firstTokenTimeoutMs - (Date.now() - started), controller);
        if (next.done) break;
        if (next.value.type === 'usage') usage = next.value.usage;
        else if (next.value.type === 'text' && next.value.text) first = next.value.text;
      }
    } catch (err) {
      attempt.error = describe(err);
      attempt.ms = Date.now() - started;
      void iterator.return?.(undefined);
      continue;
    }
    if (first === null) {
      attempt.error = 'empty response';
      attempt.ms = Date.now() - started;
      continue;
    }

    result.provider = provider.name;
    result.model = provider.model;
    result.firstTokenMs = Date.now() - started;
    output += first;
    yield first;

    // Phase 2: stream the rest under the total timeout. No fallback from here on.
    try {
      for (;;) {
        const next = await withTimeout(iterator.next(), opts.totalTimeoutMs - (Date.now() - started), controller);
        if (next.done) break;
        const ev: StreamEvent = next.value;
        if (ev.type === 'usage') usage = ev.usage;
        else if (ev.type === 'text' && ev.text) {
          output += ev.text;
          yield ev.text;
        }
      }
    } catch (err) {
      attempt.error = describe(err);
      attempt.ms = Date.now() - started;
      result.usage = usage ?? estimate(req, output);
      void iterator.return?.(undefined);
      throw new StreamInterruptedError(attempt.error);
    }
    attempt.ok = true;
    attempt.ms = Date.now() - started;
    result.usage = usage ?? estimate(req, output);
    return;
  }
  throw new AllProvidersFailedError(result.attempts);
}

/** Non-streaming convenience for the classifier: collects the whole text with the same fallback rules. */
export async function completeWithFallback(
  providers: readonly LlmProvider[],
  req: Req,
  timeoutMs: number,
): Promise<{ text: string } & ChainResult> {
  const result: ChainResult = { provider: null, model: null, attempts: [], usage: null, firstTokenMs: null };
  let text = '';
  for await (const piece of streamWithFallback(providers, req, { firstTokenTimeoutMs: timeoutMs, totalTimeoutMs: timeoutMs }, result)) {
    text += piece;
  }
  return { text, ...result };
}

export function emptyChainResult(): ChainResult {
  return { provider: null, model: null, attempts: [], usage: null, firstTokenMs: null };
}

function estimate(req: Req, output: string): Tokens {
  return {
    input: req.messages.reduce((n, m) => n + estimateTokens(m.content), 0),
    output: estimateTokens(output),
    estimated: true,
  };
}

class TimeoutError extends Error {}

async function withTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  if (ms <= 0) {
    controller.abort();
    throw new TimeoutError('timeout');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(`timeout after ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function describe(err: unknown): string {
  if (err instanceof TimeoutError) return 'timeout';
  const msg = err instanceof Error ? err.message : String(err);
  return msg.slice(0, 200);
}
