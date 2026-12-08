/*
 * Anonymous visit counts (ADR-001 §3.10). No cookies, no identifiers, no fingerprinting:
 * - one "pageview" beacon per page and one "chat_open" when the J.A.R.V.I.S. chat opens;
 * - each beacon carries only closed-list values: page, language, first-of-session flag, normalized source
 *   (linkedin, google, github, bing, ia, direto, outro) and screen type (mobile or desktop);
 * - "first of session" comes from a local sessionStorage mark that never leaves the browser;
 * - nothing is sent with Global Privacy Control, Do Not Track or an automated browser (navigator.webdriver).
 * Every failure is silent: the page behaves the same with or without this file.
 */
(function () {
  'use strict';

  var CONFIG = {
    // Same Worker as assets/js/jarvis.js; it is already in the page's CSP connect-src.
    apiUrl: 'https://jarvis.daksonc.workers.dev',
    mobileMaxWidth: 768,
    storageKey: 'jarvis-stats',
  };

  var PAGES = { '/': '/', '/index.html': '/', '/pt/': '/pt/', '/pt/index.html': '/pt/', '/about/': '/about/', '/about/index.html': '/about/', '/pt/sobre/': '/pt/sobre/', '/pt/sobre/index.html': '/pt/sobre/' };

  /** The visitor's choice wins: GPC, DNT and automated browsers send nothing. */
  function shouldSend(nav, win) {
    if (!nav) return false;
    if (nav.globalPrivacyControl === true) return false;
    if (nav.doNotTrack === '1' || (win && win.doNotTrack === '1')) return false;
    if (nav.webdriver === true) return false;
    return typeof nav.sendBeacon === 'function';
  }

  /** Path without query string or hash, mapped to the closed list; null for any other page. */
  function pagePath(pathname) {
    return Object.prototype.hasOwnProperty.call(PAGES, pathname) ? PAGES[pathname] : null;
  }

  function sourceFromName(name) {
    var n = String(name || '').toLowerCase();
    if (!n) return null;
    if (/linkedin|lnkd/.test(n)) return 'linkedin';
    if (/chatgpt|openai|perplexity|gemini|copilot|claude|anthropic/.test(n)) return 'ia';
    if (/google/.test(n)) return 'google';
    if (/github/.test(n)) return 'github';
    if (/bing/.test(n)) return 'bing';
    return 'outro';
  }

  function sourceFromHost(host) {
    var h = String(host || '').toLowerCase().replace(/^www\./, '');
    if (/(^|\.)linkedin\.com$|(^|\.)lnkd\.in$/.test(h)) return 'linkedin';
    if (/(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai)$|^gemini\.google\.com$|^copilot\.microsoft\.com$/.test(h)) return 'ia';
    if (/(^|\.)google\.[a-z.]+$/.test(h)) return 'google';
    if (/(^|\.)github\.com$/.test(h)) return 'github';
    if (/(^|\.)bing\.com$/.test(h)) return 'bing';
    return 'outro';
  }

  /**
   * Normalized origin: utm_source first, then the referrer's host. Only the category is kept, never the URL.
   * Navigation inside the site keeps the source the session started with.
   */
  function normalizeSource(referrer, search, ownHost, sessionSource) {
    var utm = null;
    try {
      utm = new URLSearchParams(search || '').get('utm_source');
    } catch (e) {
      utm = null;
    }
    var fromUtm = sourceFromName(utm);
    if (fromUtm) return fromUtm;
    var host = '';
    try {
      host = referrer ? new URL(referrer).hostname : '';
    } catch (e) {
      host = '';
    }
    if (!host) return sessionSource || 'direto';
    if (host === ownHost) return sessionSource || 'direto';
    return sourceFromHost(host);
  }

  function screenType(width) {
    return width > 0 && width <= CONFIG.mobileMaxWidth ? 'mobile' : 'desktop';
  }

  /** Reads and updates the local session mark. Returns whether this event is the first of its kind in the session. */
  function markSession(storage, event, source) {
    var state = {};
    try {
      state = JSON.parse(storage.getItem(CONFIG.storageKey) || '{}') || {};
    } catch (e) {
      state = {};
    }
    var first = !state[event];
    state[event] = 1;
    if (!state.source) state.source = source;
    try {
      storage.setItem(CONFIG.storageKey, JSON.stringify(state));
    } catch (e) {
      /* storage off: every page counts as a first page; nothing else changes */
    }
    return { first: first, source: state.source };
  }

  function sessionSource(storage) {
    try {
      return (JSON.parse(storage.getItem(CONFIG.storageKey) || '{}') || {}).source || null;
    } catch (e) {
      return null;
    }
  }

  function apiUrl(win, doc) {
    var host = win.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      var meta = doc.querySelector('meta[name="jarvis-dev-api"]');
      return (meta && meta.getAttribute('content')) || 'http://localhost:8787';
    }
    return CONFIG.apiUrl;
  }

  /** Builds the event, or null when nothing must be sent. */
  function buildEvent(event, win, doc, storage) {
    if (!shouldSend(win.navigator, win)) return null;
    var page = pagePath(win.location.pathname);
    if (!page) return null;
    var lang = (doc.documentElement.getAttribute('lang') || 'en').slice(0, 2) === 'pt' ? 'pt' : 'en';
    var source = normalizeSource(doc.referrer, win.location.search, win.location.hostname, sessionSource(storage));
    var mark = markSession(storage, event, source);
    return { event: event, page: page, lang: lang, first: mark.first, source: mark.source, screen: screenType(win.innerWidth) };
  }

  function track(event) {
    try {
      var body = buildEvent(event, window, document, window.sessionStorage);
      // text/plain: a "simple" CORS request, so no preflight. The beacon carries no cookie for the Worker's domain.
      if (body) window.navigator.sendBeacon(apiUrl(window, document) + '/visit', JSON.stringify(body));
    } catch (e) {
      /* silent by design */
    }
  }

  var api = {
    track: track,
    // Pure functions, exported for the unit tests (jarvis/scripts/test/stats-client.test.ts).
    lib: { shouldSend: shouldSend, pagePath: pagePath, normalizeSource: normalizeSource, screenType: screenType, markSession: markSession, buildEvent: buildEvent },
  };

  if (typeof window !== 'undefined') {
    window.JarvisStats = api;
    if (typeof document !== 'undefined' && document.documentElement) track('pageview');
  }
})();
