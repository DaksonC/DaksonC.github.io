/**
 * Cloudflare REST backends for remote ingestion: D1 (rows + FTS), Vectorize (vectors), Workers AI (bge-m3).
 * Needs CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (Workers AI Read, D1 Edit, Vectorize Edit) and D1_DATABASE_ID.
 */
import { z } from 'zod';
import type { ChunkStore, Embedder, VectorItem, VectorSink } from './ingest-core.js';
import type { ChunkRecord } from './kb.js';
import { chunkParams, UPSERT_CHUNK_SQL } from './sql.js';

const API = 'https://api.cloudflare.com/client/v4';

export interface CloudflareCreds {
  accountId: string;
  apiToken: string;
}

const Envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ message: z.string() }).loose()).optional(),
  result: z.unknown(),
});

async function cfFetch(creds: CloudflareCreds, path: string, init: RequestInit): Promise<unknown> {
  const res = await fetch(`${API}/accounts/${creds.accountId}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${creds.apiToken}`, ...(init.headers ?? {}) },
  });
  const body = Envelope.safeParse(await res.json().catch(() => ({})));
  if (!res.ok || !body.success || !body.data.success) {
    const msg = body.success ? body.data.errors?.map((e) => e.message).join('; ') : 'invalid response';
    throw new Error(`Cloudflare API ${path.split('/').slice(0, 3).join('/')}: HTTP ${res.status} ${msg ?? ''}`);
  }
  return body.data.result;
}

const D1Result = z.array(z.object({ results: z.array(z.record(z.string(), z.unknown())).default([]) }).loose());

export class D1RestStore implements ChunkStore {
  constructor(
    private readonly creds: CloudflareCreds,
    private readonly databaseId: string,
  ) {}

  private async query(sql: string, params: Array<string | number> = []): Promise<Array<Record<string, unknown>>> {
    const result = await cfFetch(this.creds, `/d1/database/${this.databaseId}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    });
    return D1Result.parse(result).flatMap((r) => r.results);
  }

  async listHashes(): Promise<Map<string, string>> {
    const rows = await this.query('SELECT id, content_hash FROM chunks');
    return new Map(rows.map((r) => [String(r.id), String(r.content_hash)]));
  }

  async upsertChunks(chunks: readonly ChunkRecord[], updatedAt: string): Promise<void> {
    for (const c of chunks) await this.query(UPSERT_CHUNK_SQL, chunkParams(c, updatedAt));
  }

  async deleteChunks(ids: readonly string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 50) {
      const batch = ids.slice(i, i + 50);
      await this.query(`DELETE FROM chunks WHERE id IN (${batch.map(() => '?').join(', ')})`, batch);
    }
  }

  async getMeta(key: string): Promise<string | null> {
    const rows = await this.query('SELECT value FROM kb_meta WHERE key = ?', [key]);
    return rows[0] ? String(rows[0].value) : null;
  }

  async setMeta(entries: Record<string, string>): Promise<void> {
    for (const [key, value] of Object.entries(entries)) {
      await this.query('INSERT INTO kb_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
        key,
        value,
      ]);
    }
  }
}

export class VectorizeRestSink implements VectorSink {
  constructor(
    private readonly creds: CloudflareCreds,
    private readonly indexName: string,
  ) {}

  async upsert(items: readonly VectorItem[]): Promise<void> {
    const ndjson = items.map((i) => JSON.stringify(i)).join('\n');
    await cfFetch(this.creds, `/vectorize/v2/indexes/${this.indexName}/upsert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-ndjson' },
      body: ndjson,
    });
  }

  async delete(ids: readonly string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 100) {
      await cfFetch(this.creds, `/vectorize/v2/indexes/${this.indexName}/delete_by_ids`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ids.slice(i, i + 100) }),
      });
    }
  }
}

const EmbeddingResult = z.object({ data: z.array(z.array(z.number())) }).loose();

export class WorkersAiRestEmbedder implements Embedder {
  constructor(
    private readonly creds: CloudflareCreds,
    private readonly model: string,
    readonly dimensions: number,
  ) {}

  async embed(texts: readonly string[]): Promise<number[][]> {
    const result = await cfFetch(this.creds, `/ai/run/${this.model}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: texts }),
    });
    return EmbeddingResult.parse(result).data;
  }
}
