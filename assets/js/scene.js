/*
 * Loader of the 3D core (assets/js/scene-3d.js + assets/vendor/three-subset.min.js). Off the critical path:
 *
 * - nothing happens before `load`; then, in requestIdleCallback, only for a host box that is visible
 *   (IntersectionObserver): the hero in the `holograma` theme, or the small one in the chat header;
 * - the 3D runs only with WebGL, without Save-Data, without prefers-reduced-motion, with animations on, on screens
 *   of 48rem or more and with more than 4 CPU cores. Otherwise the box keeps the static frame
 *   (assets/img/jarvis-core.svg, the same scene frozen), which is also what shows until the 3D is ready;
 * - it pauses when the tab is hidden or the box leaves the screen, and is disposed of (geometries, materials,
 *   renderer) when the theme or the box changes;
 * - if import() fails, the static frame stays and nothing is logged.
 *
 * The canvas is aria-hidden; no information depends on it. Classic script, no innerHTML, no eval.
 */
(() => {
  'use strict';

  /**
   * The load decision, pure so the tests can run it. Returns { mode: 'animate' | 'static', reason }.
   * env: { webgl, reducedMotion, saveData, animationsOff, effectsOff, smallScreen, cores }
   */
  function decide(env) {
    if (env.reducedMotion) return { mode: 'static', reason: 'reduced-motion' };
    if (env.animationsOff) return { mode: 'static', reason: 'animations-off' };
    if (env.effectsOff) return { mode: 'static', reason: 'effects-off' };
    if (env.saveData) return { mode: 'static', reason: 'save-data' };
    if (env.smallScreen) return { mode: 'static', reason: 'small-screen' };
    if (typeof env.cores === 'number' && env.cores <= 4) return { mode: 'static', reason: 'few-cores' };
    if (!env.webgl) return { mode: 'static', reason: 'no-webgl' };
    return { mode: 'animate', reason: 'ok' };
  }

  const api = { decide };
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    // Tests (node:vm): only the decision.
    globalThis.JarvisScene = api;
    return;
  }
  window.JarvisScene = api;

  const root = document.documentElement;
  const script = document.currentScript;
  const moduleUrl = new URL('scene-3d.js', script && script.src ? script.src : window.location.href).href;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const smallScreen = window.matchMedia('(max-width: 47.99rem)');

  let webglCache = null;
  function hasWebGL() {
    if (webglCache !== null) return webglCache;
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      webglCache = !!gl;
      const lose = gl && gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    } catch {
      webglCache = false;
    }
    return webglCache;
  }

  function environment() {
    const conn = navigator.connection;
    let anim = null;
    let fx = null;
    try {
      anim = localStorage.getItem('anim');
      fx = localStorage.getItem('fx');
    } catch { /* storage blocked */ }
    return {
      reducedMotion: reducedMotion.matches,
      animationsOff: anim === 'off',
      effectsOff: fx === 'off',
      saveData: !!(conn && conn.saveData),
      smallScreen: smallScreen.matches,
      cores: navigator.hardwareConcurrency,
      // Checked last and only when everything else allows it: creating a context has a cost.
      get webgl() {
        return hasWebGL();
      },
    };
  }

  /* ---------- Hosts: the hero box (holograma) or the chat header box ---------- */

  const visible = new Set();
  let observer = null;
  let current = null; // { host, controller }
  let loading = null;
  let failed = false;
  let lastState = 'idle';
  let lastError = null;

  function hosts() {
    return [...document.querySelectorAll('.jarvis-scene')];
  }

  function shownHost() {
    // The first box that is displayed (CSS decides which, by theme) and on screen.
    return hosts().find((h) => visible.has(h) && h.offsetParent !== null) || null;
  }

  function markStatic(host, on) {
    host.classList.toggle('is-live', !on);
  }

  function stop() {
    if (!current) return;
    current.controller.dispose();
    markStatic(current.host, true);
    current = null;
  }

  async function start(host) {
    if (failed) return;
    try {
      loading = loading || import(moduleUrl);
      const mod = await loading;
      if (shownHost() !== host || current) return; // things changed while loading
      const controller = mod.createScene(host);
      controller.setState(lastState);
      current = { host, controller };
      markStatic(host, false);
      if (document.hidden) controller.pause();
    } catch (err) {
      // No WebGL context, blocked import, old browser: the static frame stays, silently.
      lastError = String(err && err.message ? err.message : err).slice(0, 120);
      failed = true;
      loading = null;
    }
  }

  function update() {
    const host = shownHost();
    const allowed = decide(environment()).mode === 'animate';
    if (!allowed || !host) {
      if (current && (!allowed || !document.contains(current.host))) stop();
      else if (current) current.controller.pause(); // off screen: keep it, but stop drawing
      return;
    }
    if (current && current.host !== host) stop();
    if (current) current.controller.resume();
    else start(host);
  }

  function observe() {
    if (!('IntersectionObserver' in window)) return;
    observer = observer || new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      }
      update();
    });
    for (const h of hosts()) if (!h.dataset.observed) {
      h.dataset.observed = '1';
      observer.observe(h);
    }
  }

  function boot() {
    observe();
    // The chat panel creates its box later (assets/js/jarvis.js): watch for it, cheaply.
    new MutationObserver(() => observe()).observe(document.body, { childList: true });

    // Theme or layout changed: dispose of everything and start again with the new colors and box. A change of
    // sections or highlights keeps the scene as it is.
    let look = `${root.dataset.viewTheme || ''}|${root.dataset.viewLayout || ''}`;
    window.addEventListener('jarvis-view-change', () => {
      const next = `${root.dataset.viewTheme || ''}|${root.dataset.viewLayout || ''}`;
      if (next === look) return;
      look = next;
      stop();
      requestAnimationFrame(update);
    });
    new MutationObserver(() => {
      stop();
      requestAnimationFrame(update);
    }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('jarvis-motion-change', update);
    if (reducedMotion.addEventListener) reducedMotion.addEventListener('change', update);
    if (smallScreen.addEventListener) smallScreen.addEventListener('change', update);
    document.addEventListener('visibilitychange', () => {
      if (!current) return;
      if (document.hidden) current.controller.pause();
      else update();
    });
    // Chat states from assets/js/jarvis.js: waiting (pulse), streaming (faster), refused (color), idle.
    window.addEventListener('jarvis-chat', (event) => {
      lastState = (event.detail && event.detail.state) || 'idle';
      if (current) current.controller.setState(lastState);
    });
  }

  /** For debugging and tests: what the loader decided and why. Never logs anything by itself. */
  api.status = () => ({
    decision: decide(environment()),
    live: !!current,
    host: current ? current.host.className : null,
    visible: visible.size,
    failed,
    error: lastError,
  });

  function whenIdle() {
    if ('requestIdleCallback' in window) window.requestIdleCallback(boot, { timeout: 3000 });
    else window.setTimeout(boot, 1500);
  }

  if (document.readyState === 'complete') whenIdle();
  else window.addEventListener('load', whenIdle, { once: true });
})();
