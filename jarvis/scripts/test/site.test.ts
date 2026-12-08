import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devHtml, pageCsp } from '../lib/site.js';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFile(join(REPO, p), 'utf8');
const PAGES = ['index.html', 'pt/index.html'];

/** The chat config lives in one place in jarvis.js; the CSP and the Worker limits must agree with it. */
async function chatConfig() {
  const js = await read('assets/js/jarvis.js');
  const pick = (key: string) => new RegExp(`${key}: '?([^',\\n]+)'?,`).exec(js)?.[1];
  return { js, apiUrl: pick('apiUrl')!, maxHistory: Number(pick('maxHistoryMessages')), maxChars: Number(pick('maxMessageChars')) };
}

describe('site and chat wiring', () => {
  it('CSP: allows the Worker and Turnstile, and nothing unsafe', async () => {
    const { apiUrl } = await chatConfig();
    expect(apiUrl).toMatch(/^https:\/\//);
    for (const page of PAGES) {
      const csp = pageCsp(await read(page));
      expect(csp.get('connect-src'), page).toEqual(["'self'", apiUrl]);
      expect(csp.get('script-src'), page).toEqual(["'self'", 'https://challenges.cloudflare.com']);
      expect(csp.get('frame-src'), page).toEqual(['https://challenges.cloudflare.com']);
      expect(csp.get('style-src'), page).toEqual(["'self'"]);
      expect(csp.get('form-action'), page).toEqual(["'none'"]);
      const all = [...csp.values()].flat().join(' ');
      expect(all, page).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    }
  });

  it('both pages load the chat assets with defer and keep the page usable without them', async () => {
    for (const page of PAGES) {
      const html = await read(page);
      expect(html).toMatch(/<script src="(\.\.\/)?assets\/js\/jarvis\.js" defer><\/script>/);
      expect(html).toMatch(/<link rel="stylesheet" href="(\.\.\/)?assets\/css\/jarvis\.css">/);
      expect(html).not.toContain('challenges.cloudflare.com/turnstile'); // loaded only when the chat opens
    }
  });

  it('jarvis.js and jarvis-panel.js never parse HTML, never evaluate code and never write a style attribute', async () => {
    for (const file of ['assets/js/jarvis.js', 'assets/js/jarvis-panel.js']) {
      const code = (await read(file)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // comments may name them
      expect(code, file).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|localStorage/);
      expect(code, file).not.toMatch(/setAttribute\(\s*'style'|style:\s*['`]|\.style\.(?!setProperty|removeProperty)\w+\s*=/);
    }
    // Phase 5: the only thing kept is the "Wide" panel preference ('1' or '0') for the tab session. The conversation
    // is never stored: every sessionStorage use goes through that one key.
    const chat = (await read('assets/js/jarvis.js')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(chat).toContain("const WIDE_KEY = 'jarvis-wide';");
    const uses = [...chat.matchAll(/sessionStorage\.(\w+)\(([^,)]*)/g)].map((m) => `${m[1]}(${m[2]})`);
    expect(uses.sort()).toEqual(['getItem(WIDE_KEY)', 'setItem(WIDE_KEY)']);
    expect(chat.match(/sessionStorage/g)).toHaveLength(2);
    expect(await read('assets/js/jarvis-panel.js')).not.toMatch(/sessionStorage/);
  });

  it('the "behind this answer" panel is off the critical path: no page loads it, jarvis.js does on the first answer', async () => {
    for (const page of [...PAGES, 'about/index.html', 'pt/sobre/index.html']) {
      expect(await read(page), page).not.toMatch(/jarvis-panel\.(js|css)/);
    }
    const { js } = await chatConfig();
    expect(js).toContain("new URL('jarvis-panel.js', base)");
    expect(js).toContain("new URL('../css/jarvis-panel.css', base)");
  });

  it('jarvis.js limits match the Worker config', async () => {
    const { maxHistory, maxChars } = await chatConfig();
    const toml = await read('jarvis/worker/wrangler.toml');
    const prodVars = toml.slice(toml.indexOf('[vars]'), toml.indexOf('[env.local]'));
    expect(prodVars).toContain(`MAX_HISTORY_MESSAGES = "${maxHistory}"`);
    expect(prodVars).toContain(`MAX_MESSAGE_CHARS = "${maxChars}"`);
  });

  it('the dev server only adds the local API origin to connect-src', async () => {
    const html = devHtml(await read('index.html'), 'http://localhost:8788');
    const csp = pageCsp(html);
    expect(csp.get('connect-src')).toContain('http://localhost:8788');
    expect(csp.get('script-src')).toEqual(pageCsp(await read('index.html')).get('script-src'));
    expect(html).toContain('<meta name="jarvis-dev-api" content="http://localhost:8788">');
  });

  it('the stats panel is private: noindex, same CSP rules, linked from nowhere, no HTML parsing', async () => {
    const { apiUrl } = await chatConfig();
    const html = await read('stats/index.html');
    expect(html).toMatch(/<meta name="robots" content="noindex[^"]*">/);
    const csp = pageCsp(html);
    expect(csp.get('connect-src')).toEqual(["'self'", apiUrl]);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect([...csp.values()].flat().join(' ')).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    for (const page of PAGES) expect(await read(page), page).not.toMatch(/href="[^"]*stats\/?"/);
    const js = (await read('assets/js/stats-panel.js')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|localStorage/);
    expect(/var API = '([^']+)'/.exec(js)?.[1]).toBe(apiUrl);
  });
});
