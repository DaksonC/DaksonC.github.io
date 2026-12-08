import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SECTION_IDS, VIEW_IDS } from '../../shared/view.js';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFile(join(REPO, p), 'utf8');
const PAGES = ['index.html', 'pt/index.html'];

/** Every script the site serves, old and new: none of them may parse HTML or evaluate code. */
export const SITE_SCRIPTS = [
  'assets/js/theme.js',
  'assets/js/site.js',
  'assets/js/stats.js',
  'assets/js/jarvis.js',
  'assets/js/view-core.js',
  'assets/js/view.js',
  'assets/js/scene.js',
  'assets/js/scene-3d.js',
];

const stripComments = (js: string) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('page views on the site', () => {
  it('view-core.js runs in <head> right after theme.js (no flash); view.js is deferred', async () => {
    for (const page of PAGES) {
      const html = await read(page);
      const head = html.slice(0, html.indexOf('</head>'));
      expect(head, page).toMatch(/<script src="(\.\.\/)?assets\/js\/theme\.js"><\/script>\s*<script src="(\.\.\/)?assets\/js\/view-core\.js"><\/script>/);
      expect(head, page).toMatch(/<script src="(\.\.\/)?assets\/js\/view\.js" defer><\/script>/);
      expect(head, page).toMatch(/<link rel="stylesheet" href="(\.\.\/)?assets\/css\/view\.css">/);
    }
  });

  it.each(SITE_SCRIPTS)('%s never parses HTML and never evaluates code', async (file) => {
    const code = stripComments(await read(file));
    expect(code).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|setAttribute\(\s*['"]style['"]/);
  });

  it('view.css hides and orders every section of the schema', async () => {
    const css = await read('assets/css/view.css');
    for (const id of SECTION_IDS) {
      expect(css, id).toContain(`:root[data-view-hide~="${id}"] #${id}`);
      expect(css, id).toContain(`:root[data-view-ordered] #${id} { order: var(--view-order-${id}, 0); }`);
    }
  });

  it('view.css styles every theme and layout of the schema', async () => {
    const css = await read('assets/css/view.css');
    for (const t of VIEW_IDS.themes.filter((t) => !['classico', 'escuro', 'claro'].includes(t))) {
      expect(css, t).toContain(`:root[data-view-theme="${t}"] {`);
    }
    for (const l of VIEW_IDS.layouts.filter((l) => l !== 'pagina-unica')) expect(css, l).toContain(`[data-view-layout="${l}"]`);
  });

  it('the compact résumé has print rules for A4', async () => {
    const css = await read('assets/css/view.css');
    const print = css.slice(css.indexOf('@media print'));
    expect(print).toMatch(/@page\s*\{\s*size:\s*A4;/);
    expect(print).toContain(':root[data-view-layout="curriculo-compacto"] body');
    expect(print).toContain('break-inside: avoid');
  });
});

/* ---------- WCAG 2.2 AA contrast of every theme ---------- */

function luminance(hex: string): number {
  const v = hex.replace('#', '');
  const full = v.length === 3 ? [...v].map((c) => c + c).join('') : v;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

function vars(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)].map((m) => [m[1]!, m[2]!]));
}

async function palettes(): Promise<Record<string, Record<string, string>>> {
  const site = await read('assets/css/site.css');
  const view = await read('assets/css/view.css');
  const block = (css: string, selector: string) => {
    const start = css.indexOf(`${selector} {`);
    if (start === -1) throw new Error(`no block ${selector}`);
    return css.slice(start, css.indexOf('}', start));
  };
  const dark = vars(block(site, ':root'));
  const light = { ...dark, ...vars(block(site, ':root[data-theme="light"]')) };
  const out: Record<string, Record<string, string>> = { classico: dark, escuro: dark, claro: light };
  for (const t of ['terminal', 'minimalista', 'alto-contraste', 'holograma']) {
    out[t] = { ...dark, ...vars(block(view, `:root[data-view-theme="${t}"]`)) };
  }
  return out;
}

describe('every theme passes WCAG AA (4.5:1 for text)', async () => {
  const all = await palettes();
  it.each(Object.keys(all))('%s', (theme) => {
    const p = all[theme]!;
    for (const key of ['text', 'fg', 'dim', 'accent', 'placeholder']) {
      expect(contrast(p[key]!, p.bg!), `${theme}: --${key} on --bg`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(p['code-fg']!, p['code-bg']!), `${theme}: code`).toBeGreaterThanOrEqual(4.5);
  });

  it('alto-contraste goes further: 7:1 (AAA) for every text color', () => {
    const p = all['alto-contraste']!;
    for (const key of ['text', 'fg', 'dim', 'accent', 'placeholder']) expect(contrast(p[key]!, p.bg!)).toBeGreaterThanOrEqual(7);
  });

  it('covers every theme of the schema', () => {
    expect(Object.keys(all).sort()).toEqual([...VIEW_IDS.themes].sort());
  });
});
