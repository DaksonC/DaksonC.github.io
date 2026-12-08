import { contentTerms } from '../../../shared/text.js';

/**
 * Builds an FTS5 MATCH expression from a free-text question: content terms only, each quoted (so FTS5 syntax
 * in the input is inert), prefix-matched when long enough, joined with OR. Returns null when nothing is left.
 */
export function buildFtsQuery(question: string, maxTerms = 12): { match: string; terms: string[] } | null {
  const terms = contentTerms(question)
    .map((t) => t.replace(/"/g, ''))
    .filter(Boolean)
    .slice(0, maxTerms);
  if (terms.length === 0) return null;
  return { match: terms.map((t) => (t.length >= 3 ? `"${t}"*` : `"${t}"`)).join(' OR '), terms };
}

export async function ftsSearch(
  db: D1Database,
  match: string,
  lang: string,
  limit: number,
): Promise<Array<{ id: string; bm25: number }>> {
  const { results } = await db
    .prepare(
      'SELECT c.id AS id, bm25(chunks_fts, 2.0, 1.0) AS bm25 FROM chunks_fts ' +
        'JOIN chunks c ON c.rowid = chunks_fts.rowid ' +
        'WHERE chunks_fts MATCH ?1 AND c.lang = ?2 ORDER BY bm25 LIMIT ?3',
    )
    .bind(match, lang, limit)
    .all<{ id: string; bm25: number }>();
  return results;
}
