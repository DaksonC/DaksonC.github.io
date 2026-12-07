-- Anonymous visit and chat statistics (ADR-001 §3.10). Every row is a group of visits, never a person:
-- no IP, User-Agent, coordinates, postal code, cookie or visitor id, and no hash of any of them.
-- scripts/test/migrations.test.ts fails if a stats table gains such a column, or if city shows up anywhere
-- other than visits_city_monthly.

-- Page views and chat opens per day. event: 'pageview' | 'chat_open'.
-- pageviews counts every event; sessions counts the first event of that kind in a browser session.
CREATE TABLE IF NOT EXISTS visits_daily (
  day          TEXT NOT NULL,              -- YYYY-MM-DD (UTC)
  event        TEXT NOT NULL,
  page         TEXT NOT NULL,              -- closed list: '/', '/pt/', '/about/', '/pt/sobre/'
  lang         TEXT NOT NULL,              -- 'en' | 'pt'
  country      TEXT NOT NULL,              -- ISO 3166-1 alpha-2, or 'XX' when unknown
  region_code  TEXT NOT NULL,              -- state code (e.g. 'SC'), or '' when unknown
  source       TEXT NOT NULL,              -- closed list: linkedin, google, github, bing, ia, direto, outro
  screen       TEXT NOT NULL,              -- 'mobile' | 'desktop'
  pageviews    INTEGER NOT NULL DEFAULT 0,
  sessions     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, page, lang, country, region_code, source, screen)
) WITHOUT ROWID;

-- Sessions per city per MONTH, deliberately not crossed with day, page, source, language, screen or the chat:
-- a small city + one day + LinkedIn could point to a person. Only the first page of a session counts.
-- GET /stats shows a city by name only from STATS_MIN_CITY_SESSIONS sessions in the period.
CREATE TABLE IF NOT EXISTS visits_city_monthly (
  month        TEXT NOT NULL,              -- YYYY-MM (UTC)
  country      TEXT NOT NULL,
  region_code  TEXT NOT NULL,
  city         TEXT NOT NULL,
  sessions     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (month, country, region_code, city)
) WITHOUT ROWID;

-- Chat questions per day by intent and outcome. Never the text, never the city. Evals are not counted.
CREATE TABLE IF NOT EXISTS chat_daily (
  day          TEXT NOT NULL,
  country      TEXT NOT NULL,
  region_code  TEXT NOT NULL,
  lang         TEXT NOT NULL,
  intent       TEXT NOT NULL,              -- career | personal | private | out_of_scope | injection
  outcome      TEXT NOT NULL,              -- meta.outcome
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, country, region_code, lang, intent, outcome)
) WITHOUT ROWID;
