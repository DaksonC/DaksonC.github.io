/**
 * Ingestion (ADR-001 §3.3, §3.4): knowledge/ -> chunks -> embeddings (bge-m3) -> Vectorize + D1 (rows + FTS5).
 *
 *   npm run ingest                 # remote: Workers AI + Vectorize + D1 through the Cloudflare REST API
 *   npm run ingest:local           # local D1 only (wrangler --local), no login, for `npm run dev:local`
 *   ... -- --dry-run               # show the plan, write nothing
 *
 * Idempotent: unchanged chunks are skipped by content hash, chunks of deleted files are removed, and the
 * knowledge base version (kb_meta.kb_version) only changes when the content changes.
 * The privacy scan runs first and blocks ingestion on any finding.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { parsePrivateTerms } from '../shared/privacy.js';
import { D1RestStore, VectorizeRestSink, WorkersAiRestEmbedder } from './lib/cloudflare.js';
import { readJson } from './lib/fs.js';
import { ingest } from './lib/ingest-core.js';
import { loadKnowledge } from './lib/kb.js';
import { LocalD1Store } from './lib/local-d1.js';
import { scanPaths } from './privacy-scan.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const Config = z.object({
  knowledgeDir: z.string(),
  chunk: z.object({ targetChars: z.number().int().positive(), maxChars: z.number().int().positive() }),
  embedding: z.object({ model: z.string(), dimensions: z.number().int().positive(), batchSize: z.number().int().positive() }),
  vectorizeIndex: z.string(),
  d1DatabaseName: z.string(),
});

const RemoteEnv = z.object({
  CLOUDFLARE_ACCOUNT_ID: z.string().min(1),
  CLOUDFLARE_API_TOKEN: z.string().min(1),
  D1_DATABASE_ID: z.string().min(1),
});

async function main(argv: string[]): Promise<void> {
  const target = argv.includes('--target') ? argv[argv.indexOf('--target') + 1] : 'remote';
  if (target !== 'remote' && target !== 'local') throw new Error('--target must be remote or local');
  const dryRun = argv.includes('--dry-run');

  const config = Config.parse(await readJson(join(ROOT, 'ingest.config.json')));
  const knowledgeDir = join(ROOT, config.knowledgeDir);

  const privacy = await readJson<{ allowedEmails: string[] }>(join(ROOT, 'privacy.config.json'));
  const scan = await scanPaths([knowledgeDir], {
    allowedEmails: privacy.allowedEmails,
    privateTerms: parsePrivateTerms(process.env.PRIVATE_TERMS),
  });
  if (scan.findings.length > 0) {
    throw new Error(`privacy scan found ${scan.findings.length} problem(s): run \`npm run privacy-scan\`. Nothing was ingested.`);
  }

  const chunks = await loadKnowledge(knowledgeDir, config.chunk, ROOT);
  console.log(`ingest: ${chunks.length} chunks from ${new Set(chunks.map((c) => c.path)).size} files (target: ${target})`);

  const deps =
    target === 'local'
      ? { store: new LocalD1Store(join(ROOT, 'worker'), config.d1DatabaseName) }
      : (() => {
          const parsed = RemoteEnv.safeParse(process.env);
          if (!parsed.success) {
            const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
            throw new Error(`remote ingestion needs ${missing} (see .env.example and SETUP.md). For local use --target local.`);
          }
          const env = parsed.data;
          const creds = { accountId: env.CLOUDFLARE_ACCOUNT_ID, apiToken: env.CLOUDFLARE_API_TOKEN };
          return {
            store: new D1RestStore(creds, env.D1_DATABASE_ID),
            vectors: new VectorizeRestSink(creds, config.vectorizeIndex),
            embedder: new WorkersAiRestEmbedder(creds, config.embedding.model, config.embedding.dimensions),
          };
        })();

  const result = await ingest(chunks, {
    ...deps,
    batchSize: config.embedding.batchSize,
    now: () => new Date(),
    dryRun,
    log: (m) => console.log(`ingest: ${m}`),
  });
  console.log(
    `ingest: ${dryRun ? 'DRY RUN, ' : ''}version ${result.version} (was ${result.previousVersion ?? 'none'}): ` +
      `${result.upserted} upserted, ${result.deleted} deleted, ${result.unchanged} unchanged, ${result.total} total`,
  );
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(`ingest: FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
