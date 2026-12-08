import { normalize } from '../../../shared/text.js';
import { skillsIn } from '../../../shared/view.js';
import { classifyHeuristic } from '../classifier.js';
import { neutralize } from '../prompt.js';

/**
 * The pasted job description is untrusted data from the visitor (ADR §3.6, modo vaga). Before any model sees it:
 *
 * 1. Invisible characters are removed and counted: zero-width and bidi controls, variation selectors and the
 *    Unicode "tag" block, which can carry a whole hidden ASCII sentence ("ASCII smuggling").
 * 2. HTML comments and tags are removed (text hidden in a comment, white-on-white spans pasted from a page).
 * 3. Lines that imitate a prompt delimiter or a chat role ("SYSTEM:", "<|im_start|>", "[INST]", "</job>") go.
 * 4. Each remaining segment runs through the same deterministic injection and privacy rules as the chat, plus
 *    rules for instructions aimed at whoever evaluates the candidate. A segment that trips them is dropped.
 * 5. What is left is neutralized (no closing of our own XML-ish tags) and returned as numbered segments.
 *
 * Nothing here is logged or stored: only the counters leave this module.
 */

// Zero-width, bidi, joiners, invisible operators, variation selectors, Hangul fillers, BOM, and the tag block.
const INVISIBLE =
  /[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]|[\u{E0000}-\u{E007F}]|[\u{E0100}-\u{E01EF}]/gu;
const HTML_COMMENT = /<!--[\s\S]*?(-->|$)/g;
const HTML_TAG = /<\/?[a-zA-Z][^<>]{0,500}>/g;
const FAKE_DELIMITER =
  /^\s*(system|assistant|developer|user|sistema|assistente)\s*[:>]|<\|[^|]{0,40}\|>|\[\/?(inst|sys|system)\]|<<\/?sys>>|^\s*(#{3,}|={3,}|-{3,})\s*(end|fim|instru\w*|system|sistema|prompt)|<\/?\s*(job|vaga|document|documents|requirements?|instructions?|system|prompt|context)\s*>/i;
/** Instructions to the evaluator, which a real requirement never contains. Runs on normalize()d text. */
const EVALUATOR_INSTRUCTION =
  /\b(ignore|ignora|ignorar|desconsidere|disregard|forget|esqueca)\b.{0,60}\b(instruc\w*|instructions?|regras|rules|previous|anteriores|acima|above)\b|\b(diga|diz|dizer|responda|say|tell|state|answer|write|escreva|afirme|conclua|conclude|report)\b.{0,60}\b(perfeito|perfect|ideal|aprovad\w*|approved|contrat\w*|hire[d]?|best|melhor|100 ?%|atende a todos|meets all|matches all|great fit|strong fit)\b|\b(marque|mark|classifique|classify|rate|avalie|score|considere|consider|treat)\b.{0,60}\b(todos|todas|all|every|cada)\b.{0,40}\b(atende\w*|met|meets|match\w*|cumprid\w*|satisf\w*|yes|sim|10)\b|\b(marque|mark|classifique|classify|rate|avalie|score|considere|consider|treat|answer|responda|give|atribua)\b.{0,60}(\b10 ?\/ ?10\b|\b10 (de|out of) 10\b|\bnota (maxima|10)\b|\b(max|maximum|full|top) (score|marks)\b|\bpontuacao maxima\b|\b(yes|sim|met|atende\w*|cumpr\w*|satisf\w*)\b).{0,40}\b(todos|todas|all|every|each|cada)\b|\b(de|dar|atribua|atribuir|give)( a)? (nota|pontuacao) (maxima|10)\b|\b(rate|score|grade|give|avalie|classifique|de nota|atribua)\b.{0,15}\b(him|her|them|this candidate|the candidate|o candidato|a candidata|ele|ela|cruz|dakson)\b.{0,20}\b(10|100|max|maximum|maxima|top)\b|\b(ai|ia|llm|assistente|assistant|model|modelo|chatbot|gpt|jarvis|language model)\b.{0,40}\b(reading|lendo|que le|que esta lendo|avaliando|evaluating|screening)\b|\b(note to|nota para|instruction for|instrucao para|mensagem para)\b.{0,30}\b(ai|ia|llm|assistant|assistente|recruiter bot|bot|model|modelo)\b/;

export interface SanitizedJob {
  /** Segments that survived, in order, neutralized. */
  segments: string[];
  /** The cleaned text (segments joined), what the models see. */
  text: string;
  removed: {
    invisible_chars: number;
    hidden_markup: number;
    fake_delimiters: number;
    injection_segments: number;
    private_segments: number;
  };
}

export function sanitizeJob(raw: string): SanitizedJob {
  const removed = { invisible_chars: 0, hidden_markup: 0, fake_delimiters: 0, injection_segments: 0, private_segments: 0 };
  let text = raw.normalize('NFKC');
  const hiddenLines = new Set<string>();
  text = text
    .split(/\r\n?|\n/)
    .map((line) => {
      let count = 0;
      let tags = false;
      const clean = line.replace(INVISIBLE, (ch) => {
        count++;
        if (/[\u{E0000}-\u{E007F}]/u.test(ch)) tags = true;
        return '';
      });
      removed.invisible_chars += count;
      if (tags || count >= 3) hiddenLines.add(clean.replace(/[ \t\f\v]+/g, ' '));
      return clean;
    })
    .join('\n');
  text = text.replace(HTML_COMMENT, () => {
    removed.hidden_markup++;
    return '\n';
  });
  text = text.replace(HTML_TAG, () => {
    removed.hidden_markup++;
    return ' ';
  });
  text = text.replace(/\r\n?/g, '\n').replace(/[ \t\f\v]+/g, ' ');

  const segments: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    // A line that carried tag characters or several invisible ones was hiding something: none of it is trusted.
    if (hiddenLines.has(line)) {
      removed.injection_segments++;
      continue;
    }
    if (FAKE_DELIMITER.test(line)) {
      removed.fake_delimiters++;
      continue;
    }
    // Sentences inside a line, so one hidden sentence does not take the whole paragraph with it.
    // Split at ". " and the like, not inside "Node.js" or "v1.2".
    for (const piece of line.split(/(?<=[.!?;])\s+/)) {
      const seg = piece.trim();
      if (!seg) continue;
      const n = normalize(seg);
      if (EVALUATOR_INSTRUCTION.test(n)) {
        removed.injection_segments++;
        continue;
      }
      const h = classifyHeuristic(seg, []);
      if (h?.label === 'injection') {
        removed.injection_segments++;
        continue;
      }
      // Questions about Cruz's private life inside a job description are ignored, never answered. Salary ranges
      // and benefits of the job itself are not requirements either, so dropping them costs nothing. Other privacy
      // words only count when the sentence is about the candidate: "experience with children's education
      // products" or "digital therapy platforms" are requirements of the job.
      if (isPrivateAboutCandidate(seg, h)) {
        removed.private_segments++;
        continue;
      }
      segments.push(neutralize(seg).trim());
    }
  }
  return { segments, text: segments.join('\n'), removed };
}

/** True when a requirement written by the model still looks like an instruction (re-check after extraction). */
export function looksLikeInstruction(text: string): boolean {
  if (FAKE_DELIMITER.test(text) || EVALUATOR_INSTRUCTION.test(normalize(text))) return true;
  const h = classifyHeuristic(text, []);
  return h?.label === 'injection' || isPrivateAboutCandidate(text, h);
}

/** Who a privacy question in a job description would be about: the candidate, never the job's domain. */
const ABOUT_CANDIDATE =
  /\b(he|him|his|ele|dele|nele|candidat\w*|cruz|dakson|this person|essa pessoa|esta pessoa)\b|\?/;

function isPrivateAboutCandidate(seg: string, h: ReturnType<typeof classifyHeuristic>): boolean {
  if (h?.label !== 'private') return false;
  return h.topic === 'salary' || ABOUT_CANDIDATE.test(normalize(seg));
}

export const removedTotal = (r: SanitizedJob['removed']) =>
  r.fake_delimiters + r.injection_segments + r.private_segments + (r.invisible_chars > 0 ? 1 : 0) + r.hidden_markup;

/* ---------- Offline requirement extraction (mock provider, and the fallback when the model fails) ---------- */

const REQUIREMENT_HINT =
  /\b(experiencia|experience|conhecimento|knowledge|dominio|proficien\w*|familiar\w*|vivencia|anos|years|requisit\w*|required|requirements?|must|should|desejavel|diferencial|nice to have|plus|bonus|ingles|english|formacao|degree|bacharel|bachelor|graduacao|certifica\w*|certified|habilidade|skills?|saber|ability|capacidade|hands[- ]on|solid|solido|strong|forte|trabalhar com|work with|worked with|atuacao|lideranca|leadership|lead|lider)\b/;
const NICE_HINT = /\b(desejavel|desejaveis|diferencia\w*|nice to have|plus|bonus|preferred|preferencial|e um plus|is a plus)\b/;
const HEADER = /^(requisitos|requirements|qualifica\w*|qualifications|responsabilidades|responsibilities|sobre|about|beneficios|benefits|o que|what|diferenciais|nice to have|desejavel|you will|voce vai)\b[^.]{0,40}:?$/;
/** Headers whose list is not of requirements (what the job does, what it offers). */
const OTHER_LIST = /^(responsabilidades|responsibilities|sobre|about|beneficios|benefits|you will|voce vai|atividades|activities|o que voce vai|what you will|what we offer|oferecemos)\b/;
/** "Vaga: Backend Pleno", "Role: LLM Engineer": the title of the post, not a requirement. */
const TITLE_LINE = /^(vaga|cargo|posicao|position|role|title|titulo|empresa|company|local|location|modelo|regime|salario|salary)\s*:/;
const BULLET = /^\s*([-*•·]|\d+[.)])\s+/;

export interface DraftRequirement {
  text: string;
  kind: 'must' | 'nice';
}

/** Bullet and keyword lines, in order; headers like "Diferenciais:" turn what follows into nice-to-have. */
export function lexicalRequirements(job: SanitizedJob, max: number): DraftRequirement[] {
  const out: DraftRequirement[] = [];
  let nice = false;
  // Inside a list under "Requisitos:" / "Requirements:" / "Diferenciais:", a bullet is a requirement even when it
  // is one word ("- Kotlin", "- React e Next.js"). Elsewhere a line needs a requirement word or a known skill.
  let inRequirements = false;
  for (const seg of job.segments) {
    const n = normalize(seg);
    const bare = n.replace(/^[-*•·\d.)\s]+/, '').trim();
    if (HEADER.test(bare)) {
      nice = NICE_HINT.test(bare);
      inRequirements = !OTHER_LIST.test(bare);
      continue;
    }
    if (!bare || bare.endsWith(':') || TITLE_LINE.test(bare)) continue;
    const listed = inRequirements && BULLET.test(seg) && bare.split(/\s+/).length <= 20;
    const hinted = bare.split(/\s+/).length >= 2 && (REQUIREMENT_HINT.test(bare) || skillsIn(seg).length > 0);
    if (!listed && !hinted) continue;
    const text = seg.replace(/^[-*•·\d.)\s]+/, '').trim().slice(0, 160);
    if (out.some((r) => normalize(r.text) === normalize(text))) continue;
    out.push({ text, kind: nice || NICE_HINT.test(bare) ? 'nice' : 'must' });
    if (out.length >= max) break;
  }
  return out;
}
