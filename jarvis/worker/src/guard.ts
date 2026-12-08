import { signSession, verifySession, type SessionPayload } from './session.js';

/**
 * Bot protection (ADR §3.6): Turnstile before the first question, then a signed session token.
 *
 *   X-Eval-Token valid        -> pass (evals; no Turnstile, no session)
 *   X-Jarvis-Session valid    -> pass (same session)
 *   turnstileToken valid      -> pass and issue a new session token (header X-Jarvis-Session)
 *   otherwise                 -> 403 verification_required / verification_failed
 *
 * Siteverify being unreachable fails closed (503): without it a bot could spend the LLM quota.
 */
export type VerifyResult = { ok: true } | { ok: false; reason: string; unavailable?: boolean };

export interface HumanVerifier {
  verify(input: { token: string | undefined; ip: string }): Promise<VerifyResult>;
}

/** HUMAN_VERIFICATION = "off": everyone passes; CORS, size limits and the rate limiter still apply. */
export const allowAllVerifier: HumanVerifier = {
  async verify() {
    return { ok: true };
  },
};

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Cloudflare's public dummy secrets (always pass / fail / spent). Never valid in production. */
export function isTurnstileTestSecret(secret: string): boolean {
  return /^[123]x0{20,}AA$/.test(secret);
}

/** Calls Turnstile siteverify with the secret, the token and the visitor IP. */
export class TurnstileVerifier implements HumanVerifier {
  constructor(
    private readonly secret: string,
    private readonly timeoutMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async verify({ token, ip }: { token: string | undefined; ip: string }): Promise<VerifyResult> {
    if (!token) return { ok: false, reason: 'missing-input-response' };
    if (token.length > 2048) return { ok: false, reason: 'invalid-input-response' };
    let res: Response;
    try {
      // Called detached: workerd throws "Illegal invocation" when fetch runs as a method of another object.
      const doFetch = this.fetchImpl;
      res = await doFetch(SITEVERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: this.secret, response: token, remoteip: ip, idempotency_key: crypto.randomUUID() }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      return { ok: false, reason: `siteverify unreachable: ${err instanceof Error ? `${err.name}: ${err.message.slice(0, 120)}` : 'error'}`, unavailable: true };
    }
    if (!res.ok) return { ok: false, reason: `siteverify HTTP ${res.status}`, unavailable: true };
    const out = (await res.json().catch(() => null)) as { success?: boolean; 'error-codes'?: string[] } | null;
    if (out?.success === true) return { ok: true };
    const codes = out?.['error-codes'] ?? [];
    if (codes.includes('internal-error')) return { ok: false, reason: 'internal-error', unavailable: true };
    return { ok: false, reason: codes.join(',') || 'rejected' };
  }
}

export type HumanCheck =
  | { ok: true; via: 'eval' | 'session' | 'turnstile' | 'off'; session: SessionPayload | null; issuedToken: string | null }
  | { ok: false; status: 403 | 503; error: 'verification_required' | 'verification_failed' | 'verification_unavailable'; reason: string };

export interface HumanCheckInput {
  isEval: boolean;
  sessionToken: string | null;
  turnstileToken: string | undefined;
  ip: string;
}

export interface HumanCheckDeps {
  /** null when HUMAN_VERIFICATION = "off". */
  verifier: HumanVerifier | null;
  /** Needed whenever the verifier is on; null means misconfigured (fails closed). */
  sessionSecret: string | null;
  sessionTtlSeconds: number;
  now?: () => number;
}

export async function checkHuman(input: HumanCheckInput, deps: HumanCheckDeps): Promise<HumanCheck> {
  if (input.isEval) return { ok: true, via: 'eval', session: null, issuedToken: null };
  if (!deps.verifier) return { ok: true, via: 'off', session: null, issuedToken: null };
  if (!deps.sessionSecret) return { ok: false, status: 503, error: 'verification_unavailable', reason: 'SESSION_SECRET not set' };

  const now = deps.now?.() ?? Date.now();
  const session = await verifySession(deps.sessionSecret, input.sessionToken, now);
  if (session) return { ok: true, via: 'session', session, issuedToken: null };

  if (!input.turnstileToken) return { ok: false, status: 403, error: 'verification_required', reason: 'no session and no turnstile token' };
  const result = await deps.verifier.verify({ token: input.turnstileToken, ip: input.ip });
  if (!result.ok) {
    return result.unavailable
      ? { ok: false, status: 503, error: 'verification_unavailable', reason: result.reason }
      : { ok: false, status: 403, error: 'verification_failed', reason: result.reason };
  }
  const issued = await signSession(deps.sessionSecret, deps.sessionTtlSeconds, now);
  return { ok: true, via: 'turnstile', session: issued.payload, issuedToken: issued.token };
}
