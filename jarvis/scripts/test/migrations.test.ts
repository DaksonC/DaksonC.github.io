import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Anonymity by construction (ADR-001 §3.10): reads every D1 migration and fails if a statistics table could hold
 * something that identifies a person, or if the city leaks out of its monthly table.
 */
const DIR = join(import.meta.dirname, '..', '..', 'worker', 'migrations');

/** table -> columns, from CREATE TABLE and ALTER TABLE ... ADD COLUMN in every migration, in order. */
export function parseSchema(sqlFiles: string[]): Map<string, string[]> {
  const tables = new Map<string, string[]>();
  for (const raw of sqlFiles) {
    const sql = raw.replace(/--[^\n]*/g, '');
    for (const m of sql.matchAll(/CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?\s*(?:USING\s+\w+\s*)?\(([\s\S]*?)\)\s*(?:WITHOUT\s+ROWID\s*)?;/gi)) {
      const cols = splitTopLevel(m[2]!)
        .map((d) => d.trim())
        .filter((d) => d && !/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)\b/i.test(d))
        .map((d) => d.split(/\s+/)[0]!.replace(/["`]/g, '').toLowerCase());
      tables.set(m[1]!.toLowerCase(), cols);
    }
    for (const m of sql.matchAll(/ALTER\s+TABLE\s+["`]?(\w+)["`]?\s+ADD\s+(?:COLUMN\s+)?["`]?(\w+)/gi)) {
      const t = m[1]!.toLowerCase();
      tables.set(t, [...(tables.get(t) ?? []), m[2]!.toLowerCase()]);
    }
  }
  return tables;
}

function splitTopLevel(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const STATS_TABLE = /^(visits_|chat_daily$|stats_)/;
const IDENTIFYING = /(^|_)(ip|ips|ip_hash|user_agent|useragent|ua|lat|latitude|lon|lng|longitude|coords?|postal|postal_code|postcode|zip|zipcode|cep|visitor|visitor_id|cookie|fingerprint|session_id|sid|user_id|uid|device_id|email|message|text|question)($|_)/;
const CITY_TABLE = 'visits_city_monthly';
const NOT_WITH_CITY = ['day', 'date', 'page', 'path', 'source', 'referrer', 'utm_source', 'lang', 'language', 'screen', 'event', 'intent', 'outcome', 'hour'];

export function schemaViolations(tables: Map<string, string[]>): string[] {
  const problems: string[] = [];
  for (const [table, cols] of tables) {
    for (const c of cols) {
      if (STATS_TABLE.test(table) && IDENTIFYING.test(c)) problems.push(`${table}.${c}: identifying column in a statistics table`);
      if (/(^|_)city($|_)/.test(c) && table !== CITY_TABLE) problems.push(`${table}.${c}: city outside ${CITY_TABLE}`);
    }
  }
  const cityCols = tables.get(CITY_TABLE);
  if (cityCols) for (const c of cityCols) if (NOT_WITH_CITY.includes(c)) problems.push(`${CITY_TABLE}.${c}: the city must not be crossed with ${c}`);
  return problems;
}

const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(DIR, f), 'utf8'));

describe('statistics schema stays anonymous', () => {
  const tables = parseSchema(files);

  it('finds the statistics tables', () => {
    expect(tables.get('visits_daily')).toEqual(['day', 'event', 'page', 'lang', 'country', 'region_code', 'source', 'screen', 'pageviews', 'sessions']);
    expect(tables.get('visits_city_monthly')).toEqual(['month', 'country', 'region_code', 'city', 'sessions']);
    expect(tables.get('chat_daily')).toEqual(['day', 'country', 'region_code', 'lang', 'intent', 'outcome', 'count']);
  });

  it('has no identifying column, and the city only in its monthly table', () => {
    expect(schemaViolations(tables)).toEqual([]);
  });

  it('catches the mistakes it exists for', () => {
    const bad = parseSchema([
      'CREATE TABLE visits_daily (day TEXT, ip_hash TEXT, user_agent TEXT, postal_code TEXT, lat REAL, visitor_id TEXT);',
      'CREATE TABLE chat_daily (day TEXT, city TEXT);',
      'CREATE TABLE visits_city_monthly (month TEXT, city TEXT, page TEXT, source TEXT);',
      'ALTER TABLE visits_daily ADD COLUMN lon REAL;',
    ]);
    const v = schemaViolations(bad);
    for (const expected of ['visits_daily.ip_hash', 'visits_daily.user_agent', 'visits_daily.postal_code', 'visits_daily.lat', 'visits_daily.visitor_id', 'visits_daily.lon', 'chat_daily.city', 'visits_city_monthly.page', 'visits_city_monthly.source']) {
      expect(v.some((p) => p.startsWith(expected))).toBe(true);
    }
  });
});
