import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

/** Lists files under `dir` (recursively) whose name ends with one of `extensions`, sorted. */
export async function listFiles(dir: string, extensions: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string): Promise<void> {
    for (const entry of await readdir(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      if (entry.isDirectory()) await walk(p);
      else if (extensions.some((ext) => entry.name.endsWith(ext))) out.push(p);
    }
  }
  await walk(dir);
  return out.sort();
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

export function rel(from: string, to: string): string {
  return relative(from, to) || to;
}
