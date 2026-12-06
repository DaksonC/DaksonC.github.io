import type { ChunkRecord } from './kb.js';

export const CHUNK_COLUMNS = [
  'id',
  'doc_id',
  'lang',
  'section',
  'title',
  'heading',
  'source_url',
  'path',
  'position',
  'text',
  'content_hash',
  'updated_at',
] as const;

/** Upsert with parameters (?1..?12). ON CONFLICT DO UPDATE fires the UPDATE trigger, which keeps FTS5 in sync. */
export const UPSERT_CHUNK_SQL =
  `INSERT INTO chunks (${CHUNK_COLUMNS.join(', ')}) VALUES (${CHUNK_COLUMNS.map((_, i) => `?${i + 1}`).join(', ')}) ` +
  `ON CONFLICT(id) DO UPDATE SET ${CHUNK_COLUMNS.filter((c) => c !== 'id')
    .map((c) => `${c} = excluded.${c}`)
    .join(', ')}`;

export function chunkParams(c: ChunkRecord, updatedAt: string): Array<string | number> {
  return [c.id, c.doc_id, c.lang, c.section, c.title, c.heading, c.source_url, c.path, c.position, c.text, c.content_hash, updatedAt];
}

/** SQL literal for the local (wrangler --file) path, where parameters are not available. */
export function sqlLiteral(v: string | number): string {
  return typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`;
}

/** Inline the parameters of UPSERT_CHUNK_SQL. Single replace pass, so placeholders inside values are never touched. */
export function inlineUpsert(c: ChunkRecord, updatedAt: string): string {
  const params = chunkParams(c, updatedAt);
  return UPSERT_CHUNK_SQL.replace(/\?(\d+)/g, (_, n: string) => sqlLiteral(params[Number(n) - 1]!)) + ';';
}
