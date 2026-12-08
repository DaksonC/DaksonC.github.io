import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/index.js';
import { MemoryRateLimiter } from '../src/stats/memlimit.js';
import { resetStatsLimiters } from '../src/stats/handlers.js';
import { geoFrom, isBot } from '../src/stats/request.js';
import { VisitEvent, StatsQuery } from '../src/stats/schema.js';
import { queryStats, recordChat, recordVisit } from '../src/stats/store.js';
import { fakeCtx, FakeD1, readSse, testVars } from './helpers.js';
import { SqliteD1 } from './sqlite-d1.js';

const ORIGIN = 'https://daksonc.github.io';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const TOKEN = 't'.repeat(40);
const SC = { country: 'BR', regionCode: 'SC', city: 'Florianópolis' };
const pageview = { event: 'pageview', page: '/', lang: 'en', first: true, source: 'linkedin', screen: 'desktop' } as const;
const DAY = Date.parse('2026-12-07T12:00:00Z');

function env(db: unknown, overrides: Record<string, string> = {}) {
  return { ...testVars({ STATS_TOKEN: TOKEN, EVAL_TOKEN: 'e'.repeat(20), ...overrides }), DB: db as D1Database };
}

function visitReq(body: unknown, { ua = UA, cf, origin = ORIGIN, ip = '203.0.113.7' }: { ua?: string; cf?: object; origin?: string; ip?: string } = {}) {
  const req = new Request('https://jarvis.test/visit', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8', Origin: origin, 'User-Agent': ua, 'CF-Connecting-IP': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });
  return req;
}

function statsReq(token: string | null, query = 'from=2026-12-01&to=2026-12-31', ip = '198.51.100.9') {
  const headers: Record<string, string> = { Origin: ORIGIN, 'CF-Connecting-IP': ip };
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  return new Request(`https://jarvis.test/stats?${query}`, { headers });
}

beforeEach(() => resetStatsLimiters());
afterEach(() => resetStatsLimiters());

describe('visit event validation', () => {
  it('accepts only the closed lists', () => {
    expect(VisitEvent.safeParse(pageview).success).toBe(true);
    expect(VisitEvent.safeParse({ ...pageview, event: 'click' }).success).toBe(false);
    expect(VisitEvent.safeParse({ ...pageview, page: '/secret?x=1' }).success).toBe(false);
    expect(VisitEvent.safeParse({ ...pageview, source: 'twitter' }).success).toBe(false);
    expect(VisitEvent.safeParse({ ...pageview, lang: 'es' }).success).toBe(false);
    expect(VisitEvent.safeParse({ ...pageview, screen: 'tablet' }).success).toBe(false);
    // No room for an identifier: unknown keys are rejected.
    expect(VisitEvent.safeParse({ ...pageview, visitor_id: 'abc' }).success).toBe(false);
  });

  it('validates the /stats period', () => {
    expect(StatsQuery.safeParse({ from: '2026-12-01', to: '2026-12-07' }).success).toBe(true);
    expect(StatsQuery.safeParse({ from: '2026-12-07', to: '2026-12-01' }).success).toBe(false);
    expect(StatsQuery.safeParse({ from: '2025-01-01', to: '2026-12-01' }).success).toBe(false);
    expect(StatsQuery.safeParse({ from: '2026-13-01', to: '2026-12-01' }).success).toBe(false);
  });
});

describe('robot filter', () => {
  it.each([
    ['', true],
    ['Googlebot/2.1 (+http://www.google.com/bot.html)', true],
    ['Mozilla/5.0 (compatible; bingbot/2.0)', true],
    ['Mozilla/5.0 HeadlessChrome/140.0', true],
    ['curl/8.5.0', true],
    ['python-requests/2.32', true],
    ['LinkedInBot/1.0', true],
    ['Slackbot-LinkExpanding 1.0', true],
    ['facebookexternalhit/1.1', true],
    [UA, false],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', false],
  ])('%s -> %s', (ua, bot) => {
    expect(isBot(ua, undefined)).toBe(bot);
  });

  it('trusts Cloudflare verified-bot signals', () => {
    expect(isBot(UA, { verifiedBotCategory: 'Search Engine Crawler' })).toBe(true);
    expect(isBot(UA, { verifiedBotCategory: '' })).toBe(false);
    expect(isBot(UA, { botManagement: { verifiedBot: true } })).toBe(true);
  });
});

describe('geo from request.cf', () => {
  it('keeps country, state and city and never reads postal code or coordinates', () => {
    const cf = { country: 'BR', region: 'Santa Catarina', regionCode: 'SC', city: 'Florianópolis', postalCode: '88000-000', latitude: '-27.6', longitude: '-48.5' };
    expect(geoFrom(cf)).toEqual(SC);
  });

  it('normalizes unknown and malformed values', () => {
    expect(geoFrom(undefined)).toEqual({ country: 'XX', regionCode: '', city: '' });
    expect(geoFrom({ country: 'T1', regionCode: 'X', city: 'Tor' })).toEqual({ country: 'XX', regionCode: '', city: '' });
    expect(geoFrom({ country: 'BR', regionCode: 'SC', city: 'DROP TABLE; 123' }).city).toBe('');
    expect(geoFrom({}, SC)).toEqual(SC);
  });
});

describe('aggregated upserts', () => {
  it('adds to one row per group; sessions only for the first page of a session; city by month', async () => {
    const db = new SqliteD1();
    const d1 = db as unknown as D1Database;
    await recordVisit(d1, pageview, SC, DAY);
    await recordVisit(d1, { ...pageview, first: false }, SC, DAY); // reload: a pageview, not a new session
    await recordVisit(d1, { ...pageview, first: false, page: '/about/' }, SC, DAY);
    await recordVisit(d1, { ...pageview, source: 'google' }, { ...SC, city: 'Joinville' }, DAY);

    const rows = db.rows('SELECT page, source, pageviews, sessions FROM visits_daily ORDER BY page, source');
    expect(rows).toEqual([
      { page: '/', source: 'google', pageviews: 1, sessions: 1 },
      { page: '/', source: 'linkedin', pageviews: 2, sessions: 1 },
      { page: '/about/', source: 'linkedin', pageviews: 1, sessions: 0 },
    ]);
    expect(db.rows('SELECT month, city, sessions FROM visits_city_monthly ORDER BY city')).toEqual([
      { month: '2026-12', city: 'Florianópolis', sessions: 1 },
      { month: '2026-12', city: 'Joinville', sessions: 1 },
    ]);
  });

  it('counts chat opens apart from pageviews and never records a city for them', async () => {
    const db = new SqliteD1();
    await recordVisit(db as unknown as D1Database, { ...pageview, event: 'chat_open' }, SC, DAY);
    expect(db.rows("SELECT pageviews, sessions FROM visits_daily WHERE event = 'chat_open'")).toEqual([{ pageviews: 1, sessions: 1 }]);
    expect(db.rows('SELECT * FROM visits_city_monthly')).toEqual([]);
  });

  it('counts chat questions by intent and outcome', async () => {
    const db = new SqliteD1();
    const d1 = db as unknown as D1Database;
    await recordChat(d1, { lang: 'pt', intent: 'career', outcome: 'answered' }, SC, DAY);
    await recordChat(d1, { lang: 'pt', intent: 'career', outcome: 'answered' }, SC, DAY);
    expect(db.rows('SELECT country, region_code, intent, outcome, count FROM chat_daily')).toEqual([
      { country: 'BR', region_code: 'SC', intent: 'career', outcome: 'answered', count: 2 },
    ]);
  });
});

describe('POST /visit', () => {
  it('stores a valid beacon and answers 204', async () => {
    const db = new SqliteD1();
    const res = await worker.fetch(visitReq(pageview, { cf: { country: 'BR', regionCode: 'SC', city: 'Florianópolis' } }), env(db), fakeCtx());
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(db.rows('SELECT country, region_code, sessions FROM visits_daily')).toEqual([{ country: 'BR', region_code: 'SC', sessions: 1 }]);
  });

  it('answers 204 to robots without counting them', async () => {
    const db = new SqliteD1();
    for (const ua of ['', 'Googlebot/2.1', 'Mozilla/5.0 HeadlessChrome/140']) {
      expect((await worker.fetch(visitReq(pageview, { ua }), env(db), fakeCtx())).status).toBe(204);
    }
    expect((await worker.fetch(visitReq(pageview, { cf: { verifiedBotCategory: 'Monitoring & Analytics' } }), env(db), fakeCtx())).status).toBe(204);
    expect(db.rows('SELECT * FROM visits_daily')).toEqual([]);
  });

  it('rejects invalid events, other origins, big bodies and floods', async () => {
    const db = new SqliteD1();
    expect((await worker.fetch(visitReq({ ...pageview, page: '/x' }), env(db), fakeCtx())).status).toBe(400);
    expect((await worker.fetch(visitReq('not json'), env(db), fakeCtx())).status).toBe(400);
    expect((await worker.fetch(visitReq(pageview, { origin: 'https://evil.example' }), env(db), fakeCtx())).status).toBe(403);
    expect((await worker.fetch(visitReq('x'.repeat(600)), env(db), fakeCtx())).status).toBe(413);
    const e = env(db, { STATS_VISIT_RATE_MAX: '2' });
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await worker.fetch(visitReq(pageview, { ip: '192.0.2.1' }), e, fakeCtx())).status);
    expect(statuses).toEqual([204, 204, 429]);
  });

  it('never binds the IP, the User-Agent or the postal code to any statement', async () => {
    const fake = new FakeD1() as FakeD1 & { batch: (s: Array<{ run: () => Promise<unknown> }>) => Promise<unknown> };
    fake.batch = async (statements) => Promise.all(statements.map((s) => s.run()));
    await worker.fetch(visitReq(pageview, { cf: { ...SC, postalCode: '88015-000', latitude: '-27.59' } }), env(fake), fakeCtx());
    const bound = JSON.stringify(fake.writes.map((w) => w.values));
    expect(fake.writes.length).toBeGreaterThan(0);
    for (const secret of ['203.0.113.7', 'Mozilla', '88015', '-27.59']) expect(bound).not.toContain(secret);
  });
});

describe('GET /stats', () => {
  it('needs the bearer token', async () => {
    const db = new SqliteD1();
    expect((await worker.fetch(statsReq(null), env(db), fakeCtx())).status).toBe(401);
    expect((await worker.fetch(statsReq('wrong-token'.repeat(4)), env(db), fakeCtx())).status).toBe(401);
    const ok = await worker.fetch(statsReq(TOKEN), env(db), fakeCtx());
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ totals: { pageviews: 0, sessions: 0, chat_conversion: null } });
  });

  it('is off without STATS_TOKEN, and refuses the local token in production', async () => {
    const db = new SqliteD1();
    expect((await worker.fetch(statsReq(TOKEN), env(db, { STATS_TOKEN: '' }), fakeCtx())).status).toBe(503);
    const local = 'local-only-stats-token-not-used-in-production';
    expect((await worker.fetch(statsReq(local), env(db, { STATS_TOKEN: local, JARVIS_ENV: 'production' }), fakeCtx())).status).toBe(503);
  });

  it('rate-limits wrong tokens', async () => {
    const e = env(new SqliteD1(), { STATS_RATE_MAX: '2' });
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await worker.fetch(statsReq('x'.repeat(40), undefined, '192.0.2.50'), e, fakeCtx())).status);
    expect(statuses).toEqual([401, 401, 429]);
  });

  it('validates the period', async () => {
    const res = await worker.fetch(statsReq(TOKEN, 'from=2026-12-31&to=2026-12-01'), env(new SqliteD1()), fakeCtx());
    expect(res.status).toBe(400);
  });

  it('shows a city by name only from STATS_MIN_CITY_SESSIONS sessions; the rest are "other cities" of the state', async () => {
    const db = new SqliteD1();
    const d1 = db as unknown as D1Database;
    for (let i = 0; i < 3; i++) await recordVisit(d1, pageview, SC, DAY);
    await recordVisit(d1, pageview, { ...SC, city: 'Pequenópolis' }, DAY);
    await recordVisit(d1, pageview, { ...SC, city: 'Vila Pequena' }, DAY);
    await recordVisit(d1, { ...pageview, event: 'chat_open' }, SC, DAY);
    await recordChat(d1, { lang: 'en', intent: 'career', outcome: 'answered' }, SC, DAY);

    const res = await worker.fetch(statsReq(TOKEN), env(db), fakeCtx());
    const body = (await res.json()) as Awaited<ReturnType<typeof queryStats>>;
    expect(body.cities).toEqual([{ country: 'BR', region_code: 'SC', city: 'Florianópolis', sessions: 3 }]);
    expect(body.other_cities).toEqual([{ country: 'BR', region_code: 'SC', sessions: 2, cities: 2 }]);
    const text = JSON.stringify(body);
    expect(text).not.toContain('Pequenópolis');
    expect(text).not.toContain('Vila Pequena');
    expect(body.totals).toMatchObject({ pageviews: 5, sessions: 5, chat_opens: 1, chat_sessions: 1, chat_conversion: 0.2, chat_questions: 1 });
    expect(body.sources).toEqual([{ source: 'linkedin', sessions: 5, pageviews: 5 }]);
    expect(body.chat.by_country).toEqual([{ country: 'BR', intent: 'career', outcome: 'answered', count: 1 }]);
  });

  it('respects a different minimum from config', async () => {
    const db = new SqliteD1();
    await recordVisit(db as unknown as D1Database, pageview, { ...SC, city: 'Pequenópolis' }, DAY);
    const res = await worker.fetch(statsReq(TOKEN), env(db, { STATS_MIN_CITY_SESSIONS: '1' }), fakeCtx());
    expect(((await res.json()) as { cities: unknown[] }).cities).toHaveLength(1);
  });
});

describe('chat statistics', () => {
  function chatReq(headers: Record<string, string> = {}) {
    return new Request('https://jarvis.test/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.20', ...headers },
      body: JSON.stringify({ message: 'Onde ele trabalha hoje?', lang: 'pt' }),
    });
  }
  const chatWrites = (db: FakeD1) => db.writes.filter((w) => w.sql.includes('chat_daily'));

  it('counts a visitor question by intent and outcome, without the text', async () => {
    const db = new FakeD1();
    const ctx = fakeCtx();
    const res = await worker.fetch(chatReq(), env(db), ctx);
    await readSse(res);
    await ctx.settle();
    const writes = chatWrites(db);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.values.slice(1)).toEqual(['XX', '', 'pt', 'career', expect.any(String)]);
    expect(JSON.stringify(writes)).not.toContain('trabalha');
  });

  it('does not count requests with X-Eval-Token', async () => {
    const db = new FakeD1();
    const ctx = fakeCtx();
    const res = await worker.fetch(chatReq({ 'X-Eval-Token': 'e'.repeat(20) }), env(db), ctx);
    await readSse(res);
    await ctx.settle();
    expect(chatWrites(db)).toHaveLength(0);
  });
});

describe('in-memory rate limiter', () => {
  it('counts per key in a fixed window and forgets old windows', () => {
    let now = 0;
    const l = new MemoryRateLimiter(2, 60, 10, () => now);
    expect([l.check('a').allowed, l.check('a').allowed, l.check('a').allowed]).toEqual([true, true, false]);
    expect(l.check('b').allowed).toBe(true);
    now = 61_000;
    expect(l.check('a').allowed).toBe(true);
  });
});
