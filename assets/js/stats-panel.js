/*
 * Private statistics panel (/stats/, noindex, linked from nowhere). Asks for the STATS_TOKEN, keeps it in
 * sessionStorage only for this tab, and draws the aggregates from GET /stats with DOM and SVG built by hand:
 * no library (the CSP would not allow one) and no innerHTML. Without a valid token nothing but the form shows.
 */
(function () {
  'use strict';

  var API = 'https://jarvis.daksonc.workers.dev';
  var TOKEN_KEY = 'jarvis-stats-token';
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var LABELS = {
    source: { linkedin: 'LinkedIn', google: 'Google', github: 'GitHub', bing: 'Bing', ia: 'IA (ChatGPT, Perplexity...)', direto: 'Direto', outro: 'Outro' },
    lang: { en: 'Inglês', pt: 'Português' },
    screen: { mobile: 'Celular', desktop: 'Computador' },
    intent: { career: 'Carreira', personal: 'Pessoal', private: 'Privado', out_of_scope: 'Fora de escopo', injection: 'Injection' },
    outcome: {
      answered: 'Respondida',
      not_documented: 'Não documentada',
      refused_private: 'Recusa (privado)',
      declined_topic: 'Tema declinado',
      refused_out_of_scope: 'Recusa (fora de escopo)',
      refused_injection: 'Recusa (injection)',
      error: 'Erro',
    },
  };

  function apiBase() {
    var host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      var meta = document.querySelector('meta[name="jarvis-dev-api"]');
      return (meta && meta.getAttribute('content')) || 'http://localhost:8787';
    }
    return API;
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) node.setAttribute(k, attrs[k]);
    (children || []).forEach(function (c) {
      node.append(typeof c === 'string' || typeof c === 'number' ? String(c) : c);
    });
    return node;
  }

  function svg(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) node.setAttribute(k, String(attrs[k]));
    return node;
  }

  function fmt(n) {
    return Number(n || 0).toLocaleString('pt-BR');
  }

  function pct(x) {
    return x === null || x === undefined ? 'sem dados' : (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
  }

  function isoDay(d) {
    return d.toISOString().slice(0, 10);
  }

  function period(days) {
    var to = new Date();
    var from = new Date(to.getTime() - (days - 1) * 86400000);
    return { from: isoDay(from), to: isoDay(to) };
  }

  var form = document.getElementById('stats-login');
  var input = document.getElementById('stats-token');
  var errorBox = document.getElementById('stats-error');
  var view = document.getElementById('stats-view');
  var content = document.getElementById('stats-content');
  var periodText = document.getElementById('stats-period');
  var days = 30;

  function getToken() {
    try {
      return window.sessionStorage.getItem(TOKEN_KEY);
    } catch (e) {
      return null;
    }
  }

  function setToken(t) {
    try {
      if (t) window.sessionStorage.setItem(TOKEN_KEY, t);
      else window.sessionStorage.removeItem(TOKEN_KEY);
    } catch (e) {
      /* storage off: the token lives only in this page */
    }
  }

  var memoryToken = null;

  function showLogin(message) {
    view.hidden = true;
    content.replaceChildren();
    form.hidden = false;
    errorBox.textContent = message || '';
    input.focus();
  }

  async function load() {
    var token = memoryToken || getToken();
    if (!token) return showLogin('');
    var p = period(days);
    periodText.textContent = 'Carregando ' + p.from + ' a ' + p.to + '...';
    var res;
    try {
      res = await fetch(apiBase() + '/stats?from=' + p.from + '&to=' + p.to, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
    } catch (e) {
      periodText.textContent = 'API fora do ar. Tente de novo mais tarde.';
      return;
    }
    if (res.status === 401) {
      memoryToken = null;
      setToken(null);
      return showLogin('Token inválido.');
    }
    if (res.status === 429) {
      periodText.textContent = 'Muitas tentativas. Espere ' + (res.headers.get('Retry-After') || 'alguns') + ' s.';
      return showLogin('Muitas tentativas. Espere um pouco.');
    }
    if (!res.ok) {
      periodText.textContent = 'Erro ' + res.status + ' ao carregar as estatísticas.';
      return;
    }
    var data = await res.json();
    form.hidden = true;
    view.hidden = false;
    errorBox.textContent = '';
    periodText.textContent = 'Período: ' + data.period.from + ' a ' + data.period.to + ' (UTC). Cidades contadas por mês: ' + data.period.city_months.from + ' a ' + data.period.city_months.to + '.';
    render(data);
  }

  function section(title, children) {
    return el('section', { class: 'stats-section', 'aria-label': title }, [el('h2', null, [title])].concat(children));
  }

  function totals(t) {
    var items = [
      ['Visitas (sessões)', fmt(t.sessions)],
      ['Páginas vistas', fmt(t.pageviews)],
      ['Aberturas do chat', fmt(t.chat_opens)],
      ['Sessões que abriram o chat', fmt(t.chat_sessions)],
      ['Conversão visita → chat', pct(t.chat_conversion)],
      ['Perguntas ao J.A.R.V.I.S.', fmt(t.chat_questions)],
    ];
    return el(
      'dl',
      { class: 'stats-totals' },
      items.map(function (i) {
        return el('div', null, [el('dt', null, [i[0]]), el('dd', null, [i[1]])]);
      }),
    );
  }

  /** Horizontal bars: a table, so screen readers read label and number; the bar is decoration. */
  function bars(rows, label, value, caption) {
    if (!rows.length) return el('p', { class: 'dim' }, ['Sem dados no período.']);
    var max = Math.max.apply(null, rows.map(value)) || 1;
    var body = rows.map(function (r) {
      var bar = el('span', { class: 'stats-bar', 'aria-hidden': 'true' });
      bar.style.width = Math.max(2, Math.round((value(r) / max) * 100)) + '%';
      return el('tr', null, [el('th', { scope: 'row' }, [label(r)]), el('td', { class: 'num' }, [fmt(value(r))]), el('td', { class: 'stats-bar-cell' }, [bar])]);
    });
    return el('table', { class: 'stats-table' }, [el('caption', { class: 'sr-only' }, [caption]), el('tbody', null, body)]);
  }

  /** Daily visits as an SVG column chart, with a text table alternative. */
  function daily(rows) {
    if (!rows.length) return el('p', { class: 'dim' }, ['Sem visitas no período.']);
    var w = 720;
    var h = 160;
    var max = Math.max.apply(null, rows.map(function (r) { return r.pageviews; })) || 1;
    var step = w / rows.length;
    var chart = svg('svg', { viewBox: '0 0 ' + w + ' ' + (h + 20), class: 'stats-chart', role: 'img', 'aria-label': 'Páginas vistas e sessões por dia' });
    rows.forEach(function (r, i) {
      var pvH = Math.round((r.pageviews / max) * h);
      var sH = Math.round((r.sessions / max) * h);
      chart.append(svg('rect', { x: i * step + 1, y: h - pvH, width: Math.max(step - 2, 1), height: pvH, class: 'pv' }));
      chart.append(svg('rect', { x: i * step + step * 0.25, y: h - sH, width: Math.max(step * 0.5, 1), height: sH, class: 'ss' }));
    });
    var first = svg('text', { x: 0, y: h + 16, class: 'axis' });
    first.textContent = rows[0].day;
    var last = svg('text', { x: w, y: h + 16, class: 'axis', 'text-anchor': 'end' });
    last.textContent = rows[rows.length - 1].day;
    chart.append(first, last);
    var table = el('details', null, [
      el('summary', null, ['Ver como tabela']),
      el('table', { class: 'stats-table' }, [
        el('thead', null, [el('tr', null, [el('th', null, ['Dia']), el('th', null, ['Sessões']), el('th', null, ['Páginas']), el('th', null, ['Chat'])])]),
        el(
          'tbody',
          null,
          rows.map(function (r) {
            return el('tr', null, [el('td', null, [r.day]), el('td', { class: 'num' }, [fmt(r.sessions)]), el('td', { class: 'num' }, [fmt(r.pageviews)]), el('td', { class: 'num' }, [fmt(r.chat_opens)])]);
          }),
        ),
      ]),
    ]);
    return el('div', null, [chart, el('p', { class: 'dim stats-legend' }, ['Barra larga: páginas vistas. Barra estreita: sessões.']), table]);
  }

  function name(map, key) {
    return (LABELS[map] && LABELS[map][key]) || key;
  }

  function render(d) {
    var sessions = function (r) { return r.sessions; };
    var others = d.other_cities.map(function (o) {
      return { label: 'Outras cidades (' + o.region_code + ', ' + o.country + ', ' + o.cities + ')', sessions: o.sessions };
    });
    var cityRows = d.cities.map(function (c) { return { label: c.city + ' (' + c.region_code + ', ' + c.country + ')', sessions: c.sessions }; }).concat(others);

    content.replaceChildren(
      section('Resumo', [totals(d.totals)]),
      section('Visitas por dia', [daily(d.by_day)]),
      section('Países', [bars(d.countries, function (r) { return r.country === 'XX' ? 'Desconhecido' : r.country; }, sessions, 'Sessões por país')]),
      section('Estados', [bars(d.regions, function (r) { return r.region_code + ' (' + r.country + ')'; }, sessions, 'Sessões por estado')]),
      section('Cidades', [
        el('p', { class: 'dim' }, ['Só aparecem pelo nome cidades com pelo menos ' + d.min_city_sessions + ' sessões no período; as demais somam em "outras cidades" do estado.']),
        bars(cityRows, function (r) { return r.label; }, sessions, 'Sessões por cidade'),
      ]),
      section('Origem', [bars(d.sources, function (r) { return name('source', r.source); }, sessions, 'Sessões por origem')]),
      section('Páginas', [bars(d.pages, function (r) { return r.page; }, function (r) { return r.pageviews; }, 'Páginas vistas por página')]),
      section('Idioma', [bars(d.langs, function (r) { return name('lang', r.lang); }, sessions, 'Sessões por idioma')]),
      section('Tela', [bars(d.screens, function (r) { return name('screen', r.screen); }, sessions, 'Sessões por tipo de tela')]),
      section('Chat: intenção', [bars(d.chat.by_intent, function (r) { return name('intent', r.intent); }, function (r) { return r.count; }, 'Perguntas por intenção')]),
      section('Chat: resultado', [bars(d.chat.by_outcome, function (r) { return name('outcome', r.outcome); }, function (r) { return r.count; }, 'Perguntas por resultado')]),
      section('Chat por país', [
        bars(
          d.chat.by_country,
          function (r) { return (r.country === 'XX' ? '??' : r.country) + ' · ' + name('intent', r.intent) + ' · ' + name('outcome', r.outcome); },
          function (r) { return r.count; },
          'Perguntas por país, intenção e resultado',
        ),
      ]),
    );
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var t = input.value.trim();
    input.value = '';
    if (t.length < 32) return showLogin('O token tem pelo menos 32 caracteres.');
    memoryToken = t;
    setToken(t);
    load();
  });

  document.getElementById('stats-logout').addEventListener('click', function () {
    memoryToken = null;
    setToken(null);
    showLogin('');
  });

  view.querySelectorAll('[data-days]').forEach(function (b) {
    b.addEventListener('click', function () {
      days = Number(b.getAttribute('data-days'));
      view.querySelectorAll('[data-days]').forEach(function (x) {
        x.setAttribute('aria-pressed', String(x === b));
      });
      load();
    });
  });

  if (getToken()) load();
  else showLogin('');
})();
