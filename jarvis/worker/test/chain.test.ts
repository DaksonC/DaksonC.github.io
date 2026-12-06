import { describe, expect, it } from 'vitest';
import {
  AllProvidersFailedError,
  emptyChainResult,
  streamWithFallback,
  StreamInterruptedError,
} from '../src/llm/chain.js';
import { FakeProvider } from './helpers.js';

const req = { messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 10, temperature: 0 };
const opts = { firstTokenTimeoutMs: 100, totalTimeoutMs: 500 };

async function collect(providers: FakeProvider[], o = opts) {
  const result = emptyChainResult();
  let text = '';
  for await (const t of streamWithFallback(providers, req, o, result)) text += t;
  return { text, result };
}

describe('streamWithFallback (Groq -> Workers AI -> Gemini)', () => {
  it('uses the first provider when it works', async () => {
    const { text, result } = await collect([
      new FakeProvider('groq', { kind: 'text', pieces: ['a', 'b'] }),
      new FakeProvider('workers-ai', { kind: 'text', pieces: ['x'] }),
    ]);
    expect(text).toBe('ab');
    expect(result).toMatchObject({ provider: 'groq', model: 'groq-model', usage: { input: 10, output: 2 } });
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]!.ok).toBe(true);
  });

  it('falls back on an error before the first token', async () => {
    const { text, result } = await collect([
      new FakeProvider('groq', { kind: 'throw', message: 'groq: HTTP 429' }),
      new FakeProvider('workers-ai', { kind: 'text', pieces: ['ok'] }),
    ]);
    expect(text).toBe('ok');
    expect(result.provider).toBe('workers-ai');
    expect(result.attempts.map((a) => [a.provider, a.ok])).toEqual([
      ['groq', false],
      ['workers-ai', true],
    ]);
    expect(result.attempts[0]!.error).toContain('429');
  });

  it('falls back on a first-token timeout and aborts the slow provider', async () => {
    const slow = new FakeProvider('groq', { kind: 'hang' });
    const { text, result } = await collect([slow, new FakeProvider('gemini', { kind: 'text', pieces: ['g'] })], {
      firstTokenTimeoutMs: 30,
      totalTimeoutMs: 500,
    });
    expect(text).toBe('g');
    expect(result.attempts[0]).toMatchObject({ provider: 'groq', ok: false, error: 'timeout' });
    expect(slow.calls[0]!.signal.aborted).toBe(true);
  });

  it('falls back on an empty response', async () => {
    const { result } = await collect([
      new FakeProvider('groq', { kind: 'text', pieces: [] }),
      new FakeProvider('gemini', { kind: 'text', pieces: ['g'] }),
    ]);
    expect(result.attempts[0]!.error).toBe('empty response');
    expect(result.provider).toBe('gemini');
  });

  it('does not switch models after text was streamed: it reports an interruption', async () => {
    const backup = new FakeProvider('gemini', { kind: 'text', pieces: ['never'] });
    const result = emptyChainResult();
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const t of streamWithFallback(
          [new FakeProvider('groq', { kind: 'text', pieces: ['a', 'b', 'c'], failAfter: 2 }), backup],
          req,
          opts,
          result,
        ))
          seen.push(t);
      })(),
    ).rejects.toBeInstanceOf(StreamInterruptedError);
    expect(seen).toEqual(['a', 'b']);
    expect(backup.calls).toHaveLength(0);
    expect(result.usage?.estimated).toBe(true);
  });

  it('enforces the total timeout once streaming', async () => {
    await expect(
      collect([new FakeProvider('groq', { kind: 'text', pieces: ['a', 'b', 'c'], delayMs: 40 })], {
        firstTokenTimeoutMs: 100,
        totalTimeoutMs: 60,
      }),
    ).rejects.toBeInstanceOf(StreamInterruptedError);
  });

  it('throws AllProvidersFailedError with every attempt when all fail', async () => {
    const err = await collect([
      new FakeProvider('groq', { kind: 'throw', message: 'a' }),
      new FakeProvider('workers-ai', { kind: 'throw', message: 'b' }),
      new FakeProvider('gemini', { kind: 'throw', message: 'c' }),
    ]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AllProvidersFailedError);
    expect((err as AllProvidersFailedError).attempts.map((a) => a.provider)).toEqual(['groq', 'workers-ai', 'gemini']);
  });

  it('throws when no provider is configured', async () => {
    await expect(collect([])).rejects.toBeInstanceOf(AllProvidersFailedError);
  });
});
