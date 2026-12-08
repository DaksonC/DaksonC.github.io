/**
 * Builds the closed lists of the page-view schema (ADR §3.5) from the site and the knowledge base:
 *   jarvis/shared/view-ids.json      read by the Worker (Zod schema of set_page_view) and the evals
 *   assets/js/view-core.js           data block between the build:view-data markers, read by the site
 *
 *   npm run build:view               write both
 *   npm run build:view -- --check    exit 1 if either is out of date (CI)
 *
 * Fails when a section, skill or experience is missing from one of the pages, when a skill on the site is not
 * mentioned in the knowledge base, or when a knowledge doc points to an anchor that does not exist.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractViewIds, injectCoreData } from './lib/view-ids.js';

const JARVIS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(JARVIS, '..');
export const IDS_PATH = join(JARVIS, 'shared', 'view-ids.json');
export const CORE_PATH = join(REPO, 'assets', 'js', 'view-core.js');

export async function buildView(argv: string[]): Promise<number> {
  const check = argv.includes('--check');
  const ids = await extractViewIds(REPO);
  const json = `${JSON.stringify(ids, null, 2)}\n`;
  const core = injectCoreData(await readFile(CORE_PATH, 'utf8'), ids);
  const targets: Array<[string, string]> = [
    [IDS_PATH, json],
    [CORE_PATH, core],
  ];
  const stale: string[] = [];
  for (const [path, content] of targets) {
    const current = await readFile(path, 'utf8').catch(() => '');
    if (current === content) continue;
    stale.push(path.slice(REPO.length + 1));
    if (!check) await writeFile(path, content);
  }
  if (check && stale.length) {
    console.error(`build-view: out of date: ${stale.join(', ')}. Run \`npm run build:view\` in jarvis/ and commit.`);
    return 1;
  }
  console.log(
    `build-view: ${ids.sections.length} sections, ${ids.skills.length} skills, ${ids.experiences.length} experiences; ` +
      (stale.length ? `${check ? 'stale' : 'wrote'} ${stale.join(', ')}` : 'up to date'),
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildView(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    },
  );
}
