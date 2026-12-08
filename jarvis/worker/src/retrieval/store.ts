export interface ChunkRow {
  id: string;
  doc_id: string;
  lang: string;
  title: string;
  heading: string;
  source_url: string;
  text: string;
}

const COLUMNS = 'id, doc_id, lang, title, heading, source_url, text';

export async function getChunks(db: D1Database, ids: readonly string[]): Promise<Map<string, ChunkRow>> {
  if (ids.length === 0) return new Map();
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM chunks WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(', ')})`)
    .bind(...ids)
    .all<ChunkRow>();
  return new Map(results.map((r) => [r.id, r]));
}

export async function getChunksByLang(db: D1Database, lang: string): Promise<ChunkRow[]> {
  const { results } = await db.prepare(`SELECT ${COLUMNS} FROM chunks WHERE lang = ?1`).bind(lang).all<ChunkRow>();
  return results;
}

export async function getKbMeta(db: D1Database): Promise<Record<string, string>> {
  const { results } = await db.prepare('SELECT key, value FROM kb_meta').all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}
