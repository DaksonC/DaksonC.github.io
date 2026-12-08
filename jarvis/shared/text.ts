/** Text helpers shared by the Worker, the scripts and the evals. Pure code: no Node or Workers APIs. */

/** Lowercase and strip diacritics ("Ação" -> "acao"). */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** Words that carry no search signal in PT or EN, plus the owner's name (present in almost every chunk). */
export const STOPWORDS: ReadonlySet<string> = new Set(
  (
    // PT
    'a o as os um uma uns umas de da do das dos dele dela deles em na no nas nos num numa por pela pelo ' +
    'pelas pelos para pra pro com sem sob sobre entre ate e ou mas que se ja nao sim mais menos muito ' +
    'muita ser ter tem tinha foi era sao esta estao esse essa isso este isto aquele aquela ele ela eles ' +
    'elas voce voces meu minha seu sua seus suas qual quais quem como onde quando quanto quantos quanta ' +
    'porque por que ha faz fez vai vou pode poderia sabe conte fale diga me te lhe nele nela tambem ' +
    'algum alguma alguns algumas experiencia ' +
    // phase 5: request verbs and quantifiers that carry no subject ("Liste todas as tecnologias que ele usa"
    // scored 0.536 < 0.55 and was refused; the useful term must decide the overlap)
    'liste listar fale conte diga explique descreva usa usou teve mostre todas todos ' +
    // EN
    'the an and or but of to in on at by for with without from about as is are was were be been being ' +
    'has have had do does did can could would should will shall may might must he she it they them his ' +
    'her its their what which who whom how where when why this that these those there here any some me ' +
    'you your tell us please give show does experience ' +
    // phase 5: request verbs and quantifiers (see PT above)
    'list describe explain use uses used all ' +
    // owner name and assistant name
    'dakson chaves cruz jarvis'
  ).split(/\s+/),
);

/** Tokens of length >= 2, normalized. Keeps letters and digits (Go, k8s, S3, gRPC). */
export function tokenize(text: string): string[] {
  return normalize(text).match(/[\p{L}\p{N}]+/gu)?.filter((t) => t.length >= 2) ?? [];
}

/** Tokens minus stopwords, deduplicated, order kept. */
export function contentTerms(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokenize(text)) {
    if (STOPWORDS.has(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/** Fraction of the query's content terms that appear in the text (prefix match, so "api" matches "apis"). */
export function termOverlap(query: string, text: string): number {
  const terms = contentTerms(query);
  if (terms.length === 0) return 0;
  const words = new Set(tokenize(text));
  let hits = 0;
  for (const term of terms) {
    if (words.has(term)) {
      hits++;
      continue;
    }
    if (term.length >= 3) {
      for (const w of words) {
        if (w.startsWith(term) || (w.length >= 3 && term.startsWith(w))) {
          hits++;
          break;
        }
      }
    }
  }
  return hits / terms.length;
}
