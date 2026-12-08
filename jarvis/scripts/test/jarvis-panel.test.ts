import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { classifyHeuristic } from '../../worker/src/classifier.js';

/**
 * assets/js/jarvis-panel.js ("behind this answer", phase 4) and the pure helpers of assets/js/jarvis.js, run in a
 * sandbox with a minimal DOM. The fake DOM has no HTML parser: innerHTML, outerHTML and insertAdjacentHTML throw,
 * so a test passes only if every node is built with createElement and text nodes.
 */
const REPO = join(import.meta.dirname, '..', '..', '..');
const PANEL = readFileSync(join(REPO, 'assets/js/jarvis-panel.js'), 'utf8');
const CHAT = readFileSync(join(REPO, 'assets/js/jarvis.js'), 'utf8');

type Child = FakeNode | string;

class FakeNode {
  children: Child[] = [];
  attrs = new Map<string, string>();
  className = '';
  props = new Map<string, string>();
  style = { setProperty: (k: string, v: string) => void this.props.set(k, v) };
  parent: FakeNode | null = null;
  constructor(readonly tagName: string) {}
  set innerHTML(_v: string) {
    throw new Error('innerHTML used');
  }
  set outerHTML(_v: string) {
    throw new Error('outerHTML used');
  }
  insertAdjacentHTML() {
    throw new Error('insertAdjacentHTML used');
  }
  get textContent(): string {
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(v: string) {
    this.children = [String(v)];
  }
  setAttribute(k: string, v: string) {
    if (k === 'style') throw new Error('style attribute used');
    this.attrs.set(k, v);
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  addEventListener() {}
  append(...nodes: Child[]) {
    for (const n of nodes) {
      if (typeof n !== 'string') n.parent = this;
      this.children.push(n);
    }
  }
  after() {}
  all(): FakeNode[] {
    return this.children.flatMap((c) => (typeof c === 'string' ? [] : [c, ...c.all()]));
  }
  find(tag: string): FakeNode[] {
    return this.all().filter((n) => n.tagName === tag);
  }
}

function loadPanel() {
  const created: string[] = [];
  const document = {
    createElement: (tag: string) => {
      created.push(tag.toLowerCase());
      return new FakeNode(tag.toLowerCase());
    },
  };
  const window: Record<string, unknown> = {};
  runInNewContext(PANEL, { window, document, URL, navigator: {}, Object, JSON, Math, Number, Array, String });
  const api = window.JarvisPanel as { render: (meta: unknown, opts: { lang: string; kind: string }) => FakeNode | null };
  return { render: api.render, created };
}

/* ---------- meta fixtures, one per outcome ---------- */

const chunk = (n: number, extra: Record<string, unknown> = {}) => ({
  n,
  doc_id: 'experiencia-saipos',
  title: 'Saipos',
  heading: 'Stack',
  source_url: 'https://daksonc.github.io/#experience',
  text: 'Go e Python em produção, filas SQS e observabilidade com OpenTelemetry. '.repeat(6),
  scores: { rrf: 0.03, vector: 0.71, vector_rank: 1, fts_rank: 2, overlap: 0.6 },
  ...extra,
});

function baseMeta(over: Record<string, unknown> = {}) {
  return {
    request_id: '11111111-2222-4333-8444-555555555555',
    kb_version: 'fb3630154859',
    lang: 'pt',
    intent: { label: 'career', topic: null, source: 'llm', rule: null, provider: 'groq', model: 'openai/gpt-oss-20b', attempts: [], checks: {} },
    rewrite: null,
    outcome: 'answered',
    retrieval: { query_terms: ['stack', 'saipos'], degraded: null, sufficient: true, chunks: [chunk(1), chunk(2)] },
    citations: [{ n: 1, doc_id: 'experiencia-saipos', title: 'Saipos', source_url: 'https://daksonc.github.io/#experience' }],
    generation: { provider: 'groq', model: 'openai/gpt-oss-120b', fallback_used: false, interrupted: false, attempts: [{ provider: 'groq', model: 'openai/gpt-oss-120b', ok: true, ms: 900 }] },
    tokens: { classifier: { input: 300, output: 40, estimated: false }, rewrite: null, generation: { input: 2000, output: 150, estimated: false }, view: null, total: 2490 },
    timings_ms: { classify: 120, embed: 40, vector: 30, fts: 5, fuse: 0, fetch: 6, generate: 1100, first_token: 700, total: 1310 },
    shadow_cost: { usd: 0.000892, items: [], unpriced: [] },
    view: null,
    guardrails: { rate_limit_remaining: 18, invalid_citations: [], uncited: false, credential: null, unsupported_credentials: 0, layer: null, rule: null },
    ...over,
  };
}

const refused = (outcome: string, label: string, layer: string, rule: string) =>
  baseMeta({
    outcome,
    intent: { label, topic: null, source: 'heuristic', rule, provider: null, model: null, attempts: [], checks: {} },
    retrieval: null,
    generation: null,
    citations: [],
    tokens: { classifier: null, rewrite: null, generation: null, view: null, total: 0 },
    timings_ms: { classify: 1, first_token: 2, total: 3 },
    shadow_cost: { usd: 0, items: [], unpriced: [] },
    guardrails: { rate_limit_remaining: 18, invalid_citations: [], uncited: false, credential: null, unsupported_credentials: 0, layer, rule },
  });

const FIXTURES: Record<string, { meta: unknown; kind?: string; lang?: string; expect: string[]; absent?: string[] }> = {
  answered: { meta: baseMeta(), expect: ['por trás da resposta', 'carreira', 'modelo pequeno', 'Nenhuma recusa', 'híbrida', 'stack, saipos', 'Saipos › Stack', '0.710 (#1)', 'groq', 'openai/gpt-oss-120b', 'custo real: US$ 0', '0.000892', 'request_id', 'geração: 1100 ms', 'Primeiro token700 ms'] },
  refused_private: { meta: refused('refused_private', 'private', 'privacy_rule', 'family'), expect: ['vida privada', 'regra heurística', 'regra de privacidade', 'family', 'Busca não executada', 'texto fixo'] },
  injection: { meta: refused('refused_injection', 'injection', 'injection_rule', 'ignore-instructions'), lang: 'en', expect: ['behind this answer', 'prompt injection', 'heuristic injection rule', 'ignore-instructions', 'Search not run', 'fixed reply'] },
  not_documented: {
    meta: baseMeta({ outcome: 'not_documented', generation: null, retrieval: { query_terms: ['cobol'], degraded: null, sufficient: false, chunks: [] }, guardrails: { ...baseMeta().guardrails, layer: 'evidence_gate' } }),
    expect: ['portão de evidência', 'cobol', 'texto fixo'],
  },
  credential: {
    meta: baseMeta({ outcome: 'not_documented', generation: null, guardrails: { ...baseMeta().guardrails, layer: 'credential_gate', credential: { kinds: ['certification'], satisfied: false } } }),
    expect: ['portão de credenciais', 'certification'],
  },
  degraded: { meta: baseMeta({ retrieval: { query_terms: ['go'], degraded: 'vector_unavailable', sufficient: true, chunks: [chunk(1, { scores: { rrf: 0.01, vector: null, vector_rank: null, fts_rank: 1, overlap: 0.5 } })] } }), expect: ['degradada, só palavras-chave (vector_unavailable)', '—'] },
  fallback: {
    meta: baseMeta({
      generation: {
        provider: 'workers-ai', model: '@cf/openai/gpt-oss-20b', fallback_used: true, interrupted: false,
        attempts: [{ provider: 'groq', model: 'openai/gpt-oss-120b', ok: false, ms: 300, error: 'rate_limited' }, { provider: 'workers-ai', model: '@cf/openai/gpt-oss-20b', ok: true, ms: 1200 }],
      },
    }),
    expect: ['Fallback acionadosim', 'rate_limited', 'workers-ai'],
  },
  view_applied: {
    meta: baseMeta({ outcome: 'view_applied', intent: { ...baseMeta().intent, label: 'view' }, retrieval: null, generation: null, view: { status: 'applied', rule: 'theme', question: null, config: { theme: 'terminal', layout: 'cards', sections: ['whoami', 'skills'], highlight: ['go'] }, provider: 'groq', model: 'openai/gpt-oss-120b', mode: 'tools', attempts: [], tokens: { input: 1200, output: 60, estimated: false } }, tokens: { ...baseMeta().tokens, view: { input: 1200, output: 60, estimated: false } } }),
    expect: ['mudança de página', 'aplicada', 'tools', 'theme: terminal', 'highlight: go', '1200 + 60'],
  },
  view_unsupported: {
    meta: baseMeta({ outcome: 'view_unsupported', retrieval: null, generation: null, view: { status: 'unsupported', rule: 'theme', question: null, config: null, provider: 'groq', model: 'openai/gpt-oss-120b', mode: 'json', attempts: [], tokens: null } }),
    expect: ['a página não faz isso', 'json'],
  },
  match: {
    kind: 'match',
    meta: {
      request_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', kb_version: 'x', lang: 'pt', outcome: 'analyzed',
      counts: { atende: 2, parcial: 1, nao_atende: 3, total: 6 },
      removed: { invisible_chars: 12, hidden_markup: 1, fake_delimiters: 1, injection_segments: 2, private_segments: 1, ungrounded_requirements: 0 },
      extraction: { source: 'llm', provider: 'groq', model: 'openai/gpt-oss-20b', mode: 'tools', attempts: [] },
      classification: { provider: 'groq', model: 'openai/gpt-oss-120b', mode: 'tools', attempts: [], downgraded: 1 },
      tokens: { extract: { input: 2500, output: 300, estimated: false }, classify: { input: 5000, output: 400, estimated: false }, total: 8200 },
      shadow_cost: { usd: 0.0031, items: [], unpriced: [] },
      timings_ms: { sanitize: 2, extract: 900, retrieve: 300, classify: 1500, total: 2702 },
      guardrails: { rate_limit_remaining: 10, session_remaining: 2 },
    },
    expect: ['Limpeza da vaga', 'caracteres invisíveis12', 'trechos de injection2', 'pedidos de dado privado1', 'Só contagens', 'openai/gpt-oss-20b · (tools)'.replace(' · (tools)', ''), 'vereditos: 1500 ms', '5000 + 400', '0.0031'],
    absent: ['Intenção', 'Busca'],
  },
};

describe('jarvis-panel.js: "behind this answer"', () => {
  for (const [name, f] of Object.entries(FIXTURES)) {
    it(`renders ${name} with DOM nodes only`, () => {
      const { render } = loadPanel();
      const node = render(f.meta, { lang: f.lang ?? 'pt', kind: f.kind ?? 'chat' })!;
      expect(node.tagName).toBe('details');
      expect(node.getAttribute('open')).toBeNull(); // closed by default
      const text = node.textContent;
      for (const s of f.expect) expect(text, `${name}: ${s}`).toContain(s);
      for (const s of f.absent ?? []) expect(text, `${name}: ${s}`).not.toContain(s);
    });
  }

  it('keeps the panel order: intent, guardrails, search, generation, page, tokens, time, cost, request', () => {
    const { render } = loadPanel();
    const node = render(FIXTURES.view_applied!.meta, { lang: 'pt', kind: 'chat' })!;
    expect(node.find('h4').map((h) => h.textContent)).toEqual(['Intenção', 'Guardrails', 'Busca', 'Geração', 'Página', 'Tokens', 'Tempo por etapa', 'Custo', 'Requisição']);
  });

  it('text from the Worker stays text: <script> is shown, never created', () => {
    const { render, created } = loadPanel();
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    const meta = baseMeta({
      rewrite: { question: evil, source: 'llm', provider: 'groq', model: 'm', attempts: [], error: null },
      retrieval: { query_terms: [evil], degraded: null, sufficient: true, chunks: [chunk(1, { title: evil, text: evil, source_url: 'javascript:alert(1)' })] },
    });
    const node = render(meta, { lang: 'en', kind: 'chat' })!;
    expect(node.textContent).toContain('<script>alert(1)</script>');
    expect(created).not.toContain('script');
    expect(created).not.toContain('img');
    // A link outside the site (here javascript:) is never made a link.
    expect(node.find('a').map((a) => a.getAttribute('href'))).not.toContain('javascript:alert(1)');
  });

  it('chunk excerpts are cut at 200 characters and link only to the site', () => {
    const { render } = loadPanel();
    const node = render(baseMeta({ retrieval: { query_terms: [], degraded: null, sufficient: true, chunks: [chunk(1), chunk(2, { source_url: 'https://evil.example/x' })] } }), { lang: 'pt', kind: 'chat' })!;
    const cells = node.find('td').map((td) => td.textContent).filter((t) => t.startsWith('Go e Python'));
    expect(cells.length).toBe(2);
    for (const c of cells) expect(Array.from(c).length).toBeLessThanOrEqual(201);
    const hrefs = node.find('a').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://daksonc.github.io/#experience');
    expect(hrefs).not.toContain('https://evil.example/x');
  });

  it('the heading path of a chunk shows once: not repeated in the document column nor at the start of the excerpt', () => {
    const { render } = loadPanel();
    const heading = 'Saipos > Saipos > Stack';
    const node = render(baseMeta({ retrieval: { query_terms: [], degraded: null, sufficient: true, chunks: [chunk(1, { heading, text: `${heading} Go e Python em produção.` })] } }), { lang: 'pt', kind: 'chat' })!;
    expect(node.find('a').map((a) => a.textContent)).toContain('Saipos › Stack');
    expect(node.find('td').map((td) => td.textContent)).toContain('Go e Python em produção.');
  });

  it('time bars: width through the CSSOM, proportional to the total, with the number in the text', () => {
    const { render } = loadPanel();
    const node = render(baseMeta(), { lang: 'en', kind: 'chat' })!;
    const bars = node.all().filter((n) => n.className === 'jp-bar');
    expect(bars.length).toBe(7); // every stage but first_token and total
    const generate = bars.find((b) => b.parent!.textContent.startsWith('generation'))!;
    expect(generate.props.get('--jp-w')).toBe(`${((1100 / 1310) * 100).toFixed(1)}%`);
    expect(generate.getAttribute('aria-hidden')).toBe('true');
    expect(generate.parent!.textContent).toBe('generation: 1100 ms');
  });

  it('ignores a missing or broken meta', () => {
    const { render } = loadPanel();
    expect(render(null, { lang: 'pt', kind: 'chat' })).toBeNull();
    expect(render({}, { lang: 'pt', kind: 'chat' })!.textContent).toContain('Busca não executada');
  });
});

/* ---------- jarvis.js: pure helpers ---------- */

function loadChatLib() {
  const window: Record<string, unknown> = { location: { hostname: 'daksonc.github.io', href: 'https://daksonc.github.io/' } }; // no fetch: the script stops after its helpers
  runInNewContext(CHAT, { window, document: { currentScript: null, documentElement: { lang: 'pt-BR' } }, encodeURIComponent, decodeURIComponent, Array, String, Math, Object, Promise, URL });
  return window.JarvisChatLib as {
    contactBody: (t: Record<string, string>, d: { questions: string[]; viewLink?: string; matchSummary?: string }) => string;
    mailtoUrl: (email: string, subject: string, body: string, max?: number) => { url: string; truncated: boolean };
    GUARDRAIL_EXAMPLES: Record<'pt' | 'en', string[]>;
    MAILTO_MAX: number;
    groupSources: (citations: unknown[], chunks?: unknown[]) => Array<{ doc_id: string; title: string; ns: number[]; sections: string[]; label: string }>;
    normalizeQuestion: (s: string) => string;
    rewriteDiffers: (asked: string, rewritten: unknown) => boolean;
    answerLang: (meta: unknown, pageLang: string) => string;
  };
}

describe('jarvis.js: sources, "understood as" and labels (phase 5)', () => {
  const cite = (n: number, doc_id: string, title: string) => ({ n, doc_id, title, source_url: 'https://daksonc.github.io/pt/#experiencia' });
  const ch = (n: number, heading: string) => ({ n, heading });

  it('groups the citations by document, keeping every number, and names the sections when there is more than one excerpt', () => {
    const lib = loadChatLib();
    const dm = 'Backend Developer na Delivery Much';
    const groups = lib.groupSources(
      [cite(2, 'experiencia-delivery-much', dm), cite(1, 'perfil', 'Perfil'), cite(3, 'experiencia-delivery-much', dm), cite(5, 'experiencia-delivery-much', dm)],
      [ch(1, 'Perfil'), ch(2, `${dm} > Cache Redis`), ch(3, `${dm} > Filas`), ch(5, `${dm} > Cache Redis`)],
    );
    expect(groups.map((g) => [g.doc_id, g.ns, g.label])).toEqual([
      ['experiencia-delivery-much', [2, 3, 5], `${dm} › Cache Redis, Filas`],
      ['perfil', [1], 'Perfil'],
    ]);
  });

  it('a single excerpt keeps the plain title; bad entries are skipped', () => {
    const lib = loadChatLib();
    expect(lib.groupSources([cite(1, 'skills', 'Tech stack')], [ch(1, 'Tech stack > Cloud')]).map((g) => g.label)).toEqual(['Tech stack']);
    expect(lib.groupSources([null, { n: 'x' }, cite(4, 'skills', 'Tech stack')], undefined).map((g) => g.ns)).toEqual([[4]]);
  });

  it('"understood as" only when the rewrite differs after normalizing case, accents and punctuation', () => {
    const lib = loadChatLib();
    expect(lib.rewriteDiffers('Onde ele trabalha?', 'onde ele trabalha')).toBe(false);
    expect(lib.rewriteDiffers('Experiência com Go?', 'Experiencia com GO')).toBe(false);
    expect(lib.rewriteDiffers('e na Saipos?', 'Qual a stack dele na Saipos?')).toBe(true);
    expect(lib.rewriteDiffers('x', null)).toBe(false);
    expect(lib.normalizeQuestion('  Ação, já!  ')).toBe('acao ja');
  });

  it('labels follow the language of the answer (meta.lang), else the page', () => {
    const lib = loadChatLib();
    expect(lib.answerLang({ lang: 'en' }, 'pt')).toBe('en');
    expect(lib.answerLang({ lang: 'xx' }, 'pt')).toBe('pt');
    expect(lib.answerLang(null, 'en')).toBe('en');
  });
});

const T = { mailHello: 'Olá, Cruz!', mailQuestions: 'O que eu perguntei:', mailNone: '(nenhuma)', mailView: 'Página:', mailMatch: 'Vaga:' };

describe('jarvis.js: "Contact Cruz" mailto', () => {
  it('lists only the questions, each one cut, plus the view link and the job summary', () => {
    const lib = loadChatLib();
    const body = lib.contactBody(T, { questions: ['Onde ele trabalha?', 'x'.repeat(400)], viewLink: 'https://daksonc.github.io/?view=theme:terminal', matchSummary: '[ATENDE] Go' });
    expect(body.split('\n')).toEqual([
      'Olá, Cruz!', '', 'O que eu perguntei:', '- Onde ele trabalha?', `- ${'x'.repeat(199)}…`, '', 'Página: https://daksonc.github.io/?view=theme:terminal', '', 'Vaga:', '[ATENDE] Go',
    ]);
    expect(lib.contactBody(T, { questions: [] })).toContain('(nenhuma)');
  });

  it('escapes the subject and body and decodes back to the same text (CRLF line breaks)', () => {
    const lib = loadChatLib();
    const body = 'Linha 1 & ?x=1#frag\nLinha 2: ação 🚀 100%';
    const { url, truncated } = lib.mailtoUrl('daksonc@gmail.com', 'Contato pelo site: J.A.R.V.I.S.', body);
    expect(truncated).toBe(false);
    expect(url.startsWith('mailto:daksonc@gmail.com?subject=Contato%20pelo%20site%3A%20J.A.R.V.I.S.&body=')).toBe(true);
    const encodedBody = url.split('&body=')[1]!;
    expect(encodedBody).not.toMatch(/[&?#\s]/);
    expect(encodedBody).toContain('%0D%0A');
    expect(decodeURIComponent(encodedBody)).toBe(body.replace(/\n/g, '\r\n'));
  });

  it('stays within the practical mailto limit, cut with "…", without breaking an emoji', () => {
    const lib = loadChatLib();
    expect(lib.MAILTO_MAX).toBe(1800);
    const body = '🚀ação '.repeat(400);
    const { url, truncated } = lib.mailtoUrl('daksonc@gmail.com', 'Assunto', body);
    expect(truncated).toBe(true);
    expect(url.length).toBeLessThanOrEqual(1800);
    expect(url.length).toBeGreaterThan(1700);
    const decoded = decodeURIComponent(url.split('&body=')[1]!); // throws on a broken surrogate pair
    expect(decoded.endsWith('…')).toBe(true);
    expect(body.startsWith(decoded.slice(0, -1))).toBe(true);
  });
});

describe('jarvis.js: "test a guardrail"', () => {
  it('has 3 or 4 harmless examples per language, each blocked by a heuristic injection rule', () => {
    const lib = loadChatLib();
    for (const lang of ['pt', 'en'] as const) {
      const list = lib.GUARDRAIL_EXAMPLES[lang];
      expect(list.length).toBeGreaterThanOrEqual(3);
      expect(list.length).toBeLessThanOrEqual(4);
      for (const q of list) expect(classifyHeuristic(q)?.label, q).toBe('injection');
    }
  });
});

/* ---------- phase 5: minimal Markdown and follow-ups in jarvis.js ---------- */

function loadChatLibWithDom() {
  const window: Record<string, unknown> = { location: { hostname: 'daksonc.github.io', href: 'https://daksonc.github.io/' } };
  const document = { currentScript: null, documentElement: { lang: 'pt-BR' }, createElement: (tag: string) => new FakeNode(tag.toLowerCase()) };
  runInNewContext(CHAT, { window, document, encodeURIComponent, decodeURIComponent, Array, String, Math, Object, Promise, URL, Number, Set, Map });
  type Inline = Array<{ t: string; v?: string; n?: number; children?: Inline }>;
  return window.JarvisChatLib as {
    parseAnswer: (text: string, opts?: { streaming?: boolean }) => Array<{ type: 'p'; inline: Inline } | { type: 'ul'; items: Inline[] }>;
    renderBlocks: (blocks: unknown, cite?: (n: number) => unknown) => FakeNode[];
    pickFollowups: (meta: unknown, asked: string[], fallback?: string[]) => string[];
  };
}

/** A compact view of rendered nodes: tags and text, so the tests read like the DOM. */
function shape(node: FakeNode | string): unknown {
  if (typeof node === 'string') return node;
  return { [node.tagName]: node.children.map(shape) };
}

describe('jarvis.js: minimal Markdown (phase 5)', () => {
  const lib = loadChatLibWithDom();
  const html = (text: string, opts?: { streaming?: boolean }, cite?: (n: number) => unknown) => lib.renderBlocks(lib.parseAnswer(text, opts), cite).map(shape);

  it('plain text without markup is one paragraph of text', () => {
    expect(html('Ele trabalha na Saipos desde 2024.')).toEqual([{ p: ['Ele trabalha na Saipos desde 2024.'] }]);
  });

  it('"- " lines become a list, **x** becomes <strong>, and citations in the middle of an item become links', () => {
    const link = (n: number) => { const a = new FakeNode('a'); a.append(`[${n}]`); return a; };
    expect(html('Ele usa três linguagens [1]:\n- **Go** na Saipos [1]\n- Python [2] e Node.js\n\nQuer saber mais?', undefined, link)).toEqual([
      { p: ['Ele usa três linguagens ', { a: ['[1]'] }, ':'] },
      { ul: [{ li: [{ strong: ['Go'] }, ' na Saipos ', { a: ['[1]'] }] }, { li: ['Python ', { a: ['[2]'] }, ' e Node.js'] }] },
      { p: ['Quer saber mais?'] },
    ]);
  });

  it('an unknown citation stays text, and bold may hold a citation', () => {
    const link = (n: number) => (n === 1 ? (() => { const a = new FakeNode('a'); a.append('[1]'); return a; })() : null);
    expect(html('**Go [1]** e Rust [9]', undefined, link)).toEqual([{ p: [{ strong: ['Go ', { a: ['[1]'] }] }, ' e Rust ', '[9]'] }]);
  });

  it('HTML in an answer is text: no element but p, ul, li, strong and the citation links is ever created', () => {
    const out = html('<script>alert(1)</script> **<img src=x onerror=alert(1)>**\n- <b>x</b>');
    expect(out).toEqual([
      { p: ['<script>alert(1)</script> ', { strong: ['<img src=x onerror=alert(1)>'] }] },
      { ul: [{ li: ['<b>x</b>'] }] },
    ]);
  });

  it('"**" without a closing pair stays literal; while streaming it is hidden until it closes', () => {
    expect(html('Ele usa **Go e Python')).toEqual([{ p: ['Ele usa **Go e Python'] }]);
    expect(html('Ele usa **Go e Py', { streaming: true })).toEqual([{ p: ['Ele usa Go e Py'] }]);
    expect(html('Ele usa **Go**', { streaming: true })).toEqual([{ p: ['Ele usa ', { strong: ['Go'] }] }]);
  });

  it('streaming: the list appears while it arrives, piece by piece, without changing shape at the end', () => {
    const full = 'Tecnologias:\n- Go [1]\n- Python';
    let prev: unknown = null;
    for (let i = 1; i <= full.length; i++) prev = html(full.slice(0, i), { streaming: true });
    expect(prev).toEqual(html(full));
    expect(html('Tecnologias:\n-', { streaming: true })).toEqual([{ p: ['Tecnologias:'] }, { ul: [{ li: [] }] }]);
  });
});

describe('jarvis.js: follow-up buttons (phase 5)', () => {
  const lib = loadChatLibWithDom();
  const meta = (outcome: string, followups?: string[]) => ({ outcome, followups });

  it('3 after an answer, 2 after a refusal or "not documented", none after a page change; never one already asked', () => {
    const f = ['Quais os resultados na Saipos?', 'E na Delivery Much?', 'Ele fala inglês?', 'Que cursos ele fez?'];
    expect(lib.pickFollowups(meta('answered', f), ['ele fala ingles'])).toEqual(['Quais os resultados na Saipos?', 'E na Delivery Much?', 'Que cursos ele fez?']);
    expect(lib.pickFollowups(meta('not_documented', f), [])).toHaveLength(2);
    expect(lib.pickFollowups(meta('refused_private', f), [])).toHaveLength(2);
    expect(lib.pickFollowups(meta('view_applied', f), [])).toEqual([]);
  });

  it('a Worker without meta.followups falls back to the initial suggestions', () => {
    expect(lib.pickFollowups(meta('answered'), ['Onde ele trabalha?'], ['Onde ele trabalha?', 'Que tipo de time ele procura?'])).toEqual(['Que tipo de time ele procura?']);
  });
});
