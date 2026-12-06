import { stripHtmlComments, type FrontMatter } from './markdown.js';

export interface ChunkOptions {
  /** Preferred chunk size in characters. Sections longer than this are split on paragraph boundaries. */
  targetChars: number;
  /** Hard cap. A single paragraph longer than this is split on sentence boundaries. */
  maxChars: number;
}

export interface Chunk {
  /** Position inside the document, from 0. */
  position: number;
  /** Heading path, e.g. "Software Developer at Saipos > Action". */
  heading: string;
  /** Text to embed and index: heading path + section content. */
  text: string;
}

interface Section {
  path: string[];
  lines: string[];
}

/**
 * Splits a Markdown body into chunks by heading (#, ##, ###). Each chunk carries its heading path so it
 * stands on its own when retrieved. HTML comments are removed first and empty sections are dropped.
 */
export function chunkMarkdown(body: string, meta: Pick<FrontMatter, 'title'>, opts: ChunkOptions): Chunk[] {
  if (opts.targetChars <= 0 || opts.maxChars < opts.targetChars) {
    throw new Error('chunk options: need 0 < targetChars <= maxChars');
  }
  const clean = stripHtmlComments(body).replace(/\r\n/g, '\n');
  const sections: Section[] = [];
  let stack: string[] = [];
  let current: Section = { path: [], lines: [] };
  let inFence = false;

  for (const line of clean.split('\n')) {
    if (/^```/.test(line)) inFence = !inFence;
    const h = inFence ? null : /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      sections.push(current);
      const level = h[1]!.length;
      stack = [...stack.slice(0, level - 1), h[2]!];
      current = { path: stack.filter(Boolean), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  sections.push(current);

  const chunks: Chunk[] = [];
  for (const section of sections) {
    const content = section.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!content) continue;
    const path = section.path.length > 0 ? section.path : [meta.title];
    // Keep the document title in front, so "Ação" chunks still say which job they belong to.
    const headingParts = path[0] === meta.title ? path : [meta.title, ...path];
    const heading = headingParts.join(' > ');
    for (const piece of splitContent(content, opts)) {
      chunks.push({ position: chunks.length, heading, text: `${heading}\n\n${piece}` });
    }
  }
  return chunks;
}

function splitContent(content: string, opts: ChunkOptions): string[] {
  if (content.length <= opts.targetChars) return [content];
  const units = content
    .split(/\n\s*\n/)
    .flatMap((p) => (p.length > opts.maxChars ? splitSentences(p, opts.maxChars) : [p.trim()]))
    .filter(Boolean);
  const out: string[] = [];
  let buf = '';
  for (const unit of units) {
    if (buf && buf.length + unit.length + 2 > opts.targetChars) {
      out.push(buf);
      buf = unit;
    } else {
      buf = buf ? `${buf}\n\n${unit}` : unit;
    }
  }
  if (buf) out.push(buf);
  return out;
}

function splitSentences(paragraph: string, maxChars: number): string[] {
  const sentences = paragraph.match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) ?? [paragraph];
  const out: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (buf && buf.length + s.length > maxChars) {
      out.push(buf.trim());
      buf = '';
    }
    // A sentence longer than maxChars is cut hard; rare in hand-written Markdown.
    let rest = s;
    while (rest.length > maxChars) {
      out.push(rest.slice(0, maxChars).trim());
      rest = rest.slice(maxChars);
    }
    buf += rest;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
