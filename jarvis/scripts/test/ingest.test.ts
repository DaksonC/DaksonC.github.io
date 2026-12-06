import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ingest, planSync, type ChunkStore, type Embedder, type VectorItem, type VectorSink } from '../lib/ingest-core.js';
import { kbVersion, loadKnowledge, type ChunkRecord } from '../lib/kb.js';
import { inlineUpsert } from '../lib/sql.js';

const ROOT = join(import.meta.dirname, '..', '..');
const OPTS = { targetChars: 900, maxChars: 1500 };

class MemoryStore implements ChunkStore {
  rows = new Map<string, ChunkRecord & { updated_at: string }>();
  meta = new Map<string, string>();
  writes = 0;
  async listHashes() {
    return new Map([...this.rows].map(([id, r]) => [id, r.content_hash]));
  }
  async upsertChunks(chunks: readonly ChunkRecord[], updatedAt: string) {
    for (const c of chunks) this.rows.set(c.id, { ...c, updated_at: updatedAt });
    this.writes += chunks.length;
  }
  async deleteChunks(ids: readonly string[]) {
    for (const id of ids) this.rows.delete(id);
  }
  async getMeta(key: string) {
    return this.meta.get(key) ?? null;
  }
  async setMeta(entries: Record<string, string>) {
    for (const [k, v] of Object.entries(entries)) this.meta.set(k, v);
  }
}

class MemoryVectors implements VectorSink {
  items = new Map<string, VectorItem>();
  async upsert(items: readonly VectorItem[]) {
    for (const i of items) this.items.set(i.id, i);
  }
  async delete(ids: readonly string[]) {
    for (const id of ids) this.items.delete(id);
  }
}

const fakeEmbedder: Embedder & { calls: number } = {
  dimensions: 4,
  calls: 0,
  async embed(texts) {
    this.calls += texts.length;
    return texts.map((t) => [t.length, 1, 0, 0]);
  },
};

function deps(store: MemoryStore, vectors: MemoryVectors) {
  return { store, vectors, embedder: fakeEmbedder, batchSize: 7, now: () => new Date('2026-12-06T12:00:00Z') };
}

describe('loadKnowledge (real knowledge base)', () => {
  it('produces unique ids, valid metadata and never indexes TODO comments', async () => {
    const chunks = await loadKnowledge(join(ROOT, 'knowledge'), OPTS, ROOT);
    expect(chunks.length).toBeGreaterThan(20);
    expect(new Set(chunks.map((c) => c.id)).size).toBe(chunks.length);
    for (const c of chunks) {
      expect(c.text).not.toMatch(/TODO|<!--/);
      expect(c.source_url).toMatch(/^https:\/\/daksonc\.github\.io\//);
      expect(c.path).toMatch(new RegExp(`^knowledge/${c.lang}/`));
    }
    // every document exists in both languages
    const docs = (lang: string) => new Set(chunks.filter((c) => c.lang === lang).map((c) => c.doc_id));
    expect([...docs('pt')].sort()).toEqual([...docs('en')].sort());
  });

  it('is stable across runs (same ids, hashes and version)', async () => {
    const a = await loadKnowledge(join(ROOT, 'knowledge'), OPTS, ROOT);
    const b = await loadKnowledge(join(ROOT, 'knowledge'), OPTS, ROOT);
    expect(b).toEqual(a);
    expect(await kbVersion(b)).toBe(await kbVersion(a));
  });
});

describe('ingest', () => {
  it('is idempotent: a second run writes and embeds nothing and keeps the version', async () => {
    const chunks = await loadKnowledge(join(ROOT, 'knowledge'), OPTS, ROOT);
    const store = new MemoryStore();
    const vectors = new MemoryVectors();
    fakeEmbedder.calls = 0;

    const first = await ingest(chunks, deps(store, vectors));
    expect(first.upserted).toBe(chunks.length);
    expect(vectors.items.size).toBe(chunks.length);
    expect(store.meta.get('kb_version')).toBe(first.version);
    const embedded = fakeEmbedder.calls;
    const writes = store.writes;
    const updatedAt = store.meta.get('kb_updated_at');

    const second = await ingest(chunks, { ...deps(store, vectors), now: () => new Date('2027-01-01T00:00:00Z') });
    expect(second).toMatchObject({ upserted: 0, deleted: 0, unchanged: chunks.length, version: first.version });
    expect(fakeEmbedder.calls).toBe(embedded);
    expect(store.writes).toBe(writes);
    expect(store.meta.get('kb_updated_at')).toBe(updatedAt);
  });

  it('re-embeds only changed chunks and removes chunks of deleted files', async () => {
    const chunks = await loadKnowledge(join(ROOT, 'knowledge'), OPTS, ROOT);
    const store = new MemoryStore();
    const vectors = new MemoryVectors();
    await ingest(chunks, deps(store, vectors));

    const removedPath = 'knowledge/en/pessoal.md';
    const changed = chunks
      .filter((c) => c.path !== removedPath)
      .map((c, i) => (i === 0 ? { ...c, text: `${c.text} (edited)`, content_hash: 'changed' } : c));
    const removed = chunks.filter((c) => c.path === removedPath).length;

    const result = await ingest(changed, deps(store, vectors));
    expect(result).toMatchObject({ upserted: 1, deleted: removed });
    expect(store.rows.size).toBe(changed.length);
    expect(vectors.items.size).toBe(changed.length);
    expect([...store.rows.values()].some((r) => r.path === removedPath)).toBe(false);
    expect(store.meta.get('kb_chunk_count')).toBe(String(changed.length));
  });

  it('dry run writes nothing', async () => {
    const chunks = await loadKnowledge(join(ROOT, 'knowledge'), OPTS, ROOT);
    const store = new MemoryStore();
    const vectors = new MemoryVectors();
    const r = await ingest(chunks, { ...deps(store, vectors), dryRun: true });
    expect(r.upserted).toBe(chunks.length);
    expect(store.rows.size).toBe(0);
    expect(vectors.items.size).toBe(0);
  });
});

describe('planSync', () => {
  it('diffs by content hash', () => {
    const c = (id: string, h: string) => ({ id, content_hash: h }) as ChunkRecord;
    const plan = planSync(new Map([['a', '1'], ['b', '2'], ['z', '9']]), [c('a', '1'), c('b', '3'), c('c', '4')]);
    expect(plan.upsert.map((x) => x.id)).toEqual(['b', 'c']);
    expect(plan.delete).toEqual(['z']);
    expect(plan.unchanged).toBe(1);
  });
});

describe('inlineUpsert', () => {
  it('escapes quotes and keeps placeholders inside values untouched', () => {
    const record: ChunkRecord = {
      id: 'x', doc_id: 'd', lang: 'en', section: 's', title: 't', heading: 'h',
      source_url: 'https://daksonc.github.io/', path: 'knowledge/en/d.md', position: 0, text: "it's ?3", content_hash: 'c',
    };
    const sql = inlineUpsert(record, 'now');
    expect(sql).toContain("'it''s ?3'");
  });
});
