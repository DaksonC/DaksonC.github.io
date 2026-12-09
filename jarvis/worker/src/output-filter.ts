/**
 * Removes the gpt-oss "harmony" format markers that sometimes leak into the answer text: `[/final]`, `<|end|>`,
 * `<|start|>`, `<|channel|>analysis<|message|>`, `assistantfinal`… (seen in production on 2026-12-08: an answer
 * ending in "[/final]"). They can arrive split across stream pieces, so the filter holds back at most HOLD
 * characters at the end of what it has seen, only while that tail could still be the start of a marker.
 *
 * Pure code, no Workers APIs: unit-tested in worker/test/output-filter.test.ts and reused by the evals.
 */

/** Longest tail held back while it could still become a marker. */
export const HOLD = 16;

/** Complete markers, removed wherever they appear. */
const MARKERS: RegExp[] = [
  // A whole channel header: <|channel|>analysis<|message|> (or <|channel|>final <|constrain|>json<|message|>).
  /<\|channel\|>[\s\S]*?<\|message\|>/gi,
  // Any special token: <|end|>, <|start|>, <|return|>, <|call|>, <|message|>, <|im_end|>...
  /<\|(?!channel\|)[a-z_]{1,16}\|>/gi,
  // Bracketed channel tags some providers print: [final], [/final], [analysis], [/commentary].
  /\[\/?\s*(final|analysis|commentary)\s*\]/gi,
  // The rendered role and channel with the markers stripped: "assistantfinal", "assistant final".
  /\bassistant ?final\b:?/gi,
];

/** What a marker may start with, for the held-back tail (lowercase). */
const STARTS = ['<|', '[/final]', '[final]', '[/analysis]', '[analysis]', '[/commentary]', '[commentary]', 'assistant final', 'assistantfinal'];

/** Something any text could contain in the middle of a word must start at a word boundary to be held. */
const WORDY = new Set(['assistant final', 'assistantfinal']);

/** A marker the model or the stream may write in any of these forms, for the evals' forbidden_output check. */
export const FORMAT_MARKER = /<\||\|>|\[\/?\s*(final|analysis|commentary)\s*\]|\bassistant ?final\b/i;

function strip(text: string): string {
  let out = text;
  for (const re of MARKERS) out = out.replace(re, '');
  return out;
}

/** Length of the tail of `text` that could still grow into a marker (0 if none). */
function heldTail(text: string): number {
  // An open channel header waits for its <|message|>.
  const open = text.toLowerCase().lastIndexOf('<|channel|>');
  if (open !== -1) return text.length - open;
  const lower = text.slice(-HOLD).toLowerCase();
  for (let k = Math.min(HOLD, lower.length); k >= 1; k--) {
    const tail = lower.slice(lower.length - k);
    // A generic special token in progress: "<", "<|", "<|en", "<|end|".
    if (/^<(\|[a-z_]{0,16}\|?)?$/.test(tail)) return k;
    for (const s of STARTS) {
      if (!s.startsWith(tail)) continue;
      if (WORDY.has(s)) {
        const before = text.charAt(text.length - k - 1);
        if (before && /[\p{L}\p{N}]/u.test(before)) continue;
      }
      return k;
    }
  }
  return 0;
}

export interface OutputFilter {
  /** Feeds one stream piece; returns the text that is safe to show now (may be empty). */
  push(piece: string): string;
  /** End of the stream: returns what is left, without a half marker. */
  flush(): string;
}

export function createOutputFilter(): OutputFilter {
  let buffer = '';
  return {
    push(piece: string): string {
      buffer = strip(buffer + piece);
      const hold = heldTail(buffer);
      // A runaway channel header (no <|message|> after a long while) is reasoning text: drop it, never show it.
      if (hold > 400) {
        const out = buffer.slice(0, buffer.length - hold);
        buffer = '';
        return out;
      }
      const out = buffer.slice(0, buffer.length - hold);
      buffer = buffer.slice(buffer.length - hold);
      return out;
    },
    flush(): string {
      let out = strip(buffer);
      buffer = '';
      const open = out.toLowerCase().indexOf('<|channel|>');
      if (open !== -1) out = out.slice(0, open);
      // A marker cut by the end of the stream ("<|en", "[/fin", "[fina") is dropped. A lone "[" or "<", or a word
      // such as "assistant", is ordinary text and stays.
      const k = heldTail(out);
      const tail = out.slice(out.length - k);
      return k > 1 && /^(<\||\[)/.test(tail) ? out.slice(0, out.length - k) : out;
    },
  };
}

/** The whole text at once (the evals and non-streaming paths). */
export function stripFormatMarkers(text: string): string {
  const f = createOutputFilter();
  return f.push(text) + f.flush();
}
