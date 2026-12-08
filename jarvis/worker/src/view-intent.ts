import { normalize } from '../../shared/text.js';
import { EXPERIENCE_IDS, SECTION_IDS, skillsIn, type ViewConfig } from '../../shared/view.js';

/**
 * "Modo terminal, só backend em Go" (ADR §3.5). Deterministic first pass of the `view` intent: whether a message asks
 * to change the page, and which part of it, if any, is a question about Cruz. A mixed message ("qual a stack dele?
 * e mostra em modo terminal") gets both: the view tool for one clause, RAG for the other. The small model labels
 * what these rules miss (classifier label `view`).
 *
 * Patterns run on normalize()d text. Narrow on purpose: a false positive turns a career question into a layout change.
 */
const THEME_WORD =
  '(terminal|escur[oa]|clar[oa]|dark|light|minimalista|minimalist|minimal|limp[oa]|clean|alto contraste|high contrast|holograma|hologram|holografic\\w*|holographic|futurista|futuristic|classic[oa]|classic)';
const VIEW_RULES: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: 'theme', re: new RegExp(`\\b(modo|tema|theme|mode|versao|version)\\b.{0,25}\\b${THEME_WORD}\\b`) },
  { id: 'theme', re: new RegExp(`\\b${THEME_WORD}\\b.{0,15}\\b(mode|modo|theme|tema|version|versao)\\b`) },
  { id: 'theme', re: /\b(alto contraste|high contrast|modo escuro|modo claro|dark mode|light mode|holograma|hologram|minimalista|minimalist)\b/ },
  { id: 'layout', re: /\b(layout|timeline|linha do tempo|em cards?|as cards|cartoes|compacta|compacto|compact|curriculo compacto|compact resume|imprimir|impressao|imprimivel|printable|print version|print friendly|to print|a4|pagina unica|single page|one page)\b/ },
  {
    id: 'sections',
    re: /\b(esconda|esconde|esconder|oculte|oculta|ocultar|remova|remove|tire|tira|hide)\b.{0,30}\b(secao|secoes|section|sections|whoami|skills|experiencia|experience|projetos|projects|teamwork|equipe|formacao|education|contato|contact)\b/,
  },
  { id: 'sections', re: /\b(so|apenas|somente|only|just)\b.{0,30}\b(mostr\w*|show|exib\w*|deix\w*|quero ver|want to see|see)\b|\b(mostr\w*|show|exib\w*|deix\w*|quero ver|want to see|see)\b.{0,15}\b(so|apenas|somente|only|just)\b/ },
  {
    id: 'sections',
    re: /\b(reorden\w*|reorganiz\w*|reorder|rearrange|coloque|coloca|put|move|mova)\b.{0,40}\b(primeiro|first|topo|top|inicio|start|secao|section|experiencia|experience|skills|projetos|projects|formacao|education|contato|contact)\b/,
  },
  { id: 'highlight', re: /^(destaque|destaca|destacar|realce|realca|enfatize|highlight|emphasi[sz]e)\b|\b(destaca|destacar|realce|realca|enfatize|enfatizar|highlight|emphasi[sz]e)\b|\b(foque|foca|focar|focus) (em|on|no|na|nas|nos)\b/ },
  {
    id: 'lang',
    re: /\b(pagina|site|versao|page|version)\b.{0,20}\b(ingles|english|portugues|portuguese)\b|\b(english|portuguese) version\b|\b(mude|muda|mudar|troque|troca|trocar|change|switch)\b.{0,20}\b(idioma|lingua|language)\b/,
  },
  // Anything about the look of the page, supported or not ("deixa a página rosa"): the view tool says what it can do.
  {
    id: 'style',
    re: /\b(deix\w*|mud\w*|troc\w*|pinte|pinta|make|change|turn|paint|switch)\b.{0,20}\b(a pagina|o site|the page|the site|tema|theme|fundo|background|cor|cores|colou?rs?|fonte|font)\b/,
  },
  // Adding things to the page ("coloca um jogo no rodapé"): the page has fixed parts, so the view tool says what it can do.
  {
    id: 'add',
    re: /\b(coloc\w*|adicion\w*|poe|bota|insir\w*|insere|inclu\w*|add|put|insert|include|embed)\b.{0,40}\b(na pagina|no site|no rodape|no topo|no cabecalho|to the page|on the page|in the page|to the site|on the site|in the footer|in the header|to the footer|to the header)\b/,
  },
  { id: 'reset', re: /\b(volt\w* ao original|volt\w* (a|para a) (pagina|versao) original|reset (the )?(page|view)|original (page|version|layout)|desfaz\w*|undo)\b/ },
];

const QUESTION_START =
  /^(qual|quais|quanto|quantos|quantas|como|onde|quando|quem|o que|por que|porque|ele |ela |what|which|how|where|when|who|why|does|did|is he|has he|have|can he|could he|tell me|let me know|fale|conte|me diz|me diga|me fala|me conta|diga|explique|explain|describe|descreva)\b/;

export interface ViewSplit {
  /** The message asks to change the page. */
  view: boolean;
  /** The rule that matched, for the meta. */
  rule: string | null;
  /** The part of the message that is a question about Cruz, or null for a pure layout request. */
  question: string | null;
}

export function viewRule(text: string): string | null {
  const t = normalize(text);
  for (const r of VIEW_RULES) if (r.re.test(t)) return r.id;
  return null;
}

/** Splits into clauses: sentences, then " e " / " and " when one side is a page change and the other is not. */
function clauses(message: string): Array<{ text: string; asked: boolean }> {
  const out: Array<{ text: string; asked: boolean }> = [];
  // A dot inside a word ("Node.js", "Next.js") does not end a sentence.
  for (const m of message.matchAll(/(?:[^.?!;\n]|\.(?=[^\s.?!;]))+[.?!;\n]*/g)) {
    const raw = m[0];
    const asked = raw.includes('?');
    const body = raw.replace(/[.?!;\n]+$/, '').trim();
    if (!body) continue;
    const parts = body.split(/\s+(?:e|and|e também|and also|também|also)\s+/i);
    if (parts.length > 1 && parts.every((p) => p.trim().split(/\s+/).length >= 2)) {
      const kinds = parts.map((p) => viewRule(p) !== null);
      // Split only when the other side asks something: "destaca Go and Node.js on the page" is one request.
      const asks = (p: string, i: number) => !kinds[i] && (QUESTION_START.test(normalize(p).replace(/^(e|and|tambem|also)\s+/, '')) || (asked && i === parts.length - 1));
      if (kinds.some(Boolean) && parts.some(asks)) {
        // Rejoin consecutive parts of the same kind, so "mostra em modo terminal e só backend" stays one clause.
        let current = { text: parts[0]!.trim(), view: kinds[0]! };
        for (let i = 1; i < parts.length; i++) {
          if (kinds[i] === current.view) current.text += ` e ${parts[i]!.trim()}`;
          else {
            out.push({ text: current.text, asked: asked && !current.view });
            current = { text: parts[i]!.trim(), view: kinds[i]! };
          }
        }
        out.push({ text: current.text, asked: asked && !current.view });
        continue;
      }
    }
    out.push({ text: body, asked });
  }
  return out;
}

export function splitViewRequest(message: string): ViewSplit {
  let rule: string | null = null;
  const questions: string[] = [];
  for (const c of clauses(message)) {
    const t = normalize(c.text).replace(/^(e|and|tambem|also)\s+/, '');
    const r = viewRule(c.text);
    // Except for an explicit theme, a clause shaped like a question is a question ("quais os destaques da carreira
    // dele?", "qual o layout do sistema que ele fez?").
    const asksInstead = r !== null && r !== 'theme' && r !== 'reset' && c.asked && QUESTION_START.test(t);
    if (r && !asksInstead) {
      rule ??= r;
      continue;
    }
    const words = t.split(/\s+/).filter(Boolean);
    // A leftover like "por favor" or "obrigado" is not a question; a real one asks or names something.
    // "me diz onde ele trabalha" -> "onde ele trabalha": the lead-in only adds noise to the search.
    if (c.asked || QUESTION_START.test(t) || words.length >= 4) {
      questions.push(c.text.replace(/^(e|and)\s+/i, '').replace(/^(me (diz|diga|fala|conta)|tell me|let me know)\s+(?=\S+\s+\S)/i, ''));
    }
  }
  if (!rule) return { view: false, rule: null, question: message };
  const question = questions.length ? questions.map((q) => (/[?]$/.test(q) ? q : `${q}?`)).join(' ') : null;
  return { view: true, rule, question };
}

/* ---------- Lexical stand-in for the model (mock provider, local runs and CI) ---------- */

const THEMES: ReadonlyArray<[RegExp, string]> = [
  [/\b(alto contraste|high contrast|contraste alto)\b/, 'alto-contraste'],
  [/\b(holograma|hologram|holografic\w*|holographic|futurista|futuristic)\b/, 'holograma'],
  [/\b(minimalista|minimalist|minimal|limpo|clean)\b/, 'minimalista'],
  [/\b(terminal)\b/, 'terminal'],
  [/\b(modo escuro|dark mode|tema escuro|dark theme|escur[oa]|dark)\b/, 'escuro'],
  [/\b(modo claro|light mode|tema claro|light theme|clar[oa]|light)\b/, 'claro'],
  [/\b(classico|classica|classic)\b/, 'classico'],
];
const LAYOUTS: ReadonlyArray<[RegExp, string]> = [
  [/\b(compacta|compacto|compact|imprimir|impressao|imprimivel|printable|print|a4)\b/, 'curriculo-compacto'],
  [/\b(timeline|linha do tempo)\b/, 'timeline'],
  [/\b(cards?|cartoes)\b/, 'cards'],
  [/\b(pagina unica|single page|one page)\b/, 'pagina-unica'],
];
const SECTION_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/\b(whoami|perfil|profile|sobre|about)\b/, 'whoami'],
  [/\b(skills|competencias|habilidades|stack)\b/, 'skills'],
  [/\b(experiencia|experiencias|experience|empregos|jobs)\b/, 'experience'],
  [/\b(projetos|projects)\b/, 'projects'],
  [/\b(teamwork|trabalho em equipe|equipe)\b/, 'teamwork'],
  [/\b(formacao|education|educacao|estudos)\b/, 'education'],
  [/\b(contato|contact)\b/, 'contact'],
];
const COMPANIES: ReadonlyArray<[RegExp, string]> = [
  [/\bsaipos\b/, 'job-saipos'],
  [/\bdelivery much\b/, 'job-dm'],
  [/\bdataside\b/, 'job-dataside'],
  [/\bquicknode\b/, 'proj-quicknode'],
  [/\b(jarvis|j\.a\.r\.v\.i\.s)\b/, 'proj-featured-ai'],
];
const UNSUPPORTED =
  /\b(rosa|pink|unicornio\w*|unicorns?|roxo|purple|vermelh\w*|red|azul|blue|amarel\w*|yellow|comic sans|fonte|font|musica|music|video|gif|confete|confetti|animacao nova|neon|arco[- ]iris|rainbow|glitter|emoji)\b/;

/**
 * What a perfect model would call, approximated with keywords. Only for the offline mock: it lets the local
 * pipeline and the CI exercise the whole view path without a model or quota.
 */
export function lexicalView(message: string): { tool: 'set_page_view'; args: ViewConfig } | { tool: 'view_unsupported'; args: Record<string, never> } {
  const t = normalize(message);
  const args: ViewConfig = {};
  for (const [re, theme] of THEMES) if (re.test(t)) {
    args.theme = theme as ViewConfig['theme'];
    break;
  }
  for (const [re, layout] of LAYOUTS) if (re.test(t)) {
    args.layout = layout as ViewConfig['layout'];
    break;
  }
  const highlight = [...skillsIn(message), ...COMPANIES.filter(([re]) => re.test(t)).map(([, id]) => id)].filter(
    (id, i, xs) => xs.indexOf(id) === i && (EXPERIENCE_IDS.includes(id) || !id.startsWith('job-')),
  );
  const only = /\b(so|apenas|somente|only|just)\b/.test(t);
  const hide = /\b(esconda|esconde|esconder|oculte|oculta|ocultar|remova|remove|tire|tira|hide|sem)\b/.test(t);
  const named = SECTION_WORDS.filter(([re]) => re.test(t)).map(([, id]) => id);
  if (hide && named.length) {
    args.sections = SECTION_IDS.filter((id) => !named.includes(id));
  } else if (only && /\b(backend|frontend|ia|ai|llm|go|python|node)\b/.test(t)) {
    args.sections = ['whoami', 'skills', 'experience', 'projects', 'contact'];
  } else if (only && named.length) {
    args.sections = SECTION_IDS.filter((id) => named.includes(id) || id === 'contact');
  } else if (/\b(primeiro|first|topo|top|inicio)\b/.test(t) && named.length) {
    args.sections = [...named, ...SECTION_IDS.filter((id) => !named.includes(id))];
  }
  if (highlight.length) args.highlight = highlight.slice(0, 12);
  if (/\b(ingles|english)\b/.test(t)) args.lang = 'en';
  else if (/\b(portugues|portuguese)\b/.test(t)) args.lang = 'pt';
  // "Go back to the original page" names no skill: skills read in a reset request are ignored.
  if (/\b(volt\w* ao original|original|reset|desfaz\w*|undo)\b/.test(t) && !args.theme && !args.layout && !args.sections && !args.lang) {
    return { tool: 'set_page_view', args: { theme: 'classico', layout: 'pagina-unica', sections: [...SECTION_IDS], highlight: [] } };
  }
  if (Object.keys(args).length === 0 || (UNSUPPORTED.test(t) && !args.theme && !args.layout)) {
    return { tool: 'view_unsupported', args: {} };
  }
  return { tool: 'set_page_view', args };
}
