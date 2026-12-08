/**
 * Local D1 (Miniflare state under worker/.wrangler) through `wrangler d1 execute --local --env local`.
 * No Cloudflare login needed. Vectors are not stored: the local Worker embeds chunks in memory.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { ChunkStore } from './ingest-core.js';
import type { ChunkRecord } from './kb.js';
import { inlineUpsert, sqlLiteral } from './sql.js';

const run = promisify(execFile);
const JsonOut = z.array(z.object({ results: z.array(z.record(z.string(), z.unknown())).default([]) }).loose());

export class LocalD1Store implements ChunkStore {
  constructor(
    private readonly workerDir: string,
    private readonly databaseName: string,
  ) {}

  private async wrangler(args: string[]): Promise<string> {
    const { stdout } = await run('npx', ['wrangler', 'd1', 'execute', this.databaseName, '--local', '--env', 'local', ...args], {
      cwd: this.workerDir,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    return stdout;
  }

  private async select(sql: string): Promise<Array<Record<string, unknown>>> {
    const out = await this.wrangler(['--json', '--command', sql]);
    return JsonOut.parse(JSON.parse(out)).flatMap((r) => r.results);
  }

  private async execFile(statements: string[]): Promise<void> {
    if (statements.length === 0) return;
    const dir = await mkdtemp(join(tmpdir(), 'jarvis-ingest-'));
    try {
      const file = join(dir, 'batch.sql');
      await writeFile(file, statements.join('\n'), 'utf8');
      await this.wrangler(['--file', file, '--yes']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async listHashes(): Promise<Map<string, string>> {
    const rows = await this.select('SELECT id, content_hash FROM chunks');
    return new Map(rows.map((r) => [String(r.id), String(r.content_hash)]));
  }

  async upsertChunks(chunks: readonly ChunkRecord[], updatedAt: string): Promise<void> {
    await this.execFile(chunks.map((c) => inlineUpsert(c, updatedAt)));
  }

  async deleteChunks(ids: readonly string[]): Promise<void> {
    await this.execFile([`DELETE FROM chunks WHERE id IN (${ids.map(sqlLiteral).join(', ')});`]);
  }

  async getMeta(key: string): Promise<string | null> {
    const rows = await this.select(`SELECT value FROM kb_meta WHERE key = ${sqlLiteral(key)}`);
    return rows[0] ? String(rows[0].value) : null;
  }

  async setMeta(entries: Record<string, string>): Promise<void> {
    await this.execFile(
      Object.entries(entries).map(
        ([k, v]) =>
          `INSERT INTO kb_meta (key, value) VALUES (${sqlLiteral(k)}, ${sqlLiteral(v)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
      ),
    );
  }
}
