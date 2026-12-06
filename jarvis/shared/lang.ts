import { normalize } from './text.js';

export type Lang = 'pt' | 'en';

const PT_HINTS = new Set(
  (
  'o a os as um uma de do da dos das em no na nos nas que ele ela voce qual quais quem como onde quando ' +
    'por para pra com sem nao sim e sua seu mora trabalha experiencia empresa vaga ' +
    'tem foi sobre isso esse essa mostre fale conte diga quero gostaria pode ja tambem ou mais muito'
  ).split(' '),
);
const EN_HINTS = new Set(
  (
  'the a an of in on at he she his her you your what which who how where when why with without is are ' +
    'was were does do did has have can could would tell me about this that work works experience job role ' +
    'please show and or more much also from'
  ).split(' '),
);

/**
 * Cheap language detection between PT and EN, enough to answer in the language of the question.
 * Falls back to `fallback` when the text gives no signal (e.g. "Kafka?").
 */
export function detectLang(text: string, fallback: Lang = 'pt'): Lang {
  let pt = 0;
  let en = 0;
  if (/[ãõçáéíóúâêô]/i.test(text)) pt += 2;
  for (const raw of text.split(/[^\p{L}]+/u)) {
    if (!raw) continue;
    const w = normalize(raw);
    if (PT_HINTS.has(w)) pt++;
    if (EN_HINTS.has(w)) en++;
  }
  if (pt === en) return fallback;
  return pt > en ? 'pt' : 'en';
}
