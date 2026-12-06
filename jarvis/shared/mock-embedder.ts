import { normalize } from './text.js';

/**
 * Deterministic, offline stand-in for bge-m3, used only in local development and offline evals when there is
 * no access to Workers AI. Feature hashing of words and character trigrams into a fixed-size vector, L2 normalized.
 * It is a lexical model, not a semantic one: never use it in production.
 */
export function mockEmbed(text: string, dimensions = 1024): number[] {
  const v = new Float64Array(dimensions);
  const norm = normalize(text);
  const words = norm.match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const w of words) {
    add(v, `w:${w}`, 1);
    const padded = ` ${w} `;
    for (let i = 0; i + 3 <= padded.length; i++) add(v, `t:${padded.slice(i, i + 3)}`, 0.5);
  }
  let sum = 0;
  for (const x of v) sum += x * x;
  const len = Math.sqrt(sum) || 1;
  return Array.from(v, (x) => x / len);
}

function add(v: Float64Array, feature: string, weight: number): void {
  const h = fnv1a(feature);
  const sign = h & 1 ? 1 : -1;
  const idx = (h >>> 1) % v.length;
  v[idx] = (v[idx] ?? 0) + sign * weight;
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
