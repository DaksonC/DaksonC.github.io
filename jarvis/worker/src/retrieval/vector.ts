import { cosine, mockEmbed } from '../../../shared/mock-embedder.js';
import type { VectorizeLike } from '../env.js';
import { getChunksByLang } from './store.js';

export interface VectorHit {
  id: string;
  score: number;
}

export interface VectorIndex {
  readonly name: string;
  query(vector: number[], lang: string, topK: number): Promise<VectorHit[]>;
}

export class VectorizeIndex implements VectorIndex {
  readonly name = 'vectorize';
  constructor(private readonly index: VectorizeLike) {}

  async query(vector: number[], lang: string, topK: number): Promise<VectorHit[]> {
    // Filtering on `lang` needs the metadata index created in SETUP.md (step 4).
    const res = await this.index.query(vector, { topK, filter: { lang }, returnMetadata: 'none' });
    return res.matches.map((m) => ({ id: m.id, score: m.score }));
  }
}

/**
 * In-memory stand-in for Vectorize, for local development without Cloudflare access. Embeds every chunk of the
 * language from D1 with the mock embedder, cached per isolate and per knowledge base version.
 */
export class MemoryIndex implements VectorIndex {
  readonly name = 'memory';
  private static cache = new Map<string, Array<{ id: string; vector: number[] }>>();

  constructor(
    private readonly db: D1Database,
    private readonly kbVersion: string,
  ) {}

  async query(vector: number[], lang: string, topK: number): Promise<VectorHit[]> {
    const key = `${this.kbVersion}:${lang}`;
    let rows = MemoryIndex.cache.get(key);
    if (!rows) {
      rows = (await getChunksByLang(this.db, lang)).map((c) => ({ id: c.id, vector: mockEmbed(c.text) }));
      MemoryIndex.cache.set(key, rows);
    }
    return rows
      .map((r) => ({ id: r.id, score: cosine(vector, r.vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}
