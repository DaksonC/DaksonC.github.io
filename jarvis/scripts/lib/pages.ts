/**
 * Static, crawler-readable pages built from jarvis/knowledge (ADR-001 §3.11): about/ (EN), pt/sobre/ (PT),
 * llms.txt, llms-full.txt, the JSON-LD of the home pages and sitemap.xml. Pure functions; scripts/build-pages.ts
 * does the I/O. Only facts from the knowledge base or the site go in. pessoal.md stays out, and so does
 * compensation.
 */
import { parseDoc, stripHtmlComments, type ParsedDoc } from '../../shared/markdown.js';

export const SITE = 'https://daksonc.github.io';
export const WORKER = 'https://jarvis.daksonc.workers.dev';
export const LINKEDIN = 'https://www.linkedin.com/in/dakson-chaves-cruz-3b22b7244/';
export const GITHUB = 'https://github.com/DaksonC';
export const EMAIL = 'daksonc@gmail.com';
export type Lang = 'en' | 'pt';

/** Files that never become public pages. */
export const EXCLUDED_DOCS = ['pessoal'];
/** FAQ sections left out of the pages (compensation is discussed directly, never published). */
const EXCLUDED_FAQ = /compensation|remunera|salár|salar|pretens/i;

export interface Doc extends ParsedDoc {
  path: string;
}

export function loadDocs(files: Array<{ path: string; raw: string }>): Doc[] {
  return files.map((f) => ({ ...parseDoc(f.raw, f.path), path: f.path })).filter((d) => !EXCLUDED_DOCS.includes(d.meta.id));
}

// ---------------------------------------------------------------------------------------------------------
// Minimal Markdown for the subset the knowledge base uses: headings, paragraphs, "-" lists, **bold**, `code`,
// [text](url) and bare URLs. Everything is escaped first; links are only http(s) and mailto.

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:])/g, (_m, pre: string, url: string) => `${pre}<a href="${url}">${url}</a>`);
  out = out.replace(/(^|[\s(:])([\w.+-]+@[\w-]+\.[\w.]+[a-z])/gi, (_m, pre: string, mail: string) => `${pre}<a href="mailto:${mail}">${mail}</a>`);
  return out;
}

interface Block {
  type: 'heading' | 'p' | 'ul';
  level?: number;
  text?: string;
  items?: string[];
}

export function blocks(markdown: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  let list: string[] | null = null;
  const flush = () => {
    if (para.length) out.push({ type: 'p', text: para.join(' ') });
    if (list) out.push({ type: 'ul', items: list });
    para = [];
    list = null;
  };
  for (const raw of stripHtmlComments(markdown).split(/\r?\n/)) {
    const line = raw.trim();
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (h) {
      flush();
      out.push({ type: 'heading', level: h[1]!.length, text: h[2]!.trim() });
    } else if (/^[-*]\s+/.test(line)) {
      if (para.length) flush();
      (list ??= []).push(line.replace(/^[-*]\s+/, ''));
    } else {
      if (list) flush();
      para.push(line);
    }
  }
  flush();
  return out;
}

/** Renders a doc body. Markdown "#" becomes h{base}, "##" h{base+1}... The doc's own "#" title can be dropped (then "##" is h{base+1} under a heading the caller writes). */
export function renderMarkdown(markdown: string, base: number, dropTitle = false): string {
  return blocks(markdown)
    .filter((b) => !(dropTitle && b.type === 'heading' && b.level === 1))
    .map((b) => {
      if (b.type === 'heading') {
        const level = Math.min(6, base + b.level! - 1);
        return `<h${level}>${inline(b.text!)}</h${level}>`;
      }
      if (b.type === 'ul') return `<ul class="list" role="list">\n${b.items!.map((i) => `  <li>${inline(i)}</li>`).join('\n')}\n</ul>`;
      return `<p>${inline(b.text!)}</p>`;
    })
    .join('\n');
}

/** Markdown with headings shifted down by `shift` levels (for llms-full.txt). */
export function shiftMarkdown(markdown: string, shift: number, dropTitle = false): string {
  return blocks(markdown)
    .filter((b) => !(dropTitle && b.type === 'heading' && b.level === 1))
    .map((b) => {
      if (b.type === 'heading') return `${'#'.repeat(Math.min(6, b.level! + shift))} ${b.text}`;
      if (b.type === 'ul') return b.items!.map((i) => `- ${i}`).join('\n');
      return b.text!;
    })
    .join('\n\n');
}

/** First paragraph of a doc (plain text), used for descriptions. */
export function firstParagraph(doc: Doc): string {
  return blocks(doc.body).find((b) => b.type === 'p')?.text?.replace(/\*\*/g, '') ?? '';
}

/** FAQ as question/answer pairs, compensation excluded. */
export function faqEntries(doc: Doc): Array<{ q: string; a: string }> {
  const out: Array<{ q: string; a: string }> = [];
  let current: { q: string; a: string[] } | null = null;
  for (const b of blocks(doc.body)) {
    if (b.type === 'heading' && b.level === 2) {
      if (current) out.push({ q: current.q, a: current.a.join(' ') });
      current = { q: b.text!, a: [] };
    } else if (current && b.type === 'p') current.a.push(b.text!);
    else if (current && b.type === 'ul') current.a.push(b.items!.join('; '));
  }
  if (current) out.push({ q: current.q, a: current.a.join(' ') });
  // A section still waiting for Cruz (only a TODO comment, removed above) is not a question with an answer.
  return out.filter((e) => !EXCLUDED_FAQ.test(e.q) && e.a.trim() !== '');
}

/** The FAQ doc without the excluded sections, nor the ones that are empty once the TODO comments are removed. */
export function faqMarkdown(doc: Doc): string {
  const parts = stripHtmlComments(doc.body).split(/^(?=## )/m);
  const empty = (p: string) => p.split('\n').slice(1).join('\n').trim() === '';
  return parts.filter((p) => !(p.startsWith('## ') && (EXCLUDED_FAQ.test(p.split('\n')[0]!) || empty(p)))).join('');
}

// ---------------------------------------------------------------------------------------------------------
// Page content

const T = {
  en: {
    path: '/about/',
    other: '/pt/sobre/',
    home: '/',
    htmlLang: 'en',
    ogLocale: 'en_US',
    title: 'About Dakson Chaves Cruz | Backend Engineer: experience, projects and FAQ',
    h1: 'Dakson Chaves Cruz: Backend Engineer, LLM-powered systems',
    description:
      'Dakson Chaves Cruz, backend engineer in Brazil: experience with results at Saipos, Delivery Much and Dataside, projects (J.A.R.V.I.S., AI Agent Skills, quicknode-cli), skills and answers to common recruiter questions.',
    lead: 'Everything J.A.R.V.I.S., the assistant on this site, knows about Dakson, on one page you can read without JavaScript. Generated from the same reviewed knowledge base.',
    updated: 'Last updated',
    skip: 'Skip to content',
    nav: 'Site',
    navHome: '[home]',
    navAbout: '[about]',
    langName: 'Language',
    toc: 'On this page',
    sections: { summary: 'Summary', experience: 'Experience', projects: 'Projects', skills: 'Skills', education: 'Education and languages', teamwork: 'Teamwork', faq: 'Recruiter FAQ', contact: 'Contact' },
    contact: 'Email',
    resume: 'Résumé (PDF)',
    resumeEn: 'English',
    resumePt: 'Portuguese',
    footer: 'Plain HTML, CSS and JavaScript, no frameworks. No cookies or trackers: only anonymous visit counts (country, state and city).',
    source: 'Source code on GitHub',
    testing: 'How the assistant is tested',
    jobTitle: 'Backend Engineer',
  },
  pt: {
    path: '/pt/sobre/',
    other: '/about/',
    home: '/pt/',
    htmlLang: 'pt-BR',
    ogLocale: 'pt_BR',
    title: 'Sobre Dakson Chaves Cruz | Engenheiro Backend: experiência, projetos e FAQ',
    h1: 'Dakson Chaves Cruz: engenheiro backend, sistemas com LLM',
    description:
      'Dakson Chaves Cruz, engenheiro backend no Brasil: experiência com resultados na Saipos, Delivery Much e Dataside, projetos (J.A.R.V.I.S., AI Agent Skills, quicknode-cli), competências e respostas às perguntas comuns de recrutadores.',
    lead: 'Tudo o que o J.A.R.V.I.S., o assistente deste site, sabe sobre o Dakson, numa página que dá para ler sem JavaScript. Gerada da mesma base de conhecimento revisada.',
    updated: 'Atualizado em',
    skip: 'Pular para o conteúdo',
    nav: 'Site',
    navHome: '[início]',
    navAbout: '[sobre]',
    langName: 'Idioma',
    toc: 'Nesta página',
    sections: { summary: 'Resumo', experience: 'Experiência', projects: 'Projetos', skills: 'Competências', education: 'Formação e idiomas', teamwork: 'Trabalho em equipe', faq: 'Perguntas frequentes de recrutadores', contact: 'Contato' },
    contact: 'E-mail',
    resume: 'Currículo (PDF)',
    resumeEn: 'inglês',
    resumePt: 'português',
    footer: 'HTML, CSS e JavaScript puros, sem frameworks. Sem cookies nem rastreadores: só contagens anônimas de visitas (país, estado e cidade).',
    source: 'Código-fonte no GitHub',
    testing: 'Como o assistente é testado',
    jobTitle: 'Engenheiro Backend',
  },
} as const;

/** Section id -> doc ids, in page order. */
const LAYOUT: Array<[keyof (typeof T)['en']['sections'], string[]]> = [
  ['summary', ['perfil']],
  ['experience', ['experiencia-saipos', 'experiencia-delivery-much', 'experiencia-dataside']],
  ['projects', ['projeto-jarvis', 'projeto-ai-agent-skills', 'projeto-quicknode-cli']],
  ['skills', ['skills']],
  ['education', ['formacao']],
  ['teamwork', ['trabalho-em-equipe']],
  ['faq', ['faq-recrutador']],
];

function byId(docs: Doc[], lang: Lang, id: string): Doc {
  const d = docs.find((x) => x.meta.lang === lang && x.meta.id === id);
  if (!d) throw new Error(`knowledge/${lang}: missing ${id}.md`);
  return d;
}

/** Sections that stand alone on the page (one doc) drop the doc title and use the section heading. */
const SINGLE = new Set(['summary', 'skills', 'education', 'teamwork', 'faq']);

function sectionMarkdown(doc: Doc): string {
  return doc.meta.id === 'faq-recrutador' ? faqMarkdown(doc) : doc.body;
}

const json = (v: unknown) => JSON.stringify(v, null, 2).replace(/</g, '\\u003c');

function personRef() {
  return { '@id': `${SITE}/#person` };
}

/** schema.org Person + ProfilePage + SoftwareSourceCode for the home pages (index.html, pt/index.html). */
export function homeJsonLd(docs: Doc[], lang: Lang): object {
  const t = T[lang];
  const perfil = byId(docs, lang, 'perfil');
  const jarvis = byId(docs, lang, 'projeto-jarvis');
  const quicknode = byId(docs, lang, 'projeto-quicknode-cli');
  const pageUrl = `${SITE}${t.home}`;
  const knowsAbout =
    lang === 'en'
      ? ['Go', 'Python', 'Node.js', 'Large language models (LLM)', 'Retrieval-augmented generation (RAG)', 'AI agents', 'Distributed systems', 'AWS']
      : ['Go', 'Python', 'Node.js', 'Modelos de linguagem (LLM)', 'RAG (geração aumentada por recuperação)', 'Agentes de IA', 'Sistemas distribuídos', 'AWS'];
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ProfilePage',
        '@id': `${pageUrl}#profilepage`,
        url: pageUrl,
        name: lang === 'en' ? 'Dakson Chaves Cruz | Backend Engineer' : 'Dakson Chaves Cruz | Engenheiro Backend',
        inLanguage: t.htmlLang,
        mainEntity: personRef(),
      },
      {
        '@type': 'Person',
        '@id': `${SITE}/#person`,
        name: 'Dakson Chaves Cruz',
        alternateName: ['Dakson Cruz', 'Dakson Chaves', 'DaksonC'],
        jobTitle: t.jobTitle,
        description: firstParagraph(perfil),
        url: `${SITE}/`,
        image: `${SITE}/assets/img/og.png`,
        email: `mailto:${EMAIL}`,
        address: { '@type': 'PostalAddress', addressLocality: 'Florianópolis', addressRegion: 'SC', addressCountry: 'BR' },
        knowsAbout,
        knowsLanguage: [
          { '@type': 'Language', name: lang === 'en' ? 'Portuguese' : 'Português', alternateName: 'pt' },
          { '@type': 'Language', name: lang === 'en' ? 'English' : 'Inglês', alternateName: 'en' },
        ],
        alumniOf: [
          { '@type': 'CollegeOrUniversity', name: 'USP/ESALQ' },
          { '@type': 'CollegeOrUniversity', name: 'Univesp' },
        ],
        worksFor: { '@type': 'Organization', name: 'Saipos' },
        sameAs: [LINKEDIN, GITHUB, 'https://www.npmjs.com/~10565', 'https://cursos.alura.com.br/user/daksonc'],
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${SITE}/#quicknode-cli`,
        name: 'quicknode-cli',
        description: firstParagraph(quicknode),
        url: `${SITE}/QuickNode/`,
        codeRepository: 'https://github.com/DaksonC/QuickNode',
        license: 'https://opensource.org/licenses/MIT',
        runtimePlatform: 'Node.js',
        sameAs: ['https://www.npmjs.com/package/@10565/quicknode-cli'],
        author: personRef(),
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${SITE}/#jarvis`,
        name: 'J.A.R.V.I.S.',
        description: firstParagraph(jarvis),
        url: `${SITE}${t.path}#projects`,
        codeRepository: 'https://github.com/DaksonC/DaksonC.github.io/tree/main/jarvis',
        programmingLanguage: 'TypeScript',
        runtimePlatform: 'Cloudflare Workers',
        subjectOf: { '@type': 'WebPage', '@id': `${SITE}${lang === 'en' ? '/testing/' : '/pt/testes/'}#webpage`, url: `${SITE}${lang === 'en' ? '/testing/' : '/pt/testes/'}` },
        author: personRef(),
      },
    ],
  };
}

export function faqJsonLd(docs: Doc[], lang: Lang): object {
  const t = T[lang];
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${SITE}${t.path}#faq`,
    url: `${SITE}${t.path}`,
    inLanguage: t.htmlLang,
    about: personRef(),
    mainEntity: faqEntries(byId(docs, lang, 'faq-recrutador')).map((e) => ({
      '@type': 'Question',
      name: e.q,
      acceptedAnswer: { '@type': 'Answer', text: e.a },
    })),
  };
}

export const JSONLD_START = '<!-- build:jsonld (generated by jarvis/scripts/build-pages.ts from jarvis/knowledge: do not edit by hand) -->';
export const JSONLD_END = '<!-- /build:jsonld -->';

/** Replaces (or inserts before </head>) the generated JSON-LD block of a home page. */
export function injectJsonLd(html: string, data: object): string {
  const block = `${JSONLD_START}\n  <script type="application/ld+json">\n${json(data)}\n  </script>\n  ${JSONLD_END}`;
  const start = html.indexOf(JSONLD_START);
  if (start >= 0) {
    const end = html.indexOf(JSONLD_END, start);
    if (end < 0) throw new Error('JSON-LD start marker without end marker');
    return html.slice(0, start) + block + html.slice(end + JSONLD_END.length);
  }
  return html.replace('</head>', `  ${block}\n</head>`);
}

export const DATE_TOKEN = '%%LASTMOD%%';

/** about/ or pt/sobre/. The date stays as DATE_TOKEN; build-pages.ts fills it in from pages.lock.json. */
export function aboutPage(docs: Doc[], lang: Lang): string {
  const t = T[lang];
  const other = lang === 'en' ? T.pt : T.en;
  const prefix = '../'.repeat(t.path.split('/').filter(Boolean).length);
  const url = `${SITE}${t.path}`;

  const sections = LAYOUT.map(([id, ids]) => {
    const title = t.sections[id];
    const body = ids
      .map((docId) => {
        const doc = byId(docs, lang, docId);
        if (SINGLE.has(id)) return renderMarkdown(sectionMarkdown(doc), 2, true);
        return `<article class="job" id="${docId}">\n${renderMarkdown(sectionMarkdown(doc), 3)}\n</article>`;
      })
      .join('\n');
    return `<section id="${id}" aria-labelledby="${id}-title">\n<h2 id="${id}-title"><span class="prompt" aria-hidden="true">C:\\&gt; </span>${escapeHtml(title)}</h2>\n${body}\n</section>`;
  });

  const contact = `<section id="contact" aria-labelledby="contact-title">
<h2 id="contact-title"><span class="prompt" aria-hidden="true">C:\\&gt; </span>${t.sections.contact}</h2>
<ul class="list" role="list">
  <li><span class="key">${t.contact}:</span> <a href="mailto:${EMAIL}">${EMAIL}</a></li>
  <li><span class="key">LinkedIn:</span> <a href="${LINKEDIN}" rel="me noopener noreferrer">${LINKEDIN.replace('https://www.', '')}</a></li>
  <li><span class="key">GitHub:</span> <a href="${GITHUB}" rel="me noopener noreferrer">github.com/DaksonC</a></li>
  <li><span class="key">${t.resume}:</span> <a href="${prefix}assets/resume/resume-en.pdf" type="application/pdf" hreflang="en">${t.resumeEn}</a> · <a href="${prefix}assets/resume/curriculo-pt.pdf" type="application/pdf" hreflang="pt">${t.resumePt}</a></li>
</ul>
</section>`;

  const toc = `<nav class="menu" aria-label="${t.toc}">\n<ul>\n${[...LAYOUT.map(([id]) => id), 'contact' as const]
    .map((id) => `  <li><a href="#${id}">[${escapeHtml(t.sections[id].toLowerCase())}]</a></li>`)
    .join('\n')}\n</ul>\n</nav>`;

  return `<!doctype html>
<html lang="${t.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' ${WORKER}; object-src 'none'; base-uri 'self'; form-action 'none'">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <!-- Generated by jarvis/scripts/build-pages.ts from jarvis/knowledge (npm run build:pages). Do not edit by hand. -->

  <title>${escapeHtml(t.title)}</title>
  <meta name="description" content="${escapeHtml(t.description)}">
  <link rel="canonical" href="${url}">
  <link rel="alternate" hreflang="en" href="${SITE}${T.en.path}">
  <link rel="alternate" hreflang="pt" href="${SITE}${T.pt.path}">
  <link rel="alternate" hreflang="x-default" href="${SITE}${T.en.path}">
  <link rel="me" href="${LINKEDIN}">
  <link rel="me" href="${GITHUB}">

  <meta property="og:type" content="profile">
  <meta property="og:title" content="${escapeHtml(t.title)}">
  <meta property="og:description" content="${escapeHtml(t.description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${SITE}/assets/img/og.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:locale" content="${t.ogLocale}">
  <meta property="og:locale:alternate" content="${other.ogLocale}">
  <meta name="twitter:card" content="summary_large_image">

  <meta name="theme-color" content="#000000">
  <link rel="icon" href="${prefix}assets/img/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="${prefix}assets/fonts/VT323-Regular.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${prefix}assets/css/site.css">
  <script src="${prefix}assets/js/theme.js"></script>
  <script src="${prefix}assets/js/stats.js" defer></script>
  <script type="application/ld+json">
${json(faqJsonLd(docs, lang))}
  </script>
</head>
<body id="top">
  <a class="skip" href="#main">${t.skip}</a>

  <header class="wrap site-header">
    <p class="title"><a href="${prefix}${t.home.slice(1)}" rel="home"><span aria-hidden="true">C:\\DAKSON&gt;</span><span class="sr-only">Dakson Chaves Cruz</span></a></p>
    <ul class="lang" role="list" aria-label="${t.langName}">
      <li><a href="${prefix}about/" hreflang="en" lang="en"${lang === 'en' ? ' aria-current="page"' : ''}>[EN]<span class="sr-only"> English</span></a></li>
      <li><a href="${prefix}pt/sobre/" hreflang="pt" lang="pt"${lang === 'pt' ? ' aria-current="page"' : ''}>[PT]<span class="sr-only"> Português</span></a></li>
    </ul>
  </header>

  <main id="main" class="wrap about-page" tabindex="-1">
    <h1>${escapeHtml(t.h1)}</h1>
    <p>${escapeHtml(t.lead)} <a href="${prefix}${t.home.slice(1)}">${lang === 'en' ? 'Back to the main page' : 'Voltar à página principal'}</a>.</p>
    <p class="dim">${t.updated}: <time datetime="${DATE_TOKEN}">${DATE_TOKEN}</time></p>
${toc}

${sections.join('\n\n')}

${contact}
  </main>

  <footer class="wrap">
    <p>© 2026 Dakson Chaves Cruz. ${t.footer} <a href="${prefix}${lang === 'en' ? 'testing/' : 'pt/testes/'}">${t.testing}</a> · <a href="https://github.com/DaksonC/DaksonC.github.io" rel="noopener noreferrer">${t.source}</a>.</p>
  </footer>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------------------
// llms.txt (https://llmstxt.org) and llms-full.txt

export function llmsTxt(docs: Doc[], testingLines = ''): string {
  const perfil = byId(docs, 'en', 'perfil');
  return `# Dakson Chaves Cruz

> ${firstParagraph(perfil)}

Backend engineer (Go, Python, Node.js) open to remote and international roles in backend and LLM-powered systems: distributed systems, RAG, agents, evaluation, observability and cost. Based in Florianópolis, SC, Brazil (UTC−3). Contact: ${EMAIL}.

Everything below comes from the same reviewed knowledge base that J.A.R.V.I.S., the assistant on the site, answers from. Facts not listed here are not documented.

## Profile

- [About (English)](${SITE}/about/): summary, experience with results, projects, skills, education, teamwork and recruiter FAQ
- [Sobre (Português)](${SITE}/pt/sobre/): the same content in Portuguese
- [Home page (English)](${SITE}/): the main page
- [Página principal (Português)](${SITE}/pt/): the main page in Portuguese
- [Résumé PDF (English)](${SITE}/assets/resume/resume-en.pdf)
- [Currículo PDF (Português)](${SITE}/assets/resume/curriculo-pt.pdf)

## Elsewhere

- [LinkedIn](${LINKEDIN})
- [GitHub](${GITHUB})

## Projects

- [J.A.R.V.I.S. architecture decision record](https://github.com/DaksonC/DaksonC.github.io/blob/main/docs/adr/0001-jarvis.md): the site's assistant (hybrid RAG, guardrails, evals, zero cost), in Portuguese
- [J.A.R.V.I.S. source code](https://github.com/DaksonC/DaksonC.github.io/tree/main/jarvis)
${testingLines ? `${testingLines}\n` : ''}- [AI Agent Skills Claude Code plugin](https://github.com/DaksonC/claude-skills): open-source skills for AI coding agents; the security scanner and domain skills are sold on Agensi
- [quicknode-cli documentation](${SITE}/QuickNode/): open-source CLI that scaffolds Node.js APIs with Clean Architecture

## Optional

- [Full text for LLMs](${SITE}/llms-full.txt): the about pages in English and Portuguese as Markdown
`;
}

export function llmsFullTxt(docs: Doc[], testingText = ''): string {
  const part = (lang: Lang) => {
    const t = T[lang];
    const body = LAYOUT.map(([id, ids]) => {
      const content = ids
        .map((docId) => {
          const doc = byId(docs, lang, docId);
          return SINGLE.has(id) ? shiftMarkdown(sectionMarkdown(doc), 1, true) : shiftMarkdown(sectionMarkdown(doc), 2);
        })
        .join('\n\n');
      return `## ${t.sections[id]}\n\n${content}`;
    }).join('\n\n');
    return `# ${t.h1}\n\nSource: ${SITE}${t.path}\n\n${body}\n\n## ${t.sections.contact}\n\n- ${t.contact}: ${EMAIL}\n- LinkedIn: ${LINKEDIN}\n- GitHub: ${GITHUB}`;
  };
  return `${part('en')}\n\n---\n\n${part('pt')}\n${testingText ? `\n---\n\n${testingText}\n` : ''}`;
}

// ---------------------------------------------------------------------------------------------------------
// sitemap.xml

export const SITEMAP_PAGES = [
  { file: 'index.html', url: `${SITE}/`, alt: { en: `${SITE}/`, pt: `${SITE}/pt/` } },
  { file: 'pt/index.html', url: `${SITE}/pt/`, alt: { en: `${SITE}/`, pt: `${SITE}/pt/` } },
  { file: 'about/index.html', url: `${SITE}/about/`, alt: { en: `${SITE}/about/`, pt: `${SITE}/pt/sobre/` } },
  { file: 'pt/sobre/index.html', url: `${SITE}/pt/sobre/`, alt: { en: `${SITE}/about/`, pt: `${SITE}/pt/sobre/` } },
  { file: 'testing/index.html', url: `${SITE}/testing/`, alt: { en: `${SITE}/testing/`, pt: `${SITE}/pt/testes/` } },
  { file: 'pt/testes/index.html', url: `${SITE}/pt/testes/`, alt: { en: `${SITE}/testing/`, pt: `${SITE}/pt/testes/` } },
] as const;

export function sitemapXml(lastmod: Record<string, string>): string {
  const urls = SITEMAP_PAGES.map(
    (p) => `  <url>
    <loc>${p.url}</loc>
    <lastmod>${lastmod[p.file]}</lastmod>
    <xhtml:link rel="alternate" hreflang="en" href="${p.alt.en}"/>
    <xhtml:link rel="alternate" hreflang="pt" href="${p.alt.pt}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${p.alt.en}"/>
  </url>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generated by jarvis/scripts/build-pages.ts (npm run build:pages): lastmod changes only when a page changes. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`;
}
