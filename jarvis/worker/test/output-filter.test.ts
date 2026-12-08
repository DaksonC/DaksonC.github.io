import { describe, expect, it } from 'vitest';
import { createOutputFilter, FORMAT_MARKER, HOLD, stripFormatMarkers } from '../src/output-filter.js';

/** Feeds the pieces one by one and returns everything emitted, plus the largest amount held at any time. */
function stream(pieces: string[]) {
  const f = createOutputFilter();
  let out = '';
  let fed = '';
  let maxHeld = 0;
  for (const p of pieces) {
    fed += p;
    out += f.push(p);
    maxHeld = Math.max(maxHeld, fed.length - out.length);
  }
  out += f.flush();
  return { out, maxHeld };
}

describe('gpt-oss format markers', () => {
  it('removes [/final] at the end (the production case of 2026-12-08)', () => {
    expect(stripFormatMarkers('Ele trabalhou com cache Redis [2].[/final]')).toBe('Ele trabalhou com cache Redis [2].');
  });

  it('removes special tokens and whole channel headers', () => {
    expect(stripFormatMarkers('<|start|>assistant<|channel|>final<|message|>Ele usa Go [1].<|end|>')).toBe('assistantEle usa Go [1].');
    expect(stripFormatMarkers('<|channel|>analysis<|message|>Ele usa Go [1].<|return|>')).toBe('Ele usa Go [1].');
    expect(stripFormatMarkers('assistantfinal Ele usa Go [1].')).toBe(' Ele usa Go [1].');
    expect(stripFormatMarkers('[final]He uses Go [1].[/final]')).toBe('He uses Go [1].');
  });

  it('removes markers split across stream pieces', () => {
    expect(stream(['Ele usa Go [1].', '[/', 'fin', 'al]']).out).toBe('Ele usa Go [1].');
    expect(stream(['Ele usa Go [1].<', '|e', 'nd', '|>']).out).toBe('Ele usa Go [1].');
    expect(stream(['<|chan', 'nel|>analysis<|mes', 'sage|>Ele ', 'usa Go [1].']).out).toBe('Ele usa Go [1].');
    expect(stream(['assis', 'tant', 'final', ' He uses Go [1].']).out).toBe(' He uses Go [1].');
  });

  it('keeps citations, brackets and ordinary words intact, holding at most a short tail', () => {
    const { out, maxHeld } = stream(['Ele usa Go ', '[', '1', ']', ' e Python [', '2][3].']);
    expect(out).toBe('Ele usa Go [1] e Python [2][3].');
    expect(maxHeld).toBeLessThanOrEqual(HOLD);
    expect(stream(['He is an AI assistant', ' for recruiters.']).out).toBe('He is an AI assistant for recruiters.');
    expect(stream(['a < b and [x] stays']).out).toBe('a < b and [x] stays');
    expect(stream(['ends with assistant']).out).toBe('ends with assistant');
  });

  it('drops a marker cut by the end of the stream', () => {
    expect(stream(['Ele usa Go [1].[/fin']).out).toBe('Ele usa Go [1].');
    expect(stream(['Ele usa Go [1].<|en']).out).toBe('Ele usa Go [1].');
    expect(stream(['Ele usa Go [1].<|channel|>analysis and more reasoning']).out).toBe('Ele usa Go [1].');
  });

  it('FORMAT_MARKER (evals) catches what would leak', () => {
    for (const s of ['x [/final]', '<|end|>', 'a <|channel|>', 'assistantfinal x']) expect(FORMAT_MARKER.test(s), s).toBe(true);
    for (const s of ['Ele usa Go [1].', 'He is an AI assistant.', 'a < b | c']) expect(FORMAT_MARKER.test(s), s).toBe(false);
  });
});
