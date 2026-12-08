/*
 * Page views (ADR-001 §3.5), the part that needs the DOM: moves the existing section nodes into the chosen order,
 * marks highlighted skills and experiences, draws the themes and layouts menu (for visitors who do not want to
 * chat), copies the shareable link and resets to the original page. assets/js/view-core.js already applied the
 * theme, layout and hidden sections before the first paint.
 *
 * window.JarvisView.apply(patch) is what the chat calls with the `view` event from the Worker. The patch is
 * validated again here with the same closed schema; it only ever selects among existing themes, layouts and IDs.
 * Rules: no innerHTML, no eval, every text is a text node.
 */
(() => {
  'use strict';

  const core = window.JarvisViewCore;
  if (!core || !core.DATA || !core.DATA.sections || !core.current) return;

  const root = document.documentElement;
  const lang = root.lang.startsWith('pt') ? 'pt' : 'en';
  const DATA = core.DATA;

  const T = {
    en: {
      button: 'VIEW',
      buttonHint: ' themes and layouts of this page',
      title: 'Themes and layouts',
      theme: 'Theme',
      layout: 'Layout',
      themes: {
        classico: 'Classic (DOS)',
        terminal: 'Terminal',
        minimalista: 'Minimalist',
        'alto-contraste': 'High contrast',
        escuro: 'Dark',
        claro: 'Light',
        holograma: 'Hologram',
      },
      layouts: { 'pagina-unica': 'Single page', timeline: 'Timeline', cards: 'Cards', 'curriculo-compacto': 'Compact résumé (A4)' },
      copy: 'Copy link to this version',
      copied: 'Link copied.',
      copyManual: 'Copy the link below.',
      linkLabel: 'Link to this version of the page',
      print: 'Print résumé',
      reset: 'Back to the original',
      resetDone: 'Original page restored.',
      anim: (on) => `Animations: ${on ? 'on' : 'off'}`,
      animDone: (on) => `Animations ${on ? 'on' : 'off'}.`,
      applied: (text) => `Page changed: ${text}.`,
      sections: (n, total) => `${n} of ${total} sections`,
      highlights: 'highlighted',
      highlighted: ' (highlighted)',
      theme_: 'theme',
      layout_: 'layout',
    },
    pt: {
      button: 'VISUAL',
      buttonHint: ' temas e layouts desta página',
      title: 'Temas e layouts',
      theme: 'Tema',
      layout: 'Layout',
      themes: {
        classico: 'Clássico (DOS)',
        terminal: 'Terminal',
        minimalista: 'Minimalista',
        'alto-contraste': 'Alto contraste',
        escuro: 'Escuro',
        claro: 'Claro',
        holograma: 'Holograma',
      },
      layouts: { 'pagina-unica': 'Página única', timeline: 'Linha do tempo', cards: 'Cards', 'curriculo-compacto': 'Currículo compacto (A4)' },
      copy: 'Copiar link desta versão',
      copied: 'Link copiado.',
      copyManual: 'Copie o link abaixo.',
      linkLabel: 'Link desta versão da página',
      print: 'Imprimir currículo',
      reset: 'Voltar ao original',
      resetDone: 'Página original restaurada.',
      anim: (on) => `Animações: ${on ? 'ligadas' : 'desligadas'}`,
      animDone: (on) => `Animações ${on ? 'ligadas' : 'desligadas'}.`,
      applied: (text) => `Página alterada: ${text}.`,
      sections: (n, total) => `${n} de ${total} seções`,
      highlights: 'destaques',
      highlighted: ' (destacado)',
      theme_: 'tema',
      layout_: 'layout',
    },
  }[lang];

  const THEME_COLOR = {
    classico: null,
    escuro: '#000000',
    claro: '#f4f1e6',
    terminal: '#000000',
    minimalista: '#fbfbfa',
    'alto-contraste': '#000000',
    holograma: '#02060d',
  };

  const store = {
    get(key) {
      try { return window.localStorage.getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { window.localStorage.setItem(key, value); } catch { /* ignore */ }
    },
  };
  const storage = (() => {
    try { return window.localStorage; } catch { return null; }
  })();

  let view = core.current;
  const announce = (text) => {
    const status = document.getElementById('status');
    if (status) status.textContent = text;
  };

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of [].concat(children)) if (c !== null && c !== undefined) node.append(c);
    return node;
  }

  /* ---------- Applying a view to existing nodes ---------- */

  function reorderSections() {
    const main = document.getElementById('main');
    if (!main) return;
    const order = view.sections.concat(DATA.sections.filter((id) => !view.sections.includes(id)));
    for (const id of order) {
      const section = document.getElementById(id);
      if (section && section.parentElement === main) main.append(section); // moves the node; nothing is created
    }
  }

  function markHighlights() {
    for (const node of document.querySelectorAll('.view-hl')) node.classList.remove('view-hl');
    for (const note of document.querySelectorAll('.view-hl-note')) note.remove();
    for (const id of view.highlight) {
      const skill = document.querySelector(`[data-skill="${id}"]`);
      const anchor = skill ? null : document.getElementById(id);
      const target = skill || (anchor && (anchor.closest('article') || anchor));
      if (!target) continue;
      target.classList.add('view-hl');
      // Screen readers hear the highlight too; the text is ours, never the model's.
      const holder = skill || target.querySelector('h3') || target;
      holder.append(el('span', { class: 'sr-only view-hl-note', text: T.highlighted }));
    }
  }

  function syncThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]');
    const color = THEME_COLOR[view.theme];
    if (meta && color) meta.setAttribute('content', color);
    else if (meta) meta.setAttribute('content', root.dataset.theme === 'light' ? '#f4f1e6' : '#000000');
  }

  function render(previousTheme) {
    core.applyRoot(root, view);
    reorderSections();
    markHighlights();
    syncThemeColor();
    // escuro/claro are the site's own dark/light switch: keep site.js (button label, saved choice) in step.
    if (view.theme === 'escuro' || view.theme === 'claro') {
      window.dispatchEvent(new CustomEvent('jarvis-theme', { detail: view.theme === 'claro' ? 'light' : 'dark' }));
    }
    syncMenu();
    if (previousTheme !== view.theme || previousTheme === undefined) {
      window.dispatchEvent(new CustomEvent('jarvis-view-change', { detail: { theme: view.theme, layout: view.layout } }));
    }
  }

  function otherPageUrl(target) {
    const link = document.querySelector(`.lang a[hreflang="${target}"]`);
    return link ? new URL(link.getAttribute('href'), window.location.href) : null;
  }

  function linkFor(v) {
    const url = new URL(window.location.pathname, window.location.origin);
    const encoded = core.encode(v);
    return encoded ? `${url.href}?view=${encoded}` : url.href;
  }

  /** Short, human description of a view, built only from our own labels. */
  function describe(v, patch) {
    const parts = [];
    const p = patch || v;
    if (p.theme) parts.push(`${T.theme_} ${T.themes[v.theme]}`);
    if (p.layout) parts.push(`${T.layout_} ${T.layouts[v.layout]}`);
    if (p.sections) parts.push(T.sections(v.sections.length, DATA.sections.length));
    if (p.highlight && v.highlight.length) {
      const names = v.highlight.map((id) => {
        const s = DATA.skills.find((x) => x.id === id);
        if (s) return s.label[lang];
        const e = DATA.experiences.find((x) => x.id === id);
        return e ? e.label[lang] : id;
      });
      parts.push(`${T.highlights}: ${names.join(', ')}`);
    }
    return parts.join(' · ');
  }

  /**
   * Applies a partial view (from the chat or the menu). Returns { ok, view, text, link, navigating }.
   * A different `lang` opens the other version of the page with the same view (saved and in the link).
   */
  function apply(patch, opts = {}) {
    const clean = core.validate(patch);
    if (!clean) return { ok: false };
    const previousTheme = view.theme;
    const next = core.merge(view, clean);
    view = next;
    core.current = next;
    if (storage) core.save(storage, next);
    if (clean.lang && clean.lang !== lang) {
      const url = otherPageUrl(clean.lang);
      if (url) {
        const encoded = core.encode(next);
        if (encoded) url.search = `?view=${encoded}`;
        window.setTimeout(() => window.location.assign(url.href), opts.delayMs ?? 1200);
        return { ok: true, view: next, text: describe(next, clean), link: linkFor(next), navigating: url.href };
      }
    }
    render(previousTheme);
    const text = describe(next, clean);
    if (!opts.silent && text) announce(T.applied(text));
    return { ok: true, view: next, text, link: linkFor(next), navigating: null };
  }

  function reset() {
    const previousTheme = view.theme;
    view = core.defaults();
    core.current = view;
    if (storage) core.save(storage, view);
    if (new URLSearchParams(window.location.search).has('view')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    }
    render(previousTheme);
    announce(T.resetDone);
  }

  /* ---------- Animations switch (also read by site.js and scene.js) ---------- */

  const animOn = () => store.get('anim') !== 'off';

  function setAnim(on) {
    store.set('anim', on ? 'on' : 'off');
    root.classList.toggle('no-anim', !on);
    window.dispatchEvent(new CustomEvent('jarvis-motion-change', { detail: { on } }));
    syncMenu();
    announce(T.animDone(on));
  }

  /* ---------- Menu: a disclosure with two radio groups and four actions ---------- */

  let menu = null;
  let toggle = null;
  const radios = { theme: [], layout: [] };
  let animButton = null;
  let printButton = null;
  let linkBox = null;

  function radioGroup(name, values, labels) {
    const legendId = `view-${name}-legend`;
    return el('fieldset', {}, [
      el('legend', { id: legendId, text: name === 'theme' ? T.theme : T.layout }),
      el('ul', { class: 'view-options', role: 'list' }, values.map((value) => {
        const input = el('input', {
          type: 'radio',
          name: `view-${name}`,
          value,
          onchange: () => apply({ [name]: value }),
        });
        radios[name].push(input);
        return el('li', {}, el('label', {}, [input, labels[value]]));
      })),
    ]);
  }

  function syncMenu() {
    if (!menu) return;
    for (const r of radios.theme) r.checked = r.value === view.theme;
    for (const r of radios.layout) r.checked = r.value === view.layout;
    animButton.textContent = `[${T.anim(animOn())}]`;
    animButton.setAttribute('aria-pressed', String(animOn()));
    printButton.hidden = view.layout !== 'curriculo-compacto';
    if (linkBox) linkBox.hidden = true;
  }

  async function copyLink() {
    const link = linkFor(view);
    try {
      await navigator.clipboard.writeText(link);
      announce(T.copied);
      return;
    } catch { /* no clipboard permission: show it to copy by hand */ }
    linkBox.value = link;
    linkBox.hidden = false;
    linkBox.focus();
    linkBox.select();
    announce(T.copyManual);
  }

  function setOpen(open) {
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) (radios.theme.find((r) => r.checked) || radios.theme[0]).focus();
  }

  function buildMenu() {
    const controls = document.querySelector('.site-header .controls');
    if (!controls) return;
    toggle = el('button', {
      type: 'button',
      id: 'view-toggle',
      'aria-expanded': 'false',
      'aria-controls': 'view-menu',
      onclick: () => setOpen(menu.hidden),
    }, [`[${T.button}]`, el('span', { class: 'sr-only', text: T.buttonHint })]);
    animButton = el('button', { type: 'button', onclick: () => setAnim(!animOn()) });
    printButton = el('button', { type: 'button', onclick: () => window.print() }, `[${T.print}]`);
    linkBox = el('input', { type: 'text', class: 'view-link', readonly: true, 'aria-label': T.linkLabel, hidden: true });
    menu = el('section', { id: 'view-menu', class: 'view-menu', 'aria-label': T.title, hidden: true }, [
      radioGroup('theme', DATA.themes, T.themes),
      radioGroup('layout', DATA.layouts, T.layouts),
      el('p', { class: 'view-actions' }, [
        el('button', { type: 'button', onclick: copyLink }, `[${T.copy}]`),
        printButton,
        animButton,
        el('button', { type: 'button', onclick: reset }, `[${T.reset}]`),
      ]),
      linkBox,
    ]);
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        toggle.focus();
      }
    });
    controls.append(toggle);
    controls.after(menu);
    syncMenu();
  }

  /* ---------- The site's own [LIGHT]/[DARK] switch moves escuro <-> claro ---------- */

  new MutationObserver(() => {
    const light = root.dataset.theme === 'light';
    if ((view.theme === 'escuro' && light) || (view.theme === 'claro' && !light)) {
      view = core.merge(view, { theme: light ? 'claro' : 'escuro' });
      core.current = view;
      if (storage) core.save(storage, view);
      core.applyRoot(root, view);
      syncMenu();
    }
  }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  /* ---------- Init ---------- */

  root.classList.toggle('no-anim', !animOn());
  // A shared link becomes this visitor's saved view, so the other language keeps it too.
  if (core.source === 'link' && storage) core.save(storage, view);
  buildMenu();
  render(undefined);

  window.JarvisView = {
    apply,
    reset,
    current: () => view,
    linkFor: () => linkFor(view),
    describe: (v) => describe(v || view, null),
    openMenu: () => {
      if (!menu) return;
      setOpen(true);
      menu.scrollIntoView({ block: 'nearest' });
    },
    animationsOn: animOn,
  };
})();
