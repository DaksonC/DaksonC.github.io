import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { chunkMarkdown, type ChunkOptions } from '../../shared/chunking.js';
import { sha256Hex } from '../../shared/hash.js';
import { parseDoc } from '../../shared/markdown.js';
import { listFiles } from './fs.js';

/** One row of the `chunks` table (and one vector in Vectorize). */
export interface ChunkRecord {
  id: string;
  doc_id: string;
  lang: 'pt' | 'en';
  section: string;
  title: string;
  heading: string;
  source_url: string;
  path: string;
  position: number;
  text: string;
  content_hash: string;
}

/** Reads every Markdown file under `knowledgeDir`, validates front matter and chunks it. */
export async function loadKnowledge(knowledgeDir: string, opts: ChunkOptions, baseDir: string): Promise<ChunkRecord[]> {
  const files = await listFiles(knowledgeDir, ['.md']);
  const seenDocs = new Map<string, string>();
  const records: ChunkRecord[] = [];

  for (const file of files) {
    const path = relative(baseDir, file).split('\\').join('/');
    const { meta, body } = parseDoc(await readFile(file, 'utf8'), path);
    const folderLang = path.split('/').at(-2);
    if (folderLang !== meta.lang) throw new Error(`${path}: lang "${meta.lang}" does not match folder "${folderLang}"`);
    const docKey = `${meta.lang}/${meta.id}`;
    if (seenDocs.has(docKey)) throw new Error(`${path}: duplicate id "${meta.id}" (also in ${seenDocs.get(docKey)})`);
    seenDocs.set(docKey, path);

    for (const chunk of chunkMarkdown(body, meta, opts)) {
      const id = (await sha256Hex(`${docKey}#${chunk.position}`)).slice(0, 32);
      const content_hash = await sha256Hex(
        JSON.stringify([meta.section, meta.title, meta.source_url, path, chunk.heading, chunk.text]),
      );
      records.push({
        id,
        doc_id: meta.id,
        lang: meta.lang,
        section: meta.section,
        title: meta.title,
        heading: chunk.heading,
        source_url: meta.source_url,
        path,
        position: chunk.position,
        text: chunk.text,
        content_hash,
      });
    }
  }
  return records;
}

/** Version of the knowledge base: hash of every chunk id and content hash, so it only changes with the content. */
export async function kbVersion(records: readonly ChunkRecord[]): Promise<string> {
  const lines = records.map((r) => `${r.id}:${r.content_hash}`).sort();
  return (await sha256Hex(lines.join('\n'))).slice(0, 12);
}
