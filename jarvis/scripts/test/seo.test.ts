import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parsePrivateTerms, scanText } from '../../shared/privacy.js';
import { buildAll, readKnowledge, readTesting } from '../build-pages.js';
import { pageCsp } from '../lib/site.js';
import { SITE } from '../lib/pages.js';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(REPO, p), 'utf8');
const HOME = ['index.html', 'pt/index.html'];
const ABOUT = ['about/index.html', 'pt/sobre/index.html'];
const TESTING = ['testing/index.html', 'pt/testes/index.html'];

function jsonLd(html: string): Array<Record<string, unknown>> {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as Record<string, unknown>);
}

function graph(html: string): Array<Record<string, unknown>> {
  return jsonLd(html).flatMap((d) => (Array.isArray(d['@graph']) ? (d['@graph'] as Array<Record<string, unknown>>) : [d]));
}

/** Visible text of an HTML page (tags and scripts removed, entities decoded enough for the scan). */
function textOf(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

describe('structured data (JSON-LD)', () => {
  it.each(HOME)('%s: ProfilePage -> Person, and the two SoftwareSourceCode', (page) => {
    const nodes = graph(read(page));
    const profile = nodes.find((n) => n['@type'] === 'ProfilePage')!;
    const person = nodes.find((n) => n['@type'] === 'Person')!;
    expect(profile.mainEntity).toEqual({ '@id': person['@id'] });
    for (const key of ['name', 'alternateName', 'jobTitle', 'address', 'knowsAbout', 'knowsLanguage', 'alumniOf', 'worksFor', 'sameAs', 'url', 'image']) {
      expect(person[key], `${page} Person.${key}`).toBeTruthy();
    }
    expect(person.name).toBe('Dakson Chaves Cruz');
    expect(person.alternateName).toEqual(['Dakson Cruz', 'Dakson Chaves', 'DaksonC']);
    // City, state and country only: never street, postal code or coordinates.
    expect(person.address).toEqual({ '@type': 'PostalAddress', addressLocality: 'Florianópolis', addressRegion: 'SC', addressCountry: 'BR' });
    expect(JSON.stringify(nodes)).not.toMatch(/streetAddress|postalCode|latitude|longitude|telephone/);
    expect(person.sameAs).toEqual(expect.arrayContaining(['https://github.com/DaksonC', expect.stringContaining('linkedin.com/in/')]));
    expect((person.worksFor as { name: string }).name).toBe('Saipos');

    const code = nodes.filter((n) => n['@type'] === 'SoftwareSourceCode');
    expect(code.map((c) => c.name).sort()).toEqual(['J.A.R.V.I.S.', 'quicknode-cli']);
    for (const c of code) expect(c.codeRepository, String(c.name)).toMatch(/^https:\/\/github\.com\/DaksonC\//);
    expect(code.find((c) => c.name === 'quicknode-cli')!.license).toBe('https://opensource.org/licenses/MIT');
  });

  it.each(TESTING)('%s: WebPage about the J.A.R.V.I.S. SoftwareSourceCode', (page) => {
    const node = jsonLd(read(page)).find((d) => d['@type'] === 'WebPage')!;
    expect(node.about).toEqual({ '@id': `${SITE}/#jarvis` });
    expect(graph(read('index.html')).some((n) => n['@id'] === `${SITE}/#jarvis`)).toBe(true);
  });

  it.each(ABOUT)('%s: FAQPage with the recruiter questions, never compensation', (page) => {
    const faq = jsonLd(read(page)).find((d) => d['@type'] === 'FAQPage')!;
    const questions = faq.mainEntity as Array<{ '@type': string; name: string; acceptedAnswer: { text: string } }>;
    expect(questions.length).toBeGreaterThanOrEqual(5);
    for (const q of questions) {
      expect(q['@type']).toBe('Question');
      expect(q.acceptedAnswer.text.length).toBeGreaterThan(10);
    }
    expect(JSON.stringify(questions)).not.toMatch(/compensation|remunera|salár|salary/i);
  });

  it('the JSON-LD needs no CSP exception: pages keep script-src without unsafe-inline', () => {
    for (const page of [...HOME, ...ABOUT, ...TESTING]) {
      const all = [...pageCsp(read(page)).values()].flat().join(' ');
      expect(all, page).not.toMatch(/unsafe-inline|unsafe-eval|sha256-|nonce-/);
    }
  });
});

describe('generated pages are up to date and public-safe', () => {
  it('about/, pt/sobre/, llms.txt, llms-full.txt, sitemap.xml and the JSON-LD match jarvis/knowledge', async () => {
    const lock = JSON.parse(read('jarvis/pages.lock.json')) as Record<string, { sha256: string; lastmod: string }>;
    const { files } = await buildAll(await readKnowledge(), lock, '1999-01-01', await readTesting());
    for (const [file, content] of files) expect(read(file), `${file} is stale: run npm run build:pages`).toBe(content);
  });

  it('nothing from pessoal.md, no compensation, no private terms, no personal data patterns', async () => {
    const docs = await readKnowledge();
    expect(docs.some((d) => d.meta.id === 'pessoal')).toBe(false);
    const pessoal = ['en', 'pt'].flatMap((l) =>
      read(`jarvis/knowledge/${l}/pessoal.md`)
        .split(/\n+/)
        .filter((line) => line.length > 60 && !line.startsWith('#')),
    );
    const allowedEmails = (JSON.parse(read('jarvis/privacy.config.json')) as { allowedEmails: string[] }).allowedEmails;
    const privateTerms = parsePrivateTerms(process.env.PRIVATE_TERMS);
    for (const file of [...ABOUT, ...TESTING, 'llms.txt', 'llms-full.txt']) {
      const raw = read(file);
      const text = file.endsWith('.html') ? textOf(raw) : raw;
      for (const line of pessoal) expect(text.includes(line), `${file} contains pessoal.md`).toBe(false);
      expect(text, file).not.toMatch(/\b(compensation|remuneração|pretensão salarial)\b/i);
      expect(scanText(text, { allowedEmails, privateTerms, ignore: ['currency'] }), file).toEqual([]);
    }
  });
});

describe('sitemap.xml', () => {
  const xml = read('sitemap.xml');

  it('is well-formed XML', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    const body = xml.replace(/<\?xml[^>]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '');
    const stack: string[] = [];
    for (const m of body.matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
      const [, closing, name, selfClosing] = m;
      if (selfClosing) continue;
      if (closing) expect(stack.pop(), `unexpected </${name}>`).toBe(name);
      else stack.push(name!);
    }
    expect(stack).toEqual([]);
    expect(body).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
  });

  it('every URL exists in the build, with lastmod and reciprocal hreflang', () => {
    const urls = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]!);
    const locs = urls.map((u) => /<loc>([^<]+)<\/loc>/.exec(u)![1]!);
    expect(locs).toEqual([`${SITE}/`, `${SITE}/pt/`, `${SITE}/about/`, `${SITE}/pt/sobre/`, `${SITE}/testing/`, `${SITE}/pt/testes/`]);
    for (const u of urls) {
      const loc = /<loc>([^<]+)<\/loc>/.exec(u)![1]!;
      const file = join(REPO, loc.replace(SITE, ''), 'index.html');
      expect(existsSync(file), `${loc} -> ${file}`).toBe(true);
      expect(u).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
      const alts = [...u.matchAll(/hreflang="([\w-]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]);
      expect(alts.map((a) => a[0])).toEqual(['en', 'pt', 'x-default']);
      expect(alts.map((a) => a[1])).toContain(loc);
      for (const [, href] of alts) expect(locs).toContain(href);
    }
  });
});

/** Minimal robots.txt matcher (RFC 9309): the most specific group for the agent, longest matching rule wins. */
function allowed(robots: string, agent: string, path: string): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !current) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (current && (key === 'allow' || key === 'disallow') && value) current.rules.push({ allow: key === 'allow', path: value });
    }
  }
  const group = groups.find((g) => g.agents.includes(agent.toLowerCase())) ?? groups.find((g) => g.agents.includes('*'));
  const match = (group?.rules ?? []).filter((r) => path.startsWith(r.path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return match ? match.allow : true;
}

describe('robots.txt', () => {
  const robots = read('robots.txt');
  const agents = ['*', 'SomeNewBot', 'Googlebot', 'Bingbot', 'Applebot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended'];

  it.each(agents)('%s: /stats/ and /jarvis/ blocked, the rest allowed', (agent) => {
    expect(allowed(robots, agent, '/stats/')).toBe(false);
    expect(allowed(robots, agent, '/stats/index.html')).toBe(false);
    expect(allowed(robots, agent, '/jarvis/knowledge/en/perfil.md')).toBe(false);
    for (const path of ['/', '/pt/', '/about/', '/pt/sobre/', '/testing/', '/pt/testes/', '/llms.txt', '/llms-full.txt', '/assets/resume/resume-en.pdf']) {
      expect(allowed(robots, agent, path), `${agent} ${path}`).toBe(true);
    }
  });

  it('points to the sitemap', () => {
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
  });
});

describe('llms.txt', () => {
  it('follows the llmstxt.org shape and links the key pages', () => {
    const txt = read('llms.txt');
    expect(txt).toMatch(/^# Dakson Chaves Cruz\n\n> .+\n/);
    for (const link of ['/about/', '/pt/sobre/', '/testing/', '/pt/testes/', 'resume-en.pdf', 'curriculo-pt.pdf', 'linkedin.com/in/', 'github.com/DaksonC', 'docs/adr/0001-jarvis.md', '/llms-full.txt']) {
      expect(txt).toContain(link);
    }
    for (const [, url] of txt.matchAll(/\]\((https:\/\/daksonc\.github\.io\/[^)]*)\)/g)) {
      const path = url!.replace(SITE, '');
      const file = path.endsWith('/') ? `${path}index.html` : path;
      if (!path.startsWith('/QuickNode/')) expect(existsSync(join(REPO, file)), url).toBe(true);
    }
  });
});

describe('FAQ sections still waiting for Cruz (phase 5)', () => {
  it('a section with only a TODO comment is neither a FAQ question nor a heading on the pages', async () => {
    const { faqEntries, faqMarkdown } = await import('../lib/pages.js');
    const doc = {
      body: '# FAQ\n\n## Inglês\n\nIntermediário.\n\n## Por que contratá-lo\n\n<!-- TODO(Cruz): três diferenciais -->\n\n## Remuneração\n\nDireto com ele.\n',
    } as unknown as Parameters<typeof faqEntries>[0];
    expect(faqEntries(doc).map((e) => e.q)).toEqual(['Inglês']);
    expect(faqMarkdown(doc)).not.toMatch(/Por que contratá-lo|TODO|Remuneração/);
    expect(faqMarkdown(doc)).toContain('## Inglês');
  });
});
