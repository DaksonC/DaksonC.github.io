import { z } from 'zod';

/**
 * Anonymous visit statistics (ADR-001 §3.10). Every field is a closed list: free text from the browser never
 * reaches the database, so a row can only ever be one of a known, small set of groups.
 */
export const STATS_EVENTS = ['pageview', 'chat_open'] as const;
export const STATS_PAGES = ['/', '/pt/', '/about/', '/pt/sobre/'] as const;
export const STATS_LANGS = ['en', 'pt'] as const;
/** Normalized origin of the visit. "ia" = AI assistants and AI search (ChatGPT, Perplexity, Gemini, Copilot, Claude). */
export const STATS_SOURCES = ['linkedin', 'google', 'github', 'bing', 'ia', 'direto', 'outro'] as const;
export const STATS_SCREENS = ['mobile', 'desktop'] as const;

export const VisitEvent = z.strictObject({
  event: z.enum(STATS_EVENTS),
  page: z.enum(STATS_PAGES),
  lang: z.enum(STATS_LANGS),
  /** First event of this kind in the browser session (sessionStorage mark, never sent as an identifier). */
  first: z.boolean(),
  source: z.enum(STATS_SOURCES),
  screen: z.enum(STATS_SCREENS),
});
export type VisitEvent = z.infer<typeof VisitEvent>;

const isoDay = z.iso.date();

/** GET /stats?from=YYYY-MM-DD&to=YYYY-MM-DD. At most a year, from <= to. */
export const StatsQuery = z
  .strictObject({ from: isoDay, to: isoDay })
  .refine((q) => q.from <= q.to, { message: 'from must not be after to' })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, { message: 'period longer than 366 days' });
export type StatsQuery = z.infer<typeof StatsQuery>;
