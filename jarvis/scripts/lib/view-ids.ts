import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDoc, stripHtmlComments } from '../../shared/markdown.js';
import { normalize } from '../../shared/text.js';
import { DEFAULT_LAYOUT, DEFAULT_THEME, LANGS, LAYOUTS, SKILL_ALIASES, THEMES, VIEW_LIMITS } from '../../shared/view-spec.js';
import { listFiles } from './fs.js';

/**
 * The IDs a page view may name (ADR §3.5), extracted from the site and the knowledge base. The result is committed
 * as shared/view-ids.json (read by the Worker) and as the data block of assets/js/view-core.js (read by the site),
 * so the model, the Worker and the browser validate against the same lists.
 */
export interface ViewIds {
  $comment: string;
  themes: string[];
  layouts: string[];
  langs: string[];
  defaults: { theme: string; layout: string };
  limits: { maxHighlight: number; maxEncoded: number };
  sections: string[];
  skills: Array<{ id: string; label: { pt: string; en: string }; aliases: string[] }>;
  /** `skills`: skill IDs the experience's knowledge doc (EN) mentions, so the model can map "só Go" to jobs. */
  experiences: Array<{ id: string; doc_id: string; label: { pt: string; en: string }; skills: string[] }>;
}

export const PAGES = { en: 'index.html', pt: 'pt/index.html' } as const;

function mainOf(html: string, page: string): string {
  const m = /<main\b[^>]*>([\s\S]*)<\/main>/.exec(html);
  if (!m) throw new Error(`${page}: no <main>`);
  return m[1]!;
}

/** Top-level sections of <main>, in page order. */
export function sectionIds(html: string, page: string): string[] {
  return [...mainOf(html, page).matchAll(/<section\b[^>]*\bid="([a-z0-9-]+)"/g)].map((m) => m[1]!);
}

/** <span ... data-skill="id">Label</span>, in page order. */
export function skillSpans(html: string): Array<{ id: string; label: string }> {
  return [...html.matchAll(/<span\b[^>]*\bdata-skill="([a-z0-9-]+)"[^>]*>([^<]+)<\/span>/g)].map((m) => ({ id: m[1]!, label: m[2]!.trim() }));
}

export function hasElementId(html: string, id: string): boolean {
  return new RegExp(`\\bid="${id.replace(/[-]/g, '\\-')}"`).test(html);
}

const wordRe = (term: string) => new RegExp(`(^|[^\\p{L}\\p{N}.])${normalize(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u');

/** Whole-word match on normalized text ("go" does not match "google", "node" matches "node.js"). */
export function mentions(text: string, term: string): boolean {
  return wordRe(term).test(normalize(text));
}

export async function extractViewIds(repo: string): Promise<ViewIds> {
  const html = {
    en: await readFile(join(repo, PAGES.en), 'utf8'),
    pt: await readFile(join(repo, PAGES.pt), 'utf8'),
  };
  const problems: string[] = [];

  const sections = sectionIds(html.en, PAGES.en);
  const ptSections = sectionIds(html.pt, PAGES.pt);
  if (sections.join() !== ptSections.join()) problems.push(`sections differ: en [${sections}] vs pt [${ptSections}]`);

  const enSkills = skillSpans(html.en);
  const ptSkills = new Map(skillSpans(html.pt).map((s) => [s.id, s.label]));
  if (enSkills.length === 0) problems.push('no data-skill spans in index.html');
  if (new Set(enSkills.map((s) => s.id)).size !== enSkills.length) problems.push('duplicate data-skill in index.html');
  if (ptSkills.size !== enSkills.length || enSkills.some((s) => !ptSkills.has(s.id))) {
    problems.push(`data-skill differs between pages: en [${enSkills.map((s) => s.id)}] vs pt [${[...ptSkills.keys()]}]`);
  }

  // Knowledge base: every doc, by language, for the skill check; experience and project docs become highlight IDs.
  const knowledge = join(repo, 'jarvis', 'knowledge');
  const docs = { pt: [] as string[], en: [] as string[] };
  const experiences = new Map<string, { id: string; doc_id: string; label: { pt: string; en: string }; body: string }>();
  for (const file of await listFiles(knowledge, ['.md'])) {
    const { meta, body } = parseDoc(await readFile(file, 'utf8'), file);
    docs[meta.lang].push(stripHtmlComments(body));
    if (meta.section !== 'experience' && meta.section !== 'projects') continue;
    const anchor = new URL(meta.source_url).hash.slice(1);
    if (!anchor) {
      problems.push(`${meta.lang}/${meta.id}: source_url has no #anchor`);
      continue;
    }
    for (const lang of LANGS) {
      if (!hasElementId(html[lang], anchor)) problems.push(`${meta.lang}/${meta.id}: #${anchor} is not an element id in ${PAGES[lang]}`);
    }
    const prev = experiences.get(anchor) ?? { id: anchor, doc_id: meta.id, label: { pt: '', en: '' }, body: '' };
    if (prev.doc_id !== meta.id) problems.push(`#${anchor} is claimed by ${prev.doc_id} and ${meta.id}`);
    prev.label[meta.lang] = meta.title;
    if (meta.lang === 'en') prev.body = stripHtmlComments(body);
    experiences.set(anchor, prev);
  }

  const skills = enSkills.map((s) => {
    const aliases = [...new Set([...(SKILL_ALIASES[s.id] ?? []), s.label.toLowerCase(), (ptSkills.get(s.id) ?? s.label).toLowerCase()])];
    for (const lang of LANGS) {
      if (!docs[lang].some((d) => aliases.some((a) => mentions(d, a)))) {
        problems.push(`skill "${s.id}" is on the site but no ${lang} knowledge doc mentions it (${aliases.join(', ')})`);
      }
    }
    return { id: s.id, label: { pt: ptSkills.get(s.id) ?? s.label, en: s.label }, aliases };
  });

  const all = [...sections, ...skills.map((s) => s.id), ...experiences.keys()];
  const dup = all.filter((id, i) => all.indexOf(id) !== i);
  if (dup.length) problems.push(`IDs used twice across sections, skills and experiences: ${[...new Set(dup)].join(', ')}`);

  if (problems.length) throw new Error(`build-view: ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
  return {
    $comment: 'Generated by jarvis/scripts/build-view.ts from index.html, pt/index.html, jarvis/knowledge and shared/view-spec.ts. Do not edit; run `npm run build:view`.',
    themes: [...THEMES],
    layouts: [...LAYOUTS],
    langs: [...LANGS],
    defaults: { theme: DEFAULT_THEME, layout: DEFAULT_LAYOUT },
    limits: { ...VIEW_LIMITS },
    sections,
    skills,
    experiences: [...experiences.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ body, ...e }) => ({ ...e, skills: skills.filter((s) => s.aliases.some((a) => mentions(body, a))).map((s) => s.id) })),
  };
}

export const CORE_BEGIN = '/* build:view-data (generated by jarvis/scripts/build-view.ts: do not edit by hand) */';
export const CORE_END = '/* /build:view-data */';

/** Puts the data into assets/js/view-core.js between the markers. */
export function injectCoreData(js: string, ids: ViewIds): string {
  const start = js.indexOf(CORE_BEGIN);
  const end = js.indexOf(CORE_END);
  if (start === -1 || end === -1 || end < start) throw new Error('assets/js/view-core.js: build:view-data markers not found');
  const { $comment: _, ...data } = ids;
  // One line per key: small (this file blocks the first paint) and still diffable.
  const body = Object.entries(data)
    .map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    .join(',\n');
  const block = `${CORE_BEGIN}\n  var DATA = {\n${body}\n  };\n  `;
  return js.slice(0, start) + block + js.slice(end);
}
