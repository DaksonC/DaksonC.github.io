import { describe, expect, it, vi } from 'vitest';
import { checkHuman, isTurnstileTestSecret, SITEVERIFY_URL, TurnstileVerifier, type HumanVerifier } from '../src/guard.js';
import { signSession, verifySession } from '../src/session.js';

const SECRET = 'x'.repeat(40);

describe('session token', () => {
  it('round-trips and expires after the TTL', async () => {
    const now = Date.UTC(2026, 11, 6, 12);
    const { token, payload } = await signSession(SECRET, 1800, now);
    expect(await verifySession(SECRET, token, now + 1000)).toEqual(payload);
    expect(await verifySession(SECRET, token, now + 1800 * 1000)).toBeNull();
  });

  it('rejects tampered payloads, foreign keys and garbage', async () => {
    const { token } = await signSession(SECRET, 1800);
    const [body, sig] = token.split('.');
    const forged = btoa(JSON.stringify({ v: 1, sid: 'x', exp: 9999999999 })).replace(/=+$/, '');
    expect(await verifySession(SECRET, `${forged}.${sig}`)).toBeNull();
    expect(await verifySession('y'.repeat(40), token)).toBeNull();
    expect(await verifySession(SECRET, `${body}.`)).toBeNull();
    expect(await verifySession(SECRET, 'a.b.c')).toBeNull();
    expect(await verifySession(SECRET, '%%%.***')).toBeNull();
    expect(await verifySession(SECRET, null)).toBeNull();
  });
});

describe('TurnstileVerifier', () => {
  it('calls siteverify with secret, token and IP', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ success: true }));
    const v = new TurnstileVerifier('sec', 1000, fetchImpl as unknown as typeof fetch);
    expect(await v.verify({ token: 'tok', ip: '1.2.3.4' })).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(SITEVERIFY_URL);
    expect(JSON.parse(String(init!.body))).toMatchObject({ secret: 'sec', response: 'tok', remoteip: '1.2.3.4' });
  });

  it('rejects invalid tokens and fails closed when siteverify is down', async () => {
    const bad = new TurnstileVerifier('s', 1000, (async () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] })) as unknown as typeof fetch);
    expect(await bad.verify({ token: 't', ip: 'i' })).toEqual({ ok: false, reason: 'invalid-input-response' });
    const down = new TurnstileVerifier('s', 1000, (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch);
    expect(await down.verify({ token: 't', ip: 'i' })).toMatchObject({ ok: false, unavailable: true });
    expect(await bad.verify({ token: undefined, ip: 'i' })).toMatchObject({ ok: false });
  });

  it('calls fetch detached, as workerd requires (regression: "Illegal invocation")', async () => {
    const strictFetch = async function (this: unknown) {
      if (this !== undefined) throw new TypeError('Illegal invocation: function called with incorrect `this` reference');
      return Response.json({ success: true });
    };
    const v = new TurnstileVerifier('s', 1000, strictFetch as unknown as typeof fetch);
    expect(await v.verify({ token: 't', ip: 'i' })).toEqual({ ok: true });
  });

  it('knows the public dummy secrets', () => {
    expect(isTurnstileTestSecret('1x0000000000000000000000000000000AA')).toBe(true);
    expect(isTurnstileTestSecret('2x0000000000000000000000000000000AA')).toBe(true);
    expect(isTurnstileTestSecret('0x4AAAAAAAreal-secret')).toBe(false);
  });
});

describe('checkHuman', () => {
  const pass: HumanVerifier = { verify: vi.fn(async () => ({ ok: true }) as const) };
  const deps = { verifier: pass, sessionSecret: SECRET, sessionTtlSeconds: 1800 };
  const base = { isEval: false, sessionToken: null, turnstileToken: undefined, ip: '1.1.1.1' };

  it('requires a Turnstile token on the first message and then issues a session', async () => {
    expect(await checkHuman(base, deps)).toMatchObject({ ok: false, status: 403, error: 'verification_required' });
    const first = await checkHuman({ ...base, turnstileToken: 'tok' }, deps);
    expect(first).toMatchObject({ ok: true, via: 'turnstile' });
    const token = first.ok ? first.issuedToken : null;
    expect(token).toBeTruthy();
    const next = await checkHuman({ ...base, sessionToken: token }, deps);
    expect(next).toMatchObject({ ok: true, via: 'session', issuedToken: null });
  });

  it('lets the eval token through without Turnstile', async () => {
    expect(await checkHuman({ ...base, isEval: true }, deps)).toMatchObject({ ok: true, via: 'eval' });
  });

  it('falls back to Turnstile when the session expired, and reports failures', async () => {
    const fail: HumanVerifier = { verify: async () => ({ ok: false, reason: 'invalid-input-response' }) };
    const expired = (await signSession(SECRET, 1, Date.now() - 10_000)).token;
    expect(await checkHuman({ ...base, sessionToken: expired, turnstileToken: 'bad' }, { ...deps, verifier: fail })).toMatchObject({
      ok: false,
      status: 403,
      error: 'verification_failed',
    });
    expect(await checkHuman({ ...base, turnstileToken: 't' }, { ...deps, sessionSecret: null })).toMatchObject({ status: 503 });
  });
});
