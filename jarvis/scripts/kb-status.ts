/**
 * Is the deployed knowledge base the one in this checkout? (phase 5)
 *
 *   npm run kb:status -- --url https://jarvis.daksonc.workers.dev
 *
 * Computes the knowledge base version of `knowledge/` exactly as the ingestion does (scripts/lib/kb.ts) and compares
 * it with the `kb_version` the Worker's public /health reports. No credentials: /health is public. On 2026-12-08 the
 * production chat still answered from a base older than phase 3, because the deploy (and the ingestion it runs) is
 * manual. The CI runs this as a warning, never as an error: production may be behind on purpose until Cruz deploys.
 *
 * Exit code is always 0, except 2 for bad usage. In GitHub Actions the finding is an ::warning:: annotation.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kbVersion, loadKnowledge } from './lib/kb.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export type KbStatus =
  | { state: 'in_sync'; local: string; deployed: string }
  | { state: 'behind'; local: string; deployed: string | null; updated_at: string | null }
  | { state: 'unknown'; local: string; reason: string };

export function compareKb(local: string, health: { kb_version?: string | null; kb_updated_at?: string | null } | null, reason = 'unreachable'): KbStatus {
  if (!health) return { state: 'unknown', local, reason };
  const deployed = health.kb_version ?? null;
  if (deployed === local) return { state: 'in_sync', local, deployed };
  return { state: 'behind', local, deployed, updated_at: health.kb_updated_at ?? null };
}

export function describe(s: KbStatus): string {
  if (s.state === 'in_sync') return `kb:status: production answers from this knowledge base (kb_version ${s.local}).`;
  if (s.state === 'unknown') return `kb:status: could not read /health (${s.reason}); this checkout's kb_version is ${s.local}.`;
  return (
    `kb:status: production answers from kb_version ${s.deployed ?? 'none'}${s.updated_at ? ` (ingested ${s.updated_at})` : ''}, ` +
    `but knowledge/ here is ${s.local}. After this is on main, run the workflow (Actions → jarvis → Run workflow) with "deploy": ` +
    'it reingests the base (jarvis/SETUP.md).'
  );
}

async function main(argv: string[]): Promise<number> {
  const i = argv.indexOf('--url');
  const url = (i === -1 ? process.env.JARVIS_URL : argv[i + 1]) ?? '';
  if (!/^https?:\/\//.test(url)) {
    console.error('usage: npm run kb:status -- --url https://jarvis.<sub>.workers.dev (or JARVIS_URL)');
    return 2;
  }
  const cfg = JSON.parse(await readFile(join(ROOT, 'ingest.config.json'), 'utf8')) as { knowledgeDir: string; chunk: { targetChars: number; maxChars: number } };
  const local = await kbVersion(await loadKnowledge(join(ROOT, cfg.knowledgeDir), cfg.chunk, ROOT));
  let health: { kb_version?: string | null; kb_updated_at?: string | null } | null = null;
  let reason = 'unreachable';
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(10000) });
    if (res.ok) health = (await res.json()) as typeof health;
    else reason = `HTTP ${res.status}`;
  } catch (err) {
    reason = err instanceof Error ? err.name : 'error';
  }
  const status = compareKb(local, health, reason);
  const text = describe(status);
  if (process.env.GITHUB_ACTIONS && status.state !== 'in_sync') console.log(`::warning title=Knowledge base not deployed::${text}`);
  else console.log(text);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
