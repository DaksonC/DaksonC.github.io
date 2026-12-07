import type { Geo } from './request.js';
import type { VisitEvent } from './schema.js';

/**
 * Aggregated counters in D1 (migration 0003). Each write is an upsert that adds 1 to a group; nothing that
 * identifies a visitor is ever bound to these statements.
 */

export function visitStatements(db: D1Database, v: VisitEvent, geo: Geo, now: number): D1PreparedStatement[] {
  const day = new Date(now).toISOString().slice(0, 10);
  const statements = [
    db
      .prepare(
        'INSERT INTO visits_daily (day, event, page, lang, country, region_code, source, screen, pageviews, sessions) ' +
          'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9) ' +
          'ON CONFLICT (day, event, page, lang, country, region_code, source, screen) ' +
          'DO UPDATE SET pageviews = pageviews + 1, sessions = sessions + excluded.sessions',
      )
      .bind(day, v.event, v.page, v.lang, geo.country, geo.regionCode, v.source, v.screen, v.first ? 1 : 0),
  ];
  // City: only the first page of a session, by month, in its own table (no day, page, source, language or screen).
  if (v.event === 'pageview' && v.first && geo.city) {
    statements.push(
      db
        .prepare(
          'INSERT INTO visits_city_monthly (month, country, region_code, city, sessions) VALUES (?1, ?2, ?3, ?4, 1) ' +
            'ON CONFLICT (month, country, region_code, city) DO UPDATE SET sessions = sessions + 1',
        )
        .bind(day.slice(0, 7), geo.country, geo.regionCode, geo.city),
    );
  }
  return statements;
}

export async function recordVisit(db: D1Database, v: VisitEvent, geo: Geo, now = Date.now()): Promise<void> {
  await db.batch(visitStatements(db, v, geo, now));
}

export interface ChatStat {
  lang: string;
  intent: string;
  outcome: string;
}

/** One chat question: country and state only (never the city), intent and outcome (never the text). */
export async function recordChat(db: D1Database, c: ChatStat, geo: Geo, now = Date.now()): Promise<void> {
  const day = new Date(now).toISOString().slice(0, 10);
  await db
    .prepare(
      'INSERT INTO chat_daily (day, country, region_code, lang, intent, outcome, count) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1) ' +
        'ON CONFLICT (day, country, region_code, lang, intent, outcome) DO UPDATE SET count = count + 1',
    )
    .bind(day, geo.country, geo.regionCode, c.lang, c.intent, c.outcome)
    .run();
}

type Row = Record<string, string | number | null>;

export interface StatsReport {
  period: { from: string; to: string; city_months: { from: string; to: string } };
  totals: {
    pageviews: number;
    sessions: number;
    chat_opens: number;
    chat_sessions: number;
    /** Sessions that opened the chat / sessions. null without sessions. */
    chat_conversion: number | null;
    chat_questions: number;
  };
  by_day: Array<{ day: string; pageviews: number; sessions: number; chat_opens: number }>;
  countries: Array<{ country: string; sessions: number; pageviews: number }>;
  regions: Array<{ country: string; region_code: string; sessions: number; pageviews: number }>;
  /** Cities with at least min_city_sessions; the rest of each state is summed in other_cities. */
  cities: Array<{ country: string; region_code: string; city: string; sessions: number }>;
  other_cities: Array<{ country: string; region_code: string; sessions: number; cities: number }>;
  min_city_sessions: number;
  sources: Array<{ source: string; sessions: number; pageviews: number }>;
  pages: Array<{ page: string; sessions: number; pageviews: number }>;
  langs: Array<{ lang: string; sessions: number; pageviews: number }>;
  screens: Array<{ screen: string; sessions: number; pageviews: number }>;
  chat: {
    by_intent: Array<{ intent: string; count: number }>;
    by_outcome: Array<{ outcome: string; count: number }>;
    by_country: Array<{ country: string; intent: string; outcome: string; count: number }>;
  };
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));

/** Builds the /stats answer for [from, to] (inclusive days). Cities are counted by month: the months touching the period. */
export async function queryStats(db: D1Database, from: string, to: string, minCitySessions: number, topN = 25): Promise<StatsReport> {
  const pv = "event = 'pageview' AND day BETWEEN ?1 AND ?2";
  const all = async (sql: string, ...binds: unknown[]) => ((await db.prepare(sql).bind(...binds).all<Row>()).results ?? []) as Row[];
  const grouped = (col: string) =>
    all(`SELECT ${col}, SUM(sessions) AS sessions, SUM(pageviews) AS pageviews FROM visits_daily WHERE ${pv} GROUP BY ${col} ORDER BY sessions DESC, pageviews DESC LIMIT ${topN}`, from, to);

  const monthFrom = from.slice(0, 7);
  const monthTo = to.slice(0, 7);

  const [totals, byDay, countries, regions, sources, pages, langs, screens, cityRows, chatIntent, chatOutcome, chatCountry, chatTotal] = await Promise.all([
    all(
      "SELECT SUM(CASE WHEN event = 'pageview' THEN pageviews ELSE 0 END) AS pageviews, " +
        "SUM(CASE WHEN event = 'pageview' THEN sessions ELSE 0 END) AS sessions, " +
        "SUM(CASE WHEN event = 'chat_open' THEN pageviews ELSE 0 END) AS chat_opens, " +
        "SUM(CASE WHEN event = 'chat_open' THEN sessions ELSE 0 END) AS chat_sessions " +
        'FROM visits_daily WHERE day BETWEEN ?1 AND ?2',
      from,
      to,
    ),
    all(
      "SELECT day, SUM(CASE WHEN event = 'pageview' THEN pageviews ELSE 0 END) AS pageviews, " +
        "SUM(CASE WHEN event = 'pageview' THEN sessions ELSE 0 END) AS sessions, " +
        "SUM(CASE WHEN event = 'chat_open' THEN pageviews ELSE 0 END) AS chat_opens " +
        'FROM visits_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY day ORDER BY day',
      from,
      to,
    ),
    grouped('country'),
    all(
      `SELECT country, region_code, SUM(sessions) AS sessions, SUM(pageviews) AS pageviews FROM visits_daily WHERE ${pv} AND region_code <> '' ` +
        `GROUP BY country, region_code ORDER BY sessions DESC, pageviews DESC LIMIT ${topN}`,
      from,
      to,
    ),
    grouped('source'),
    grouped('page'),
    grouped('lang'),
    grouped('screen'),
    all(
      'SELECT country, region_code, city, SUM(sessions) AS sessions FROM visits_city_monthly WHERE month BETWEEN ?1 AND ?2 ' +
        'GROUP BY country, region_code, city ORDER BY sessions DESC',
      monthFrom,
      monthTo,
    ),
    all('SELECT intent, SUM(count) AS count FROM chat_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY intent ORDER BY count DESC', from, to),
    all('SELECT outcome, SUM(count) AS count FROM chat_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY outcome ORDER BY count DESC', from, to),
    all(
      `SELECT country, intent, outcome, SUM(count) AS count FROM chat_daily WHERE day BETWEEN ?1 AND ?2 GROUP BY country, intent, outcome ORDER BY count DESC LIMIT ${topN * 4}`,
      from,
      to,
    ),
    all('SELECT SUM(count) AS count FROM chat_daily WHERE day BETWEEN ?1 AND ?2', from, to),
  ]);

  // Re-identification guard: a city appears by name only with enough sessions; the rest is summed per state.
  const cities: StatsReport['cities'] = [];
  const others = new Map<string, { country: string; region_code: string; sessions: number; cities: number }>();
  for (const r of cityRows) {
    const row = { country: String(r.country), region_code: String(r.region_code), city: String(r.city), sessions: num(r.sessions) };
    if (row.sessions >= minCitySessions && cities.length < topN) {
      cities.push(row);
    } else {
      const key = `${row.country}|${row.region_code}`;
      const o = others.get(key) ?? { country: row.country, region_code: row.region_code, sessions: 0, cities: 0 };
      o.sessions += row.sessions;
      o.cities += 1;
      others.set(key, o);
    }
  }

  const t = totals[0] ?? {};
  const sessions = num(t.sessions);
  const chatSessions = num(t.chat_sessions);
  const counts = <K extends string>(rows: Row[], key: K) =>
    rows.map((r) => ({ [key]: String(r[key]), sessions: num(r.sessions), pageviews: num(r.pageviews) })) as Array<
      { [P in K]: string } & { sessions: number; pageviews: number }
    >;

  return {
    period: { from, to, city_months: { from: monthFrom, to: monthTo } },
    totals: {
      pageviews: num(t.pageviews),
      sessions,
      chat_opens: num(t.chat_opens),
      chat_sessions: chatSessions,
      chat_conversion: sessions > 0 ? Math.round((chatSessions / sessions) * 1000) / 1000 : null,
      chat_questions: num(chatTotal[0]?.count),
    },
    by_day: byDay.map((r) => ({ day: String(r.day), pageviews: num(r.pageviews), sessions: num(r.sessions), chat_opens: num(r.chat_opens) })),
    countries: counts(countries, 'country'),
    regions: regions.map((r) => ({ country: String(r.country), region_code: String(r.region_code), sessions: num(r.sessions), pageviews: num(r.pageviews) })),
    cities,
    other_cities: [...others.values()].sort((a, b) => b.sessions - a.sessions),
    min_city_sessions: minCitySessions,
    sources: counts(sources, 'source'),
    pages: counts(pages, 'page'),
    langs: counts(langs, 'lang'),
    screens: counts(screens, 'screen'),
    chat: {
      by_intent: chatIntent.map((r) => ({ intent: String(r.intent), count: num(r.count) })),
      by_outcome: chatOutcome.map((r) => ({ outcome: String(r.outcome), count: num(r.count) })),
      by_country: chatCountry.map((r) => ({ country: String(r.country), intent: String(r.intent), outcome: String(r.outcome), count: num(r.count) })),
    },
  };
}
