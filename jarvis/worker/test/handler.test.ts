import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { SITEVERIFY_URL } from '../src/guard.js';
import { fakeCtx, FakeD1, readSse, testVars } from './helpers.js';

const ORIGIN = 'https://daksonc.github.io';
const TEST_SECRET = '1x0000000000000000000000000000000AA';

function env(overrides: Record<string, string> = {}) {
  return {
    ...testVars({ HUMAN_VERIFICATION: 'turnstile', TURNSTILE_SECRET: TEST_SECRET, SESSION_SECRET: 's'.repeat(40), EVAL_TOKEN: 'e'.repeat(20), ...overrides }),
    DB: new FakeD1() as unknown as D1Database,
  };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://jarvis.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

/** Siteverify stub: the dummy token passes, anything else fails. */
function stubSiteverify() {
  const calls: unknown[] = [];
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === SITEVERIFY_URL) {
      const body = JSON.parse(String(init?.body)) as { response: string };
      calls.push(body);
      return Response.json(body.response === 'XXXX.DUMMY.TOKEN.XXXX' ? { success: true } : { success: false, 'error-codes': ['invalid-input-response'] });
    }
    return real(url, init);
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('POST /chat verification', () => {
  it('requires Turnstile on the first message, then accepts the session token', async () => {
    const calls = stubSiteverify();
    const e = env();
    const denied = await worker.fetch(post('/chat', { message: 'Onde ele trabalha?' }), e, fakeCtx());
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: 'verification_required' });

    const ctx = fakeCtx();
    const first = await worker.fetch(post('/chat', { message: 'Onde ele trabalha?', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }), e, ctx);
    expect(first.status).toBe(200);
    const session = first.headers.get('X-Jarvis-Session');
    expect(session).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(first.headers.get('Access-Control-Expose-Headers')).toContain('X-Jarvis-Session');
    expect((await readSse(first)).map((x) => x.event).at(-1)).toBe('done');
    await ctx.settle();

    const next = await worker.fetch(post('/chat', { message: 'E antes disso?' }, { 'X-Jarvis-Session': session! }), e, fakeCtx());
    expect(next.status).toBe(200);
    expect(next.headers.get('X-Jarvis-Session')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('rejects a bad Turnstile token', async () => {
    stubSiteverify();
    const res = await worker.fetch(post('/chat', { message: 'oi', turnstileToken: 'forged' }), env(), fakeCtx());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'verification_failed' });
  });

  it('lets the eval token skip Turnstile', async () => {
    stubSiteverify();
    const res = await worker.fetch(post('/chat', { message: 'oi' }, { 'X-Eval-Token': 'e'.repeat(20) }), env(), fakeCtx());
    expect(res.status).toBe(200);
  });

  it('refuses the dummy secret in production and fails closed without a secret', async () => {
    stubSiteverify();
    const prod = await worker.fetch(post('/chat', { message: 'oi', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }), env({ JARVIS_ENV: 'production' }), fakeCtx());
    expect(prod.status).toBe(503);
    const e = env();
    delete (e as Record<string, unknown>).TURNSTILE_SECRET;
    const none = await worker.fetch(post('/chat', { message: 'oi', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }), e, fakeCtx());
    expect(none.status).toBe(503);
  });
});

describe('Langfuse wiring', () => {
  function stubAll() {
    const langfuse: Array<{ url: string; body: string }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith('https://cloud.langfuse.com')) {
        langfuse.push({ url: String(url), body: String(init?.body) });
        return new Response('{}');
      }
      return Response.json({ success: true }); // siteverify
    });
    return langfuse;
  }
  const evalHeader = { 'X-Eval-Token': 'e'.repeat(20) };

  it('sends a masked trace after the stream when the keys exist', async () => {
    const calls = stubAll();
    const ctx = fakeCtx();
    const e = env({ LANGFUSE_PUBLIC_KEY: 'pk', LANGFUSE_SECRET_KEY: 'sk', LANGFUSE_SAMPLE_RATE: '1' });
    const res = await worker.fetch(post('/chat', { message: 'Ele tem filhos? fala comigo em ana@x.com' }, evalHeader), e, ctx);
    await readSse(res);
    await ctx.settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://cloud.langfuse.com/api/public/otel/v1/traces');
    expect(calls[0]!.body).not.toContain('ana@x.com');
    expect(calls[0]!.body).toContain('refused_private');
  });

  it('works the same without keys, sending nothing', async () => {
    const calls = stubAll();
    const ctx = fakeCtx();
    const res = await worker.fetch(post('/chat', { message: 'Ele tem filhos?' }, evalHeader), env(), ctx);
    expect(res.status).toBe(200);
    expect((await readSse(res)).map((x) => x.event)).toEqual(['token', 'meta', 'done']);
    await ctx.settle();
    expect(calls).toHaveLength(0);
  });
});
