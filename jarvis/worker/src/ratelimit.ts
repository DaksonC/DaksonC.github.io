import { sha256Hex } from '../../shared/hash.js';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window resets. */
  retryAfter: number;
}

export interface RateLimiter {
  check(ip: string): Promise<RateLimitResult>;
}

/**
 * Fixed-window counter per IP in D1 (Free plan friendly: one write per request). Keys are
 * sha256(salt + IP + window), so raw IPs are never stored. Fails open if D1 is unavailable: the chat
 * stays up and the daily Workers/D1 limits still cap the damage.
 */
export class D1RateLimiter implements RateLimiter {
  constructor(
    private readonly db: D1Database,
    private readonly max: number,
    private readonly windowSeconds: number,
    private readonly salt = '',
    private readonly now: () => number = Date.now,
  ) {}

  async check(ip: string): Promise<RateLimitResult> {
    const nowS = Math.floor(this.now() / 1000);
    const windowStart = nowS - (nowS % this.windowSeconds);
    const retryAfter = windowStart + this.windowSeconds - nowS;
    try {
      const key = (await sha256Hex(`${this.salt}|${ip}|${windowStart}`)).slice(0, 32);
      const row = await this.db
        .prepare(
          'INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1) ' +
            'ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count',
        )
        .bind(key, windowStart)
        .first<{ count: number }>();
      const count = row?.count ?? 1;
      return { allowed: count <= this.max, remaining: Math.max(this.max - count, 0), retryAfter };
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'rate limiter unavailable', error: String(err) }));
      return { allowed: true, remaining: this.max, retryAfter };
    }
  }

  /** Deletes old windows. Called now and then through ctx.waitUntil. */
  async cleanup(): Promise<void> {
    const cutoff = Math.floor(this.now() / 1000) - 2 * this.windowSeconds;
    await this.db.prepare('DELETE FROM rate_limits WHERE window_start < ?1').bind(cutoff).run();
  }
}
