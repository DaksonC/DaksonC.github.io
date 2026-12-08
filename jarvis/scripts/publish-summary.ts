/**
 * Publishes a live eval run from GitHub Actions (jarvis/SETUP.md, step 22):
 *
 *   npx tsx scripts/publish-summary.ts <published-summary.json from the eval-live artifact>
 *
 * Appends the summary to evals/published/history.json with the same rules as `npm run eval -- --publish` (live
 * profile, production Worker, no --filter; last 30 runs). Then run `npm run build:pages` and open a PR.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMPTY_HISTORY, History, publishSummaryFile } from '../evals/lib/published.js';

const HISTORY = join(dirname(fileURLToPath(import.meta.url)), '..', 'evals', 'published', 'history.json');

async function main(argv: string[]): Promise<number> {
  const [file] = argv;
  if (!file) {
    console.error('usage: tsx scripts/publish-summary.ts <published-summary.json>');
    return 2;
  }
  const current = History.parse(JSON.parse(await readFile(HISTORY, 'utf8').catch(() => JSON.stringify(EMPTY_HISTORY))));
  try {
    const next = publishSummaryFile(current, JSON.parse(await readFile(resolve(file), 'utf8')));
    await writeFile(HISTORY, `${JSON.stringify(next, null, 2)}\n`);
  } catch (err) {
    console.error(`publish-summary: refused: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
  console.log('publish-summary: appended to evals/published/history.json. Next: npm run build:pages, then commit and open a PR.');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
