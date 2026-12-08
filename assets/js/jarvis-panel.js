/*
 * J.A.R.V.I.S. "behind this answer" panel (ADR-001 §3.8, phase 4). Loaded by jarvis.js on the first answer, never
 * on page load. Built only from the `meta` event the Worker already sends (a public contract: see
 * jarvis/worker/src/public-meta.ts), with DOM nodes: no innerHTML, no eval. Every string from the Worker becomes
 * a text node; links are only to this site. Bar widths are set through the CSSOM (style.setProperty), never
 * through a style attribute, so the CSP stays without 'unsafe-inline'.
 */
(() => {
  'use strict';

  const SITE_ORIGIN = 'https://daksonc.github.io';
  const COST_DOC = 'https://github.com/DaksonC/DaksonC.github.io/blob/main/jarvis/README.md#custo-sombra';

  const T = {
    en: {
      summary: 'behind this answer',
      intent: 'Intent', label: 'Label', source: 'Decided by', rewritten: 'Rewritten question',
      sources: { heuristic: 'heuristic rule', llm: 'small model', default: 'default (no rule matched, no model available)' },
      intents: { career: 'career', personal: 'personal (allowed topics)', private: 'private life', out_of_scope: 'out of scope', injection: 'prompt injection', view: 'page change' },
      guard: 'Guardrails', layer: 'Layer that decided', rule: 'Rule', noRefusal: 'No refusal: the question passed the classifiers.',
      layers: {
        injection_rule: 'heuristic injection rule', privacy_rule: 'privacy rule', scope_rule: 'out-of-scope rule', classifier: 'classifier (small model)',
        evidence_gate: 'evidence gate: no excerpt answers it', credential_gate: 'credentials gate: no excerpt names that credential', model: 'the model found no answer in the excerpts',
      },
      invalidCites: 'Invalid citations', uncited: 'Answer without citations', none: 'none', yes: 'yes', no: 'no',
      credential: 'Credential asked about', unsupported: 'Credential claims without a source',
      search: 'Search', notRun: 'Search not run (decided before retrieval).', mode: 'Mode', hybrid: 'hybrid (vectors + keywords, Reciprocal Rank Fusion)',
      degraded: (r) => `degraded, keywords only (${r})`, terms: 'Query terms',
      chunksCaption: 'Excerpts used', colN: 'RRF', colDoc: 'Document and section', colVec: 'Vector score', colFts: 'FTS rank', colText: 'Start of the excerpt',
      gen: 'Generation', fixed: 'No model wrote this answer: it is a fixed reply.', provider: 'Provider', model: 'Model', fallback: 'Fallback used',
      attempts: 'Attempts', ok: 'ok', interrupted: 'Interrupted',
      page: 'Page', status: 'Status', viewMode: 'Mode', config: 'Configuration applied',
      viewStatus: { applied: 'applied', unsupported: 'not supported by the page', invalid: 'invalid twice', error: 'error', limited: 'session limit reached' },
      tokens: 'Tokens', total: 'Total', estimated: ' (estimated)',
      stagesT: { classifier: 'classifier', rewrite: 'rewrite', generation: 'generation', view: 'page change', extract: 'requirements', classify: 'verdicts' },
      time: 'Time per stage', firstToken: 'First token', timeTotal: 'Total',
      stages: { classify: 'classifier', rewrite: 'rewrite', classify_rewrite: 'classifier (rewrite)', view: 'page change', embed: 'embedding', vector: 'vector search', fts: 'keyword search', fuse: 'fusion (RRF)', fetch: 'excerpts', generate: 'generation', sanitize: 'cleanup', extract: 'requirements', retrieve: 'search', classify_reqs: 'verdicts' },
      cost: 'Cost', real: 'real cost: US$ 0', shadow: (usd) => `at paid API prices: US$ ${usd}`, how: 'how it is calculated',
      request: 'Request', copy: 'Copy JSON', copied: 'Meta copied as JSON.',
      sanitizer: 'Job description cleanup', removed: { invisible_chars: 'invisible characters', hidden_markup: 'hidden markup', fake_delimiters: 'fake delimiters', injection_segments: 'injection passages', private_segments: 'private-data requests', ungrounded_requirements: 'requirements not in the text' },
      removedNote: 'Only counts: the removed text is never shown or stored.',
      models: 'Models', extraction: 'Requirement extraction', classification: 'Classification', lexical: 'lexical fallback (no model)', downgraded: 'Verdicts lowered by code',
    },
    pt: {
      summary: 'por trás da resposta',
      intent: 'Intenção', label: 'Rótulo', source: 'Decidido por', rewritten: 'Pergunta reescrita',
      sources: { heuristic: 'regra heurística', llm: 'modelo pequeno', default: 'padrão (nenhuma regra, nenhum modelo disponível)' },
      intents: { career: 'carreira', personal: 'pessoal (temas permitidos)', private: 'vida privada', out_of_scope: 'fora de escopo', injection: 'prompt injection', view: 'mudança de página' },
      guard: 'Guardrails', layer: 'Camada que decidiu', rule: 'Regra', noRefusal: 'Nenhuma recusa: a pergunta passou pelos classificadores.',
      layers: {
        injection_rule: 'regra heurística de injection', privacy_rule: 'regra de privacidade', scope_rule: 'regra de fora de escopo', classifier: 'classificador (modelo pequeno)',
        evidence_gate: 'portão de evidência: nenhum trecho responde', credential_gate: 'portão de credenciais: nenhum trecho cita essa credencial', model: 'o modelo não achou a resposta nos trechos',
      },
      invalidCites: 'Citações inválidas', uncited: 'Resposta sem citação', none: 'nenhuma', yes: 'sim', no: 'não',
      credential: 'Credencial perguntada', unsupported: 'Afirmações de credencial sem fonte',
      search: 'Busca', notRun: 'Busca não executada (decidido antes da busca).', mode: 'Modo', hybrid: 'híbrida (vetores + palavras-chave, Reciprocal Rank Fusion)',
      degraded: (r) => `degradada, só palavras-chave (${r})`, terms: 'Termos da consulta',
      chunksCaption: 'Trechos usados', colN: 'RRF', colDoc: 'Documento e seção', colVec: 'Score vetorial', colFts: 'Posição FTS', colText: 'Início do trecho',
      gen: 'Geração', fixed: 'Nenhum modelo escreveu esta resposta: é um texto fixo.', provider: 'Provedor', model: 'Modelo', fallback: 'Fallback acionado',
      attempts: 'Tentativas', ok: 'ok', interrupted: 'Interrompida',
      page: 'Página', status: 'Situação', viewMode: 'Modo', config: 'Configuração aplicada',
      viewStatus: { applied: 'aplicada', unsupported: 'a página não faz isso', invalid: 'inválida duas vezes', error: 'erro', limited: 'limite da sessão' },
      tokens: 'Tokens', total: 'Total', estimated: ' (estimado)',
      stagesT: { classifier: 'classificador', rewrite: 'reescrita', generation: 'geração', view: 'mudança de página', extract: 'requisitos', classify: 'vereditos' },
      time: 'Tempo por etapa', firstToken: 'Primeiro token', timeTotal: 'Total',
      stages: { classify: 'classificador', rewrite: 'reescrita', classify_rewrite: 'classificador (reescrita)', view: 'mudança de página', embed: 'embedding', vector: 'busca vetorial', fts: 'busca por palavra-chave', fuse: 'fusão (RRF)', fetch: 'trechos', generate: 'geração', sanitize: 'limpeza', extract: 'requisitos', retrieve: 'busca', classify_reqs: 'vereditos' },
      cost: 'Custo', real: 'custo real: US$ 0', shadow: (usd) => `a preço de API paga: US$ ${usd}`, how: 'como é calculado',
      request: 'Requisição', copy: 'Copiar JSON', copied: 'Meta copiado como JSON.',
      sanitizer: 'Limpeza da vaga', removed: { invisible_chars: 'caracteres invisíveis', hidden_markup: 'marcação escondida', fake_delimiters: 'delimitadores falsos', injection_segments: 'trechos de injection', private_segments: 'pedidos de dado privado', ungrounded_requirements: 'requisitos fora do texto' },
      removedNote: 'Só contagens: o texto removido nunca é mostrado nem guardado.',
      models: 'Modelos', extraction: 'Extração dos requisitos', classification: 'Classificação', lexical: 'fallback léxico (sem modelo)', downgraded: 'Vereditos rebaixados pelo código',
    },
  };

  /* ---------- DOM helper: elements and text nodes only ---------- */

  function el(tag, props, children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = String(v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of [].concat(children === undefined ? [] : children)) if (c !== null && c !== undefined && c !== false) node.append(c);
    return node;
  }

  const str = (v) => (v === null || v === undefined ? '' : String(v));
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const pick = (map, key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : str(key));

  function safeUrl(raw) {
    try {
      const url = new URL(str(raw));
      if (url.origin === SITE_ORIGIN) return url;
    } catch { /* not a link */ }
    return null;
  }

  /** Definition list from [label, value] pairs; empty values are skipped. */
  function dl(pairs) {
    const list = el('dl', { class: 'jp-dl' });
    for (const [k, v] of pairs) {
      if (v === null || v === undefined || v === '') continue;
      list.append(el('dt', { text: k }), el('dd', {}, v));
    }
    return list;
  }

  function section(title, children) {
    return el('section', { class: 'jp-sec' }, [el('h4', { class: 'jp-h', text: title })].concat(children));
  }

  /** Tables scroll sideways inside their own box on small screens; the box is focusable for keyboard users. */
  function table(caption, head, rows) {
    return el('div', { class: 'jp-scroll', role: 'region', tabindex: '0', 'aria-label': caption }, el('table', { class: 'jp-table' }, [
      el('caption', { text: caption }),
      el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col', text: h })))),
      el('tbody', {}, rows.map((cells) => el('tr', {}, cells.map((c, i) => (i === 0 ? el('th', { scope: 'row' }, c) : el('td', {}, c)))))),
    ]));
  }

  const fmtUsd = (x) => {
    const v = num(x) || 0;
    return v === 0 ? '0' : v < 0.0001 ? v.toExponential(2) : v.toFixed(6).replace(/0+$/, '');
  };
  const fmtMs = (x) => `${Math.round(num(x) || 0)} ms`;

  function attemptsList(t, attempts) {
    if (!Array.isArray(attempts) || attempts.length === 0) return null;
    return el('ol', { class: 'jp-attempts' }, attempts.map((a) => el('li', {
      text: `${str(a.provider)} · ${str(a.model)} · ${a.ok ? t.ok : str(a.error) || 'error'} · ${fmtMs(a.ms)}`,
    })));
  }

  /* ---------- Sections ---------- */

  function intentSection(t, meta) {
    const i = meta.intent || {};
    const rewrite = meta.rewrite && meta.rewrite.source === 'llm' ? str(meta.rewrite.question) : '';
    return section(t.intent, dl([
      [t.label, pick(t.intents, i.label)],
      [t.source, `${pick(t.sources, i.source)}${i.model ? ` (${str(i.model)})` : ''}`],
      [t.rewritten, rewrite],
    ]));
  }

  function guardSection(t, meta) {
    const g = meta.guardrails || {};
    const invalid = Array.isArray(g.invalid_citations) ? g.invalid_citations.map(str).join(', ') : '';
    const pairs = g.layer
      ? [[t.layer, pick(t.layers, g.layer)], [t.rule, str(g.rule)]]
      : [[t.layer, t.noRefusal]];
    pairs.push([t.invalidCites, invalid || t.none]);
    if (meta.outcome === 'answered') pairs.push([t.uncited, g.uncited ? t.yes : t.no]);
    if (g.credential && Array.isArray(g.credential.kinds) && g.credential.kinds.length) pairs.push([t.credential, g.credential.kinds.map(str).join(', ')]);
    if (num(g.unsupported_credentials)) pairs.push([t.unsupported, str(g.unsupported_credentials)]);
    return section(t.guard, dl(pairs));
  }

  function searchSection(t, meta) {
    const r = meta.retrieval;
    if (!r) return section(t.search, el('p', { text: t.notRun }));
    const chunks = Array.isArray(r.chunks) ? r.chunks : [];
    const rows = chunks.map((c) => {
      const url = safeUrl(c.source_url);
      // The heading is the full path ("Title > Section > Sub") and the chunk text starts with it: show it once.
      const title = str(c.title);
      const heading = str(c.heading);
      const path = heading.startsWith(title) ? heading : [title, heading].filter(Boolean).join(' > ');
      const doc = path.split(' > ').filter((p, i, a) => p && p !== a[i - 1]).join(' › ');
      let text = str(c.text).replace(/\s+/g, ' ').trim();
      if (heading && text.startsWith(heading)) text = text.slice(heading.length).trim();
      const s = c.scores || {};
      return [
        `#${str(c.n)}`,
        url ? el('a', { href: url.href, text: doc }) : doc,
        s.vector === null || s.vector === undefined ? '—' : `${Number(s.vector).toFixed(3)}${s.vector_rank ? ` (#${s.vector_rank})` : ''}`,
        s.fts_rank ? `#${str(s.fts_rank)}` : '—',
        text.length > 200 ? `${text.slice(0, 200)}…` : text,
      ];
    });
    return section(t.search, [
      dl([
        [t.mode, r.degraded ? t.degraded(str(r.degraded)) : t.hybrid],
        [t.terms, Array.isArray(r.query_terms) && r.query_terms.length ? r.query_terms.map(str).join(', ') : t.none],
      ]),
      rows.length ? table(t.chunksCaption, [t.colN, t.colDoc, t.colVec, t.colFts, t.colText], rows) : null,
    ]);
  }

  function generationSection(t, meta) {
    const g = meta.generation;
    if (!g) return section(t.gen, el('p', { text: t.fixed }));
    return section(t.gen, [
      dl([
        [t.provider, str(g.provider)],
        [t.model, str(g.model)],
        [t.fallback, g.fallback_used ? t.yes : t.no],
        [t.interrupted, g.interrupted ? t.yes : null],
      ]),
      attemptsList(t, g.attempts) ? el('p', { class: 'jp-sub', text: t.attempts }) : null,
      attemptsList(t, g.attempts),
    ]);
  }

  function viewSection(t, meta) {
    const v = meta.view;
    if (!v) return null;
    const c = v.config || {};
    const config = [
      c.theme && `theme: ${str(c.theme)}`,
      c.layout && `layout: ${str(c.layout)}`,
      Array.isArray(c.sections) && `sections: ${c.sections.map(str).join(', ')}`,
      Array.isArray(c.highlight) && c.highlight.length && `highlight: ${c.highlight.map(str).join(', ')}`,
      c.lang && `lang: ${str(c.lang)}`,
    ].filter(Boolean).join(' · ');
    return section(t.page, dl([
      [t.status, pick(t.viewStatus, v.status)],
      [t.viewMode, str(v.mode)],
      [t.model, v.model ? `${str(v.provider)} · ${str(v.model)}` : ''],
      [t.config, config],
    ]));
  }

  function tokensSection(t, tokens, stages) {
    const rows = [];
    for (const key of stages) {
      const x = tokens && tokens[key];
      if (!x) continue;
      rows.push([pick(t.stagesT, key), `${num(x.input) || 0} + ${num(x.output) || 0}${x.estimated ? t.estimated : ''}`]);
    }
    rows.push([t.total, str(num(tokens && tokens.total) || 0)]);
    return section(t.tokens, dl(rows));
  }

  /** Horizontal bars: width proportional to the total, set with the CSSOM. The number is always in the text. */
  function timeSection(t, timings, labels) {
    const names = Object.assign({}, t.stages, labels || {});
    const total = num(timings && timings.total) || 0;
    const entries = Object.entries(timings || {}).filter(([k, v]) => k !== 'total' && k !== 'first_token' && num(v) !== null && v >= 0);
    const list = el('ul', { class: 'jp-bars', role: 'list' }, entries.map(([k, v]) => {
      const bar = el('span', { class: 'jp-bar', 'aria-hidden': 'true' });
      const pct = total > 0 ? Math.max(0.5, Math.min(100, (v / total) * 100)) : 0;
      bar.style.setProperty('--jp-w', `${pct.toFixed(1)}%`);
      return el('li', { class: 'jp-bar-row' }, [el('span', { class: 'jp-bar-label', text: `${pick(names, k)}: ${fmtMs(v)}` }), bar]);
    }));
    const first = num(timings && timings.first_token);
    return section(t.time, [
      list,
      dl([
        [t.firstToken, first !== null && first >= 0 ? fmtMs(first) : ''],
        [t.timeTotal, fmtMs(total)],
      ]),
    ]);
  }

  function costSection(t, meta) {
    const usd = meta.shadow_cost && meta.shadow_cost.usd;
    return section(t.cost, el('p', {}, [
      `${t.real}; ${t.shadow(fmtUsd(usd))} (`,
      el('a', { href: COST_DOC, rel: 'noopener noreferrer', text: t.how }),
      ').',
    ]));
  }

  function requestSection(t, meta) {
    const note = el('span', { class: 'jp-note', role: 'status' });
    const copy = el('button', {
      type: 'button',
      class: 'jarvis-retry jp-copy',
      onclick: async () => {
        const json = JSON.stringify(meta, null, 2);
        try {
          await navigator.clipboard.writeText(json);
          note.textContent = t.copied;
        } catch {
          const box = el('textarea', { class: 'jarvis-copy-box', readonly: true, rows: 6, 'aria-label': t.copy });
          box.value = json;
          copy.after(box);
          box.select();
        }
      },
    }, `[${t.copy}]`);
    return section(t.request, [dl([['request_id', el('code', { text: str(meta.request_id) })]]), el('p', {}, [copy, ' ', note])]);
  }

  function sanitizerSection(t, meta) {
    const r = meta.removed || {};
    return section(t.sanitizer, [
      dl(Object.keys(t.removed).map((k) => [t.removed[k], str(num(r[k]) || 0)])),
      el('p', { class: 'jp-sub', text: t.removedNote }),
    ]);
  }

  function matchModelsSection(t, meta) {
    const x = meta.extraction || {};
    const c = meta.classification;
    return section(t.models, [
      dl([
        [t.extraction, x.source === 'lexical' ? t.lexical : `${str(x.provider)} · ${str(x.model)}${x.mode ? ` (${str(x.mode)})` : ''}`],
        [t.classification, c ? `${str(c.provider)} · ${str(c.model)}${c.mode ? ` (${str(c.mode)})` : ''}` : ''],
        [t.downgraded, c && num(c.downgraded) ? str(c.downgraded) : ''],
      ]),
      attemptsList(t, [].concat(x.attempts || [], (c && c.attempts) || [])),
    ]);
  }

  /**
   * The panel for one answer: a closed <details>. `kind` is 'chat' (POST /chat) or 'match' (POST /match).
   * Returns null when `meta` is not an object.
   */
  function render(meta, opts) {
    if (!meta || typeof meta !== 'object') return null;
    const lang = opts && opts.lang === 'pt' ? 'pt' : 'en';
    const kind = opts && opts.kind === 'match' ? 'match' : 'chat';
    const t = T[lang];
    const parts = kind === 'match'
      ? [
          sanitizerSection(t, meta),
          matchModelsSection(t, meta),
          tokensSection(t, meta.tokens, ['extract', 'classify']),
          timeSection(t, meta.timings_ms, { classify: t.stages.classify_reqs }),
          costSection(t, meta),
          requestSection(t, meta),
        ]
      : [
          intentSection(t, meta),
          guardSection(t, meta),
          searchSection(t, meta),
          generationSection(t, meta),
          viewSection(t, meta),
          tokensSection(t, meta.tokens, ['classifier', 'rewrite', 'generation', 'view']),
          timeSection(t, meta.timings_ms),
          costSection(t, meta),
          requestSection(t, meta),
        ];
    return el('details', { class: 'jp' }, [el('summary', { class: 'jp-summary', text: t.summary }), el('div', { class: 'jp-body' }, parts)]);
  }

  window.JarvisPanel = { render };
})();
