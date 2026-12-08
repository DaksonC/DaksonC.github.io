import { sha256Hex } from '../../shared/hash.js';

export type QuotaFeature = 'view' | 'match';

export interface QuotaResult {
  allowed: boolean;
  /** Uses left after this one. */
  remaining: number;
}

/**
 * Per-session quota of the features that cost large-model tokens (ADR §3.5, modo vaga): set_page_view and /match.
 * Keyed by the session id of the signed token (or the IP when verification is off, as in `wrangler dev`), hashed
 * with the salt. Same failure policy as the rate limiter: fails open, the daily quotas still cap the damage.
 */
export interface SessionQuota {
  take(feature: QuotaFeature, subject: string, max: number, ttlSeconds: number): Promise<QuotaResult>;
}

export class D1SessionQuota implements SessionQuota {
  constructor(
    private readonly db: D1Database,
    private readonly salt = '',
    private readonly now: () => number = Date.now,
  ) {}

  async take(feature: QuotaFeature, subject: string, max: number, ttlSeconds: number): Promise<QuotaResult> {
    const nowS = Math.floor(this.now() / 1000);
    try {
      const key = (await sha256Hex(`${this.salt}|${subject}|${feature}`)).slice(0, 32);
      // An expired row starts over at 1.
      const row = await this.db
        .prepare(
          'INSERT INTO session_usage (key, feature, count, expires_at) VALUES (?1, ?2, 1, ?3) ' +
            'ON CONFLICT(key) DO UPDATE SET count = CASE WHEN expires_at <= ?4 THEN 1 ELSE count + 1 END, ' +
            'expires_at = CASE WHEN expires_at <= ?4 THEN ?3 ELSE expires_at END RETURNING count',
        )
        .bind(key, feature, nowS + ttlSeconds, nowS)
        .first<{ count: number }>();
      const count = row?.count ?? 1;
      return { allowed: count <= max, remaining: Math.max(max - count, 0) };
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'session quota unavailable', error: String(err).slice(0, 200) }));
      return { allowed: true, remaining: max };
    }
  }

  async cleanup(): Promise<void> {
    await this.db.prepare('DELETE FROM session_usage WHERE expires_at <= ?1').bind(Math.floor(this.now() / 1000)).run();
  }
}

/** No limit (evals with X-Eval-Token, tests). */
export const UNLIMITED: SessionQuota = { take: async (_f, _s, max) => ({ allowed: true, remaining: max }) };
