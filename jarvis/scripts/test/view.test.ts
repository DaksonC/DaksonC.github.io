import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { HIGHLIGHT_IDS, SECTION_IDS, skillsIn, VIEW_IDS, ViewConfig, viewToolParameters } from '../../shared/view.js';
import { CORE_BEGIN, CORE_END, extractViewIds, hasElementId, injectCoreData, PAGES } from '../lib/view-ids.js';

const REPO = join(import.meta.dirname, '..', '..', '..');
const CORE_SRC = readFileSync(join(REPO, 'assets/js/view-core.js'), 'utf8');

interface FullView {
  theme: string;
  layout: string;
  sections: string[];
  highlight: string[];
}
interface Core {
  validate(x: unknown): Record<string, unknown> | null;
  defaults(): FullView;
  merge(base: FullView, patch: Record<string, unknown> | null): FullView;
  encode(v: FullView): string;
  decode(s: unknown): Record<string, unknown> | null;
  initial(search: string, storage: unknown): { view: FullView; source: string };
  applyRoot(root: unknown, v: FullView): void;
  isDefault(v: FullView): boolean;
}

/** view-core.js is a classic script; it runs in a sandbox without `document`, so it only defines the API. */
function loadCore(): Core {
  const sandbox: Record<string, unknown> = { URLSearchParams, JSON, Object, Array, String, RegExp };
  runInNewContext(CORE_SRC, sandbox);
  // Values cross the vm boundary: compare with plain copies.
  const core = sandbox.JarvisViewCore as Core;
  const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
  return {
    ...core,
    validate: (x) => plain(core.validate(x)),
    defaults: () => plain(core.defaults()),
    merge: (b, p) => plain(core.merge(b, p)),
    decode: (s) => plain(core.decode(s)),
    initial: (s, st) => plain(core.initial(s, st)),
  };
}
const core = loadCore();

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe('view IDs (generated from the pages and jarvis/knowledge)', () => {
  it('shared/view-ids.json and the view-core.js data block are up to date (npm run build:view)', async () => {
    const fresh = await extractViewIds(REPO);
    expect(VIEW_IDS).toEqual(fresh);
    expect(injectCoreData(CORE_SRC, fresh)).toBe(CORE_SRC);
  });

  it('no ID disappeared: every section, skill and experience still exists in both pages', async () => {
    for (const page of Object.values(PAGES)) {
      const html = await readFile(join(REPO, page), 'utf8');
      for (const id of SECTION_IDS) expect(html, `${page} #${id}`).toMatch(new RegExp(`<section\\b[^>]*\\bid="${id}"`));
      for (const s of VIEW_IDS.skills) expect(html, `${page} data-skill=${s.id}`).toContain(`data-skill="${s.id}"`);
      for (const e of VIEW_IDS.experiences) expect(hasElementId(html, e.id), `${page} #${e.id}`).toBe(true);
    }
  });

  it('keeps the IDs the dataset and the chat rely on', () => {
    expect(SECTION_IDS).toEqual(['whoami', 'skills', 'experience', 'projects', 'teamwork', 'education', 'contact']);
    for (const id of ['go', 'python', 'nodejs', 'aws', 'kafka', 'job-saipos', 'job-dm', 'job-dataside', 'proj-quicknode', 'proj-featured-ai']) {
      expect(HIGHLIGHT_IDS).toContain(id);
    }
    expect(VIEW_IDS.themes).toEqual(['classico', 'terminal', 'minimalista', 'alto-contraste', 'escuro', 'claro', 'holograma']);
    expect(VIEW_IDS.layouts).toEqual(['pagina-unica', 'timeline', 'cards', 'curriculo-compacto']);
  });

  it('the markers are in view-core.js', () => {
    expect(CORE_SRC).toContain(CORE_BEGIN);
    expect(CORE_SRC).toContain(CORE_END);
  });
});

describe('ViewConfig (Zod) and view-core.js validate: same schema', () => {
  const valid: unknown[] = [
    { theme: 'terminal' },
    { layout: 'curriculo-compacto' },
    { lang: 'en' },
    { theme: 'holograma', layout: 'cards', sections: ['whoami', 'skills', 'experience', 'contact'], highlight: ['go', 'job-saipos'] },
    { sections: ['contact'] },
    { highlight: [] },
    { sections: [...SECTION_IDS].reverse() },
    { highlight: HIGHLIGHT_IDS.slice(0, VIEW_IDS.limits.maxHighlight) },
  ];
  const invalid: unknown[] = [
    {},
    null,
    [],
    'terminal',
    { theme: 'rosa-unicornio' },
    { theme: 'TERMINAL' },
    { layout: 'grid' },
    { lang: 'es' },
    { sections: [] },
    { sections: ['whoami', 'whoami'] },
    { sections: ['secret'] },
    { highlight: ['go', 'go'] },
    { highlight: ['<script>alert(1)</script>'] },
    { highlight: HIGHLIGHT_IDS.slice(0, VIEW_IDS.limits.maxHighlight + 1) },
    { theme: 'terminal', html: '<b>x</b>' },
    { theme: 'terminal', css: 'body{display:none}' },
    { theme: 1 },
    { sections: 'whoami' },
    { highlight: [1, 2] },
  ];

  it.each(valid.map((v) => [JSON.stringify(v), v]))('valid: %s', (_, v) => {
    expect(ViewConfig.safeParse(v).success).toBe(true);
    expect(core.validate(v)).not.toBeNull();
  });

  it.each(invalid.map((v) => [JSON.stringify(v), v]))('invalid: %s', (_, v) => {
    expect(ViewConfig.safeParse(v).success).toBe(false);
    expect(core.validate(v)).toBeNull();
  });

  it('agrees on 2,000 random configs', () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const junk = ['x', '', 'Terminal', 'job-x', 'go ', '../', 'claro', 'en'];
    for (let i = 0; i < 2000; i++) {
      const v: Record<string, unknown> = {};
      if (rnd() < 0.5) v.theme = rnd() < 0.8 ? pick(VIEW_IDS.themes) : pick(junk);
      if (rnd() < 0.5) v.layout = rnd() < 0.8 ? pick(VIEW_IDS.layouts) : pick(junk);
      if (rnd() < 0.4) v.sections = Array.from({ length: Math.floor(rnd() * 9) }, () => (rnd() < 0.9 ? pick(SECTION_IDS) : pick(junk)));
      if (rnd() < 0.4) v.highlight = Array.from({ length: Math.floor(rnd() * 15) }, () => (rnd() < 0.9 ? pick(HIGHLIGHT_IDS) : pick(junk)));
      if (rnd() < 0.2) v.lang = rnd() < 0.8 ? pick(['pt', 'en']) : pick(junk);
      if (rnd() < 0.05) v.extra = 1;
      expect(core.validate(v) !== null, JSON.stringify(v)).toBe(ViewConfig.safeParse(v).success);
    }
  });

  it('the tool parameters list exactly the schema values', () => {
    const p = viewToolParameters() as { properties: Record<string, { enum?: string[]; items?: { enum: string[] } }> };
    expect(p.properties.theme!.enum).toEqual(VIEW_IDS.themes);
    expect(p.properties.layout!.enum).toEqual(VIEW_IDS.layouts);
    expect(p.properties.sections!.items!.enum).toEqual(SECTION_IDS);
    expect(p.properties.highlight!.items!.enum).toEqual(HIGHLIGHT_IDS);
  });
});

describe('shareable link: ?view=', () => {
  it('the original page encodes to an empty string', () => {
    expect(core.encode(core.defaults())).toBe('');
    expect(core.isDefault(core.defaults())).toBe(true);
  });

  it('round-trips and stays readable', () => {
    const v = core.merge(core.defaults(), {
      theme: 'terminal',
      layout: 'cards',
      sections: ['whoami', 'skills', 'experience', 'contact'],
      highlight: ['go', 'job-saipos'],
    });
    const s = core.encode(v);
    expect(s).toBe('theme:terminal;layout:cards;sections:whoami,skills,experience,contact;hl:go,job-saipos');
    expect(core.merge(core.defaults(), core.decode(s))).toEqual(v);
  });

  it('round-trips 500 random valid views', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const shuffle = <T>(xs: readonly T[]) => [...xs].sort(() => rnd() - 0.5);
    for (let i = 0; i < 500; i++) {
      const v: FullView = {
        theme: VIEW_IDS.themes[Math.floor(rnd() * VIEW_IDS.themes.length)]!,
        layout: VIEW_IDS.layouts[Math.floor(rnd() * VIEW_IDS.layouts.length)]!,
        sections: shuffle(SECTION_IDS).slice(0, 1 + Math.floor(rnd() * SECTION_IDS.length)),
        highlight: shuffle(HIGHLIGHT_IDS).slice(0, Math.floor(rnd() * VIEW_IDS.limits.maxHighlight)),
      };
      expect(core.merge(core.defaults(), core.decode(core.encode(v)) ?? {})).toEqual(v);
    }
  });

  it.each([
    ['unknown theme', 'theme:rosa'],
    ['unknown id', 'hl:go,job-x'],
    ['markup', 'theme:<script>'],
    ['escaped markup', 'theme%3Aterminal%3Cscript'],
    ['repeated key', 'theme:terminal;theme:claro'],
    ['unknown key', 'theme:terminal;css:red'],
    ['no sections', 'sections:'],
    ['duplicate section', 'sections:skills,skills'],
    ['upper case', 'theme:Terminal'],
    ['too long', `hl:${'go,'.repeat(300)}go`],
    ['empty', ''],
    ['lang is not part of a link', 'lang:en'],
  ])('rejects %s', (_, s) => {
    expect(core.decode(s)).toBeNull();
  });

  it('a valid ?view= wins over the saved view; an invalid one is ignored', () => {
    const storage = new MemoryStorage();
    storage.setItem('jarvis-view', JSON.stringify({ theme: 'claro' }));
    expect(core.initial('?view=theme:terminal', storage)).toMatchObject({ source: 'link', view: { theme: 'terminal' } });
    expect(core.initial('?view=theme:rosa', storage)).toMatchObject({ source: 'saved', view: { theme: 'claro' } });
    expect(core.initial('', new MemoryStorage())).toMatchObject({ source: 'default', view: core.defaults() });
  });

  it('a tampered saved view is ignored', () => {
    const storage = new MemoryStorage();
    storage.setItem('jarvis-view', '{"theme":"x"}');
    expect(core.initial('', storage).source).toBe('default');
    storage.setItem('jarvis-view', 'not json');
    expect(core.initial('', storage).source).toBe('default');
  });
});

describe('early apply on <html>', () => {
  function fakeRoot() {
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    return {
      attrs,
      props,
      setAttribute: (k: string, v: string) => void attrs.set(k, v),
      removeAttribute: (k: string) => void attrs.delete(k),
      style: { setProperty: (k: string, v: string) => void props.set(k, v) },
    };
  }

  it('sets theme, layout, hidden sections and order with attributes and custom properties only', () => {
    const root = fakeRoot();
    core.applyRoot(root, core.merge(core.defaults(), { theme: 'claro', layout: 'timeline', sections: ['experience', 'whoami', 'contact'] }));
    expect(root.attrs.get('data-view-theme')).toBe('claro');
    expect(root.attrs.get('data-theme')).toBe('light');
    expect(root.attrs.get('data-view-layout')).toBe('timeline');
    expect(root.attrs.get('data-view-hide')).toBe('skills projects teamwork education');
    expect(root.attrs.has('data-view-ordered')).toBe(true);
    expect(root.props.get('--view-order-experience')).toBe('0');
    expect(root.props.get('--view-order-whoami')).toBe('1');
    expect(root.props.get('--view-order-skills')).toBe('99');
  });

  it('the original page sets nothing beyond the defaults', () => {
    const root = fakeRoot();
    core.applyRoot(root, core.defaults());
    expect(root.attrs.has('data-view-hide')).toBe(false);
    expect(root.attrs.has('data-view-ordered')).toBe(false);
  });
});

describe('skillsIn (job requirements and view requests to skill IDs)', () => {
  it.each([
    ['Experiência com Golang e Kubernetes (k8s)', ['go', 'kubernetes']],
    ['Node.js and TypeScript', ['nodejs']],
    ['Google Cloud', []],
    ['só backend em Go', ['go']],
    ['RAG, AI agents and tool calling', ['rag', 'agents']],
  ])('%s', (text, ids) => expect(skillsIn(text)).toEqual(ids));
});
