/**
 * npm run build:pages            writes about/, pt/sobre/, llms.txt, llms-full.txt, the JSON-LD of index.html and
 *                                pt/index.html, and sitemap.xml (repo root). The result is committed: GitHub Pages
 *                                has no build step.
 * npm run build:pages -- --check fails (exit 1) if any of them is out of date with jarvis/knowledge. Used in CI.
 *
 * lastmod is deterministic: pages.lock.json keeps a hash of each page with the date it last changed, so running the
 * script twice on the same content changes nothing and CI can compare byte for byte.
 */
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '../shared/hash.js';
import { aboutPage, DATE_TOKEN, homeJsonLd, injectJsonLd, llmsFullTxt, llmsTxt, loadDocs, SITEMAP_PAGES, sitemapXml, type Doc } from './lib/pages.js';

const JARVIS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(JARVIS, '..');
const LOCK = join(JARVIS, 'pages.lock.json');

type Lock = Record<string, { sha256: string; lastmod: string }>;

export async function readKnowledge(dir = join(JARVIS, 'knowledge')): Promise<Doc[]> {
  const files: Array<{ path: string; raw: string }> = [];
  for (const lang of ['en', 'pt']) {
    for (const f of (await readdir(join(dir, lang))).filter((x) => x.endsWith('.md')).sort()) {
      const path = join(dir, lang, f);
      files.push({ path: relative(JARVIS, path), raw: await readFile(path, 'utf8') });
    }
  }
  return loadDocs(files);
}

async function readOr(path: string, fallback: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return fallback;
  }
}

/** Every generated file: repo-relative path -> content. */
export async function buildAll(docs: Doc[], lock: Lock, today: string): Promise<{ files: Map<string, string>; lock: Lock }> {
  const files = new Map<string, string>();
  const next: Lock = {};
  const stamp = async (file: string, content: string) => {
    const sha256 = await sha256Hex(content);
    const lastmod = lock[file]?.sha256 === sha256 ? lock[file]!.lastmod : today;
    next[file] = { sha256, lastmod };
    return lastmod;
  };

  for (const [file, lang] of [
    ['index.html', 'en'],
    ['pt/index.html', 'pt'],
  ] as const) {
    const html = injectJsonLd(await readFile(join(REPO, file), 'utf8'), homeJsonLd(docs, lang));
    files.set(file, html);
    await stamp(file, html);
  }
  for (const [file, lang] of [
    ['about/index.html', 'en'],
    ['pt/sobre/index.html', 'pt'],
  ] as const) {
    const template = aboutPage(docs, lang);
    const lastmod = await stamp(file, template);
    files.set(file, template.replaceAll(DATE_TOKEN, lastmod));
  }
  files.set('llms.txt', llmsTxt(docs));
  files.set('llms-full.txt', llmsFullTxt(docs));
  files.set('sitemap.xml', sitemapXml(Object.fromEntries(SITEMAP_PAGES.map((p) => [p.file, next[p.file]!.lastmod]))));
  return { files, lock: next };
}

async function main(argv: string[]): Promise<number> {
  const check = argv.includes('--check');
  const docs = await readKnowledge();
  const lock = JSON.parse(await readOr(LOCK, '{}')) as Lock;
  const today = new Date().toISOString().slice(0, 10);
  const { files, lock: next } = await buildAll(docs, lock, today);
  files.set(relative(REPO, LOCK), `${JSON.stringify(next, null, 2)}\n`);

  const stale: string[] = [];
  for (const [file, content] of files) {
    const current = await readOr(join(REPO, file), '');
    if (current === content) continue;
    stale.push(file);
    if (!check) {
      await mkdir(dirname(join(REPO, file)), { recursive: true });
      await writeFile(join(REPO, file), content);
    }
  }
  if (check) {
    if (stale.length) {
      console.error(`build:pages: out of date with jarvis/knowledge: ${stale.join(', ')}. Run "npm run build:pages" in jarvis/ and commit.`);
      return 1;
    }
    console.log(`build:pages: up to date (${files.size} files).`);
    return 0;
  }
  console.log(stale.length ? `build:pages: wrote ${stale.join(', ')}` : 'build:pages: nothing changed');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
