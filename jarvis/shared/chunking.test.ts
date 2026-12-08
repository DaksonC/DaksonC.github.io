import { describe, expect, it } from 'vitest';
import { chunkMarkdown } from './chunking.js';
import { parseDoc, stripHtmlComments } from './markdown.js';

const opts = { targetChars: 200, maxChars: 400 };

describe('chunkMarkdown', () => {
  it('splits by heading and prefixes the heading path', () => {
    const body = '# Job\n\nIntro.\n\n## Action\n\nDid things.\n\n## Result\n\nIt worked.\n';
    const chunks = chunkMarkdown(body, { title: 'Job' }, opts);
    expect(chunks.map((c) => c.heading)).toEqual(['Job', 'Job > Action', 'Job > Result']);
    expect(chunks[1]!.text).toBe('Job > Action\n\nDid things.');
    expect(chunks.map((c) => c.position)).toEqual([0, 1, 2]);
  });

  it('drops HTML comments and sections left empty by them', () => {
    const body = '# T\n\n## Task\n\n<!-- TODO(Cruz): answer me -->\n\n## Action\n\nReal text.';
    const chunks = chunkMarkdown(body, { title: 'T' }, opts);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).not.toContain('TODO');
  });

  it('splits long sections on paragraph boundaries near the target size', () => {
    const para = 'word '.repeat(30).trim(); // 149 chars
    const body = `# Long\n\n${[para, para, para, para].join('\n\n')}`;
    const chunks = chunkMarkdown(body, { title: 'Long' }, opts);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(opts.maxChars + 20);
  });

  it('splits a single huge paragraph on sentences under maxChars', () => {
    const body = `# H\n\n${'This is a sentence. '.repeat(60)}`;
    const chunks = chunkMarkdown(body, { title: 'H' }, opts);
    for (const c of chunks) expect(c.text.length - 'H\n\n'.length).toBeLessThanOrEqual(opts.maxChars);
  });

  it('ignores headings inside code fences', () => {
    const body = '# A\n\n```\n# not a heading\n```\n';
    expect(chunkMarkdown(body, { title: 'A' }, opts)).toHaveLength(1);
  });

  it('is deterministic', () => {
    const body = '# A\n\n## B\n\nx\n\n## C\n\ny';
    expect(chunkMarkdown(body, { title: 'A' }, opts)).toEqual(chunkMarkdown(body, { title: 'A' }, opts));
  });

  it('rejects invalid options', () => {
    expect(() => chunkMarkdown('x', { title: 'x' }, { targetChars: 500, maxChars: 100 })).toThrow();
  });
});

describe('parseDoc', () => {
  const ok = '---\nid: a-b\nlang: pt\nsection: s\ntitle: "T"\nsource_url: https://daksonc.github.io/pt/#x\n---\n# Body';

  it('parses and validates front matter', () => {
    const doc = parseDoc(ok, 'f.md');
    expect(doc.meta).toMatchObject({ id: 'a-b', lang: 'pt', title: 'T' });
    expect(doc.body).toBe('# Body');
  });

  it('rejects missing or invalid fields', () => {
    expect(() => parseDoc('# no front matter', 'f.md')).toThrow(/missing front matter/);
    expect(() => parseDoc(ok.replace('lang: pt', 'lang: es'), 'f.md')).toThrow(/lang/);
    expect(() => parseDoc(ok.replace('https://daksonc.github.io/pt/#x', 'https://evil.example/'), 'f.md')).toThrow(
      /source_url/,
    );
  });

  it('strips comments', () => {
    expect(stripHtmlComments('a<!-- x\ny -->b')).toBe('ab');
  });
});
