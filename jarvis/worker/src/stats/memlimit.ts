/**
 * Per-isolate, in-memory fixed-window rate limit for /visit and /stats. Nothing is written anywhere: the IP lives
 * only in this Map, for at most one window, in the memory of one isolate. It is best effort (each isolate counts on
 * its own and a restart forgets), which is enough for counters whose worst case is a few inflated numbers; the
 * daily Workers and D1 limits cap the rest.
 */
export class MemoryRateLimiter {
  private readonly hits = new Map<string, { windowStart: number; count: number }>();

  constructor(
    private readonly max: number,
    private readonly windowSeconds: number,
    private readonly maxKeys = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  check(key: string): { allowed: boolean; retryAfter: number } {
    const nowS = Math.floor(this.now() / 1000);
    const windowStart = nowS - (nowS % this.windowSeconds);
    const retryAfter = windowStart + this.windowSeconds - nowS;
    const hit = this.hits.get(key);
    if (!hit || hit.windowStart !== windowStart) {
      if (this.hits.size >= this.maxKeys) this.prune(windowStart);
      this.hits.set(key, { windowStart, count: 1 });
      return { allowed: true, retryAfter };
    }
    hit.count++;
    return { allowed: hit.count <= this.max, retryAfter };
  }

  private prune(windowStart: number): void {
    for (const [k, v] of this.hits) if (v.windowStart !== windowStart) this.hits.delete(k);
    // Still full inside one window (a flood): start over rather than grow without bound.
    if (this.hits.size >= this.maxKeys) this.hits.clear();
  }
}
