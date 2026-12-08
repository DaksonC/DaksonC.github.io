/**
 * Extension point for bot protection. Phase 2 plugs a Turnstile verifier here (siteverify call with the
 * TURNSTILE_SECRET), without touching the chat pipeline.
 */
export type VerifyResult = { ok: true } | { ok: false; reason: string };

export interface HumanVerifier {
  verify(input: { token: string | undefined; ip: string }): Promise<VerifyResult>;
}

/** Phase 1 default: everyone passes; CORS, size limits and the rate limiter still apply. */
export const allowAllVerifier: HumanVerifier = {
  async verify() {
    return { ok: true };
  },
};
