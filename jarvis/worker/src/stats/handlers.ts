import { sameSecret } from '../../../shared/hash.js';
import type { Config } from '../config.js';
import type { Env } from '../env.js';
import { json } from '../http.js';
import { MemoryRateLimiter } from './memlimit.js';
import { geoFrom, isBot, type CfLike, type Geo } from './request.js';
import { StatsQuery, VisitEvent } from './schema.js';
import { queryStats, recordVisit } from './store.js';

/** Upper bound for a /visit body: the event is six short fields. */
export const VISIT_MAX_BYTES = 512;

// One limiter per isolate (module scope), so the counts survive across requests of the same isolate.
let visitLimiter: MemoryRateLimiter | null = null;
let statsLimiter: MemoryRateLimiter | null = null;

/** For tests: forget the in-memory counters. */
export function resetStatsLimiters(): void {
  visitLimiter = null;
  statsLimiter = null;
}

/** Geo for the statistics. Locally request.cf is often empty, so env.local may set STATS_TEST_GEO. */
export function statsGeo(request: Request, config: Config): Geo {
  const fallback = config.JARVIS_ENV === 'production' ? undefined : config.STATS_TEST_GEO;
  return geoFrom((request as Request & { cf?: CfLike }).cf, fallback);
}

/**
 * POST /visit (text/plain with a JSON body, sent by navigator.sendBeacon without a CORS preflight).
 * 204 for every valid request, robots included (they are just not counted).
 */
export async function visit(request: Request, env: Env, config: Config, cors: Record<string, string>, now = Date.now()): Promise<Response> {
  const type = (request.headers.get('Content-Type') ?? '').toLowerCase();
  if (!type.startsWith('text/plain') && !type.startsWith('application/json')) return json({ error: 'unsupported_media_type' }, 415, cors);
  if (Number(request.headers.get('Content-Length') ?? '0') > VISIT_MAX_BYTES) return json({ error: 'payload_too_large' }, 413, cors);
  const raw = await request.arrayBuffer();
  if (raw.byteLength > VISIT_MAX_BYTES) return json({ error: 'payload_too_large' }, 413, cors);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return json({ error: 'invalid_json' }, 400, cors);
  }
  const parsed = VisitEvent.safeParse(body);
  if (!parsed.success) return json({ error: 'invalid_request' }, 400, cors);

  // The IP is a key of an in-memory Map for one window, nothing more.
  const ip = request.headers.get('CF-Connecting-IP') ?? '127.0.0.1';
  visitLimiter ??= new MemoryRateLimiter(config.STATS_VISIT_RATE_MAX, 60);
  const rate = visitLimiter.check(ip);
  if (!rate.allowed) return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': String(rate.retryAfter) });

  const cf = (request as Request & { cf?: CfLike }).cf;
  if (isBot(request.headers.get('User-Agent'), cf)) return new Response(null, { status: 204, headers: cors });

  try {
    await recordVisit(env.DB, parsed.data, statsGeo(request, config), now);
  } catch (err) {
    // The visitor never waits on or sees this; a lost count is the worst case.
    console.error(JSON.stringify({ level: 'error', msg: 'visit write failed', error: String(err).slice(0, 200) }));
  }
  return new Response(null, { status: 204, headers: cors });
}

/** GET /stats?from&to with Authorization: Bearer <STATS_TOKEN>. Aggregates only. */
export async function stats(request: Request, env: Env, config: Config, cors: Record<string, string>): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') ?? '127.0.0.1';
  statsLimiter ??= new MemoryRateLimiter(config.STATS_RATE_MAX, 600);
  const rate = statsLimiter.check(ip);
  if (!rate.allowed) return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': String(rate.retryAfter) });

  // The local test token in wrangler.toml [env.local] must never open production numbers.
  const usable = config.STATS_TOKEN && !(config.JARVIS_ENV === 'production' && config.STATS_TOKEN.startsWith('local-only'));
  if (!usable) return json({ error: 'stats_disabled' }, 503, cors);
  const header = request.headers.get('Authorization') ?? '';
  const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!(await sameSecret(presented, config.STATS_TOKEN))) {
    return json({ error: 'unauthorized' }, 401, { ...cors, 'WWW-Authenticate': 'Bearer' });
  }

  const url = new URL(request.url);
  const q = StatsQuery.safeParse({ from: url.searchParams.get('from') ?? undefined, to: url.searchParams.get('to') ?? undefined });
  if (!q.success) return json({ error: 'invalid_request', issues: q.error.issues.map((i) => i.message) }, 400, cors);

  try {
    const report = await queryStats(env.DB, q.data.from, q.data.to, config.STATS_MIN_CITY_SESSIONS);
    return json(report, 200, cors);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'stats query failed', error: String(err).slice(0, 200) }));
    return json({ error: 'unavailable' }, 503, cors);
  }
}
