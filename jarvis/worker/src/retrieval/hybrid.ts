import { termOverlap } from '../../../shared/text.js';
import type { RetrievedChunk } from '../schemas.js';
import type { QueryEmbedder } from './embeddings.js';
import { buildFtsQuery, ftsSearch } from './fts.js';
import { reciprocalRankFusion } from './rrf.js';
import { getChunks } from './store.js';
import type { VectorIndex } from './vector.js';

export interface HybridOptions {
  candidates: number;
  topK: number;
  rrfK: number;
  minVectorScore: number;
  minTermOverlap: number;
}

export interface HybridResult {
  query_terms: string[];
  chunks: RetrievedChunk[];
  sufficient: boolean;
  /** Set when one retriever failed and the answer used the other one only (ADR §3.9: Vectorize down -> keywords). */
  degraded: string | null;
  timings: { embed: number; vector: number; fts: number; fuse: number; fetch: number };
}

export interface Retriever {
  retrieve(question: string, lang: string): Promise<HybridResult>;
}

/** Vector search (Vectorize) + keyword search (D1 FTS5), fused with RRF, then the "enough evidence" gate. */
export class HybridRetriever implements Retriever {
  constructor(
    private readonly db: D1Database,
    private readonly embedder: QueryEmbedder,
    private readonly index: VectorIndex,
    private readonly opts: HybridOptions,
  ) {}

  async retrieve(question: string, lang: string): Promise<HybridResult> {
    const fts = buildFtsQuery(question);
    const timings = { embed: 0, vector: 0, fts: 0, fuse: 0, fetch: 0 };
    const errors: string[] = [];

    const vectorTask = (async () => {
      let t = Date.now();
      const v = await this.embedder.embed(question);
      timings.embed = Date.now() - t;
      t = Date.now();
      const hits = await this.index.query(v, lang, this.opts.candidates);
      timings.vector = Date.now() - t;
      return hits;
    })().catch((err: unknown) => {
      errors.push(`vector: ${errorMessage(err)}`);
      return [];
    });

    const ftsTask = (async () => {
      if (!fts) return [];
      const t = Date.now();
      const hits = await ftsSearch(this.db, fts.match, lang, this.opts.candidates);
      timings.fts = Date.now() - t;
      return hits;
    })().catch((err: unknown) => {
      errors.push(`fts: ${errorMessage(err)}`);
      return [];
    });

    const [vectorHits, ftsHits] = await Promise.all([vectorTask, ftsTask]);
    if (errors.length === 2) throw new Error(`retrieval failed (${errors.join('; ')})`);

    let t = Date.now();
    const fused = reciprocalRankFusion([vectorHits.map((h) => h.id), ftsHits.map((h) => h.id)], this.opts.rrfK).slice(
      0,
      this.opts.topK,
    );
    timings.fuse = Date.now() - t;

    t = Date.now();
    const rows = await getChunks(this.db, fused.map((f) => f.id));
    timings.fetch = Date.now() - t;

    const vectorScore = new Map(vectorHits.map((h) => [h.id, h.score]));
    const chunks: RetrievedChunk[] = [];
    for (const f of fused) {
      const row = rows.get(f.id);
      if (!row) continue; // vector without a row (mid-ingestion): skip
      chunks.push({
        n: chunks.length + 1,
        id: row.id,
        doc_id: row.doc_id,
        title: row.title,
        heading: row.heading,
        source_url: row.source_url,
        text: row.text,
        scores: {
          rrf: round(f.score),
          vector: vectorScore.has(f.id) ? round(vectorScore.get(f.id)!) : null,
          vector_rank: f.ranks[0] ?? null,
          fts_rank: f.ranks[1] ?? null,
          overlap: round(termOverlap(question, row.text)),
        },
      });
    }

    const sufficient = chunks.some(
      (c) => (c.scores.vector ?? -1) >= this.opts.minVectorScore || c.scores.overlap >= this.opts.minTermOverlap,
    );
    return {
      query_terms: fts?.terms ?? [],
      chunks,
      sufficient,
      degraded: errors.length ? errors.join('; ') : null,
      timings,
    };
  }
}

function round(x: number): number {
  return Math.round(x * 10000) / 10000;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
