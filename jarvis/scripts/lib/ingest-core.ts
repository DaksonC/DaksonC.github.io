import { kbVersion, type ChunkRecord } from './kb.js';

/** Where chunk rows live (D1). */
export interface ChunkStore {
  /** chunk id -> content hash, for everything currently stored. */
  listHashes(): Promise<Map<string, string>>;
  upsertChunks(chunks: readonly ChunkRecord[], updatedAt: string): Promise<void>;
  deleteChunks(ids: readonly string[]): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(entries: Record<string, string>): Promise<void>;
}

export interface VectorItem {
  id: string;
  values: number[];
  metadata: { doc_id: string; lang: string; section: string };
}

/** Where vectors live (Vectorize). Absent in local mode, where the Worker embeds in memory. */
export interface VectorSink {
  upsert(items: readonly VectorItem[]): Promise<void>;
  delete(ids: readonly string[]): Promise<void>;
}

export interface Embedder {
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}

export interface SyncPlan {
  upsert: ChunkRecord[];
  delete: string[];
  unchanged: number;
}

/** Diff between what is stored and what the knowledge folder produces. Pure, so it is easy to test. */
export function planSync(existing: ReadonlyMap<string, string>, desired: readonly ChunkRecord[]): SyncPlan {
  const desiredIds = new Set(desired.map((c) => c.id));
  const upsert = desired.filter((c) => existing.get(c.id) !== c.content_hash);
  const del = [...existing.keys()].filter((id) => !desiredIds.has(id)).sort();
  return { upsert, delete: del, unchanged: desired.length - upsert.length };
}

export interface IngestResult {
  version: string;
  previousVersion: string | null;
  upserted: number;
  deleted: number;
  unchanged: number;
  total: number;
  dryRun: boolean;
}

export interface IngestDeps {
  store: ChunkStore;
  vectors?: VectorSink;
  embedder?: Embedder;
  batchSize: number;
  now: () => Date;
  dryRun?: boolean;
  log?: (msg: string) => void;
}

/**
 * Idempotent sync: only chunks whose content hash changed are embedded and written; chunks of deleted files
 * are removed from D1 and Vectorize; the version is rewritten only when something changed.
 */
export async function ingest(desired: readonly ChunkRecord[], deps: IngestDeps): Promise<IngestResult> {
  const log = deps.log ?? (() => {});
  if (deps.vectors && !deps.embedder) throw new Error('a vector sink needs an embedder');

  const existing = await deps.store.listHashes();
  const plan = planSync(existing, desired);
  const version = await kbVersion(desired);
  const previousVersion = await deps.store.getMeta('kb_version');
  const result: IngestResult = {
    version,
    previousVersion,
    upserted: plan.upsert.length,
    deleted: plan.delete.length,
    unchanged: plan.unchanged,
    total: desired.length,
    dryRun: Boolean(deps.dryRun),
  };
  log(`plan: ${plan.upsert.length} to upsert, ${plan.delete.length} to delete, ${plan.unchanged} unchanged`);
  if (deps.dryRun) return result;

  const updatedAt = deps.now().toISOString();
  for (let i = 0; i < plan.upsert.length; i += deps.batchSize) {
    const batch = plan.upsert.slice(i, i + deps.batchSize);
    if (deps.vectors && deps.embedder) {
      const vectors = await deps.embedder.embed(batch.map((c) => c.text));
      if (vectors.length !== batch.length) throw new Error(`embedder returned ${vectors.length} for ${batch.length}`);
      for (const v of vectors) {
        if (v.length !== deps.embedder.dimensions) throw new Error(`embedding has ${v.length} dims`);
      }
      await deps.vectors.upsert(
        batch.map((c, j) => ({
          id: c.id,
          values: vectors[j]!,
          metadata: { doc_id: c.doc_id, lang: c.lang, section: c.section },
        })),
      );
    }
    await deps.store.upsertChunks(batch, updatedAt);
    log(`upserted ${Math.min(i + deps.batchSize, plan.upsert.length)}/${plan.upsert.length}`);
  }

  if (plan.delete.length > 0) {
    // Vectors first: a vector without a row is ignored at query time; the reverse would be a dangling hit.
    await deps.vectors?.delete(plan.delete);
    await deps.store.deleteChunks(plan.delete);
    log(`deleted ${plan.delete.length}`);
  }

  const changed = plan.upsert.length > 0 || plan.delete.length > 0 || previousVersion !== version;
  if (changed) {
    await deps.store.setMeta({
      kb_version: version,
      kb_updated_at: updatedAt,
      kb_chunk_count: String(desired.length),
    });
  }
  return result;
}
