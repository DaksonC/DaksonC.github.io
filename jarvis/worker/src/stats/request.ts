/**
 * What /visit and /chat read from the request for the statistics. Everything here lives only in memory for the
 * duration of the request: the User-Agent only feeds the robot filter, and postal code, latitude and longitude are
 * never read at all.
 */

/** Substrings of User-Agents that are not people. Case-insensitive. */
const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|headless|phantomjs|puppeteer|playwright|selenium|lighthouse|pagespeed|preview|facebookexternalhit|embedly|curl\/|wget\/|python|httpclient|okhttp|go-http-client|java\/|node-fetch|axios|undici|postman|insomnia|scrapy|feedfetcher|monitor|uptime|pingdom|statuscake/i;

export interface CfLike {
  country?: unknown;
  region?: unknown;
  regionCode?: unknown;
  city?: unknown;
  verifiedBotCategory?: unknown;
  botManagement?: { verifiedBot?: unknown } | null;
}

/** True for an empty or known-robot User-Agent, or a request Cloudflare marks as a verified bot. */
export function isBot(userAgent: string | null, cf: CfLike | undefined): boolean {
  const ua = (userAgent ?? '').trim();
  if (!ua || BOT_UA.test(ua)) return true;
  if (typeof cf?.verifiedBotCategory === 'string' && cf.verifiedBotCategory !== '') return true;
  if (cf?.botManagement?.verifiedBot === true) return true;
  return false;
}

export interface Geo {
  /** ISO 3166-1 alpha-2, or "XX" when unknown (also Tor "T1" and anything malformed). */
  country: string;
  /** State/region code such as "SC", or "" when unknown. */
  regionCode: string;
  /** City name, or "" when unknown. Stored only in visits_city_monthly. */
  city: string;
}

/** Country, state and city from request.cf. Postal code and coordinates are deliberately not read. */
export function geoFrom(cf: CfLike | undefined, fallback?: Partial<Geo>): Geo {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const country = str(cf?.country).toUpperCase() || (fallback?.country ?? '');
  const regionCode = str(cf?.regionCode).toUpperCase() || (fallback?.regionCode ?? '');
  const city = str(cf?.city) || (fallback?.city ?? '');
  const okCountry = /^[A-Z]{2}$/.test(country) && country !== 'T1' && country !== 'XX';
  return {
    country: okCountry ? country : 'XX',
    regionCode: okCountry && /^[A-Z0-9]{1,3}$/.test(regionCode) ? regionCode : '',
    // Letters (any script), spaces, dots, apostrophes and hyphens only: a city name, never anything else.
    city: okCountry && city.length <= 80 && /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u.test(city) ? city : '',
  };
}

/** YYYY-MM-DD in UTC. */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}
