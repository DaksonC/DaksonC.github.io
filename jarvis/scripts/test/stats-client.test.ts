import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/** assets/js/stats.js runs as a classic script; here it runs in a sandbox and its pure functions are tested. */
const REPO = join(import.meta.dirname, '..', '..', '..');
const SOURCE = readFileSync(join(REPO, 'assets/js/stats.js'), 'utf8');

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

interface Beacon {
  url: string;
  body: string;
}

function load(opts: { nav?: Record<string, unknown>; path?: string; search?: string; referrer?: string; lang?: string; width?: number; storage?: MemoryStorage; host?: string } = {}) {
  const beacons: Beacon[] = [];
  const storage = opts.storage ?? new MemoryStorage();
  const host = opts.host ?? 'daksonc.github.io';
  const navigator = {
    sendBeacon: (url: string, body: string) => {
      beacons.push({ url, body });
      return true;
    },
    ...opts.nav,
  };
  const document = {
    referrer: opts.referrer ?? '',
    documentElement: { getAttribute: () => opts.lang ?? 'en' },
    querySelector: () => null,
  };
  const window = {
    navigator,
    location: { pathname: opts.path ?? '/', search: opts.search ?? '', hostname: host },
    innerWidth: opts.width ?? 1280,
    sessionStorage: storage,
  } as Record<string, unknown>;
  runInNewContext(SOURCE, { window, document, URL, URLSearchParams, JSON });
  const api = window.JarvisStats as {
    track: (e: string) => void;
    lib: {
      shouldSend: (nav: unknown, win?: unknown) => boolean;
      pagePath: (p: string) => string | null;
      normalizeSource: (referrer: string, search: string, ownHost: string, sessionSource: string | null) => string;
      screenType: (w: number) => string;
    };
  };
  return { api, beacons, storage, events: () => beacons.map((b) => JSON.parse(b.body) as Record<string, unknown>) };
}

describe('stats.js: the visitor decides', () => {
  it('sends nothing with Global Privacy Control, Do Not Track or an automated browser', () => {
    for (const nav of [{ globalPrivacyControl: true }, { doNotTrack: '1' }, { webdriver: true }]) {
      const { beacons } = load({ nav });
      expect(beacons, JSON.stringify(nav)).toHaveLength(0);
    }
    const { api } = load();
    expect(api.lib.shouldSend({ sendBeacon() {}, doNotTrack: '0', globalPrivacyControl: false })).toBe(true);
    expect(api.lib.shouldSend({ sendBeacon() {} }, { doNotTrack: '1' })).toBe(false);
    expect(api.lib.shouldSend({})).toBe(false); // no sendBeacon: nothing
  });

  it('sends one pageview with closed-list values only', () => {
    const { beacons, events } = load({ path: '/pt/', lang: 'pt', referrer: 'https://www.linkedin.com/feed/', width: 390 });
    expect(beacons).toHaveLength(1);
    expect(beacons[0]!.url).toBe('https://jarvis.daksonc.workers.dev/visit');
    expect(events()[0]).toEqual({ event: 'pageview', page: '/pt/', lang: 'pt', first: true, source: 'linkedin', screen: 'mobile' });
  });

  it('a reload in the same session is not a new session, and keeps the original source', () => {
    const storage = new MemoryStorage();
    load({ storage, referrer: 'https://www.google.com/' });
    const second = load({ storage, referrer: 'https://daksonc.github.io/', path: '/about/' });
    expect(second.events()[0]).toMatchObject({ first: false, source: 'google', page: '/about/' });
    // The mark stays in the browser and holds no identifier.
    expect(JSON.parse(storage.getItem('jarvis-stats')!)).toEqual({ pageview: 1, source: 'google' });
  });

  it('counts chat_open apart, first once per session', () => {
    const storage = new MemoryStorage();
    const { api, events } = load({ storage });
    api.track('chat_open');
    api.track('chat_open');
    expect(events().map((e) => [e.event, e.first])).toEqual([
      ['pageview', true],
      ['chat_open', true],
      ['chat_open', false],
    ]);
  });

  it('ignores pages outside the closed list', () => {
    expect(load({ path: '/stats/' }).beacons).toHaveLength(0);
    const { api } = load();
    expect(api.lib.pagePath('/index.html')).toBe('/');
    expect(api.lib.pagePath('/pt/sobre/')).toBe('/pt/sobre/');
    expect(api.lib.pagePath('/QuickNode/')).toBeNull();
  });
});

describe('stats.js: source normalization', () => {
  const { api } = load();
  const src = (referrer: string, search = '', session: string | null = null) => api.lib.normalizeSource(referrer, search, 'daksonc.github.io', session);

  it.each([
    ['https://www.linkedin.com/in/someone/', 'linkedin'],
    ['https://lnkd.in/abc', 'linkedin'],
    ['https://www.google.com.br/', 'google'],
    ['https://www.google.com/', 'google'],
    ['https://github.com/DaksonC', 'github'],
    ['https://www.bing.com/search?q=x', 'bing'],
    ['https://chatgpt.com/', 'ia'],
    ['https://www.perplexity.ai/search', 'ia'],
    ['https://gemini.google.com/app', 'ia'],
    ['https://copilot.microsoft.com/', 'ia'],
    ['https://claude.ai/chat/x', 'ia'],
    ['https://news.ycombinator.com/', 'outro'],
    ['https://notgoogle.example/', 'outro'],
    ['', 'direto'],
    ['not a url', 'direto'],
  ])('%s -> %s', (referrer, expected) => {
    expect(src(referrer)).toBe(expected);
  });

  it('prefers utm_source and maps it to the same closed list', () => {
    expect(src('https://www.google.com/', '?utm_source=LinkedIn&utm_medium=post')).toBe('linkedin');
    expect(src('', '?utm_source=newsletter')).toBe('outro');
  });

  it('inside the site, keeps the session source', () => {
    expect(src('https://daksonc.github.io/', '', 'github')).toBe('github');
    expect(src('https://daksonc.github.io/', '', null)).toBe('direto');
  });

  it('screen type by width', () => {
    expect(api.lib.screenType(390)).toBe('mobile');
    expect(api.lib.screenType(768)).toBe('mobile');
    expect(api.lib.screenType(1280)).toBe('desktop');
  });
});

describe('stats.js: hygiene', () => {
  it('no cookies, no localStorage, no HTML parsing, no fingerprinting APIs', () => {
    const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/document\.cookie|localStorage|innerHTML|eval\(|new Function|canvas|getContext|userAgent|hardwareConcurrency|deviceMemory|plugins|getTimezoneOffset|Intl\.DateTimeFormat/);
  });

  it('uses the same Worker URL as the chat (the one in the CSP)', () => {
    const jarvis = readFileSync(join(REPO, 'assets/js/jarvis.js'), 'utf8');
    const pick = (js: string) => /apiUrl: '([^']+)'/.exec(js)?.[1];
    expect(pick(SOURCE)).toBe(pick(jarvis));
  });
});
