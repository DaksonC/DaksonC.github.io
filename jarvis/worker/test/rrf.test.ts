import { describe, expect, it } from 'vitest';
import { reciprocalRankFusion } from '../src/retrieval/rrf.js';

describe('reciprocalRankFusion', () => {
  it('sums 1/(k+rank) across lists', () => {
    const fused = reciprocalRankFusion([['a', 'b'], ['b', 'c']], 60);
    const b = fused.find((f) => f.id === 'b')!;
    expect(b.score).toBeCloseTo(1 / 62 + 1 / 61, 10);
    expect(b.ranks).toEqual([2, 1]);
    expect(fused[0]!.id).toBe('b');
  });

  it('rewards agreement between retrievers over a single first place', () => {
    const fused = reciprocalRankFusion([['x', 'shared'], ['y', 'shared']], 60);
    expect(fused[0]!.id).toBe('shared');
  });

  it('keeps items found by only one retriever, with null rank in the other', () => {
    const fused = reciprocalRankFusion([['a'], []], 60);
    expect(fused).toEqual([{ id: 'a', score: 1 / 61, ranks: [1, null] }]);
  });

  it('breaks ties deterministically (best rank, then id)', () => {
    const fused = reciprocalRankFusion([['a', 'b'], ['b', 'a']], 60);
    expect(fused.map((f) => f.id)).toEqual(['a', 'b']);
    const again = reciprocalRankFusion([['b', 'a'], ['a', 'b']], 60);
    expect(again.map((f) => f.id)).toEqual(['a', 'b']);
  });

  it('counts duplicates in one list once, at the best rank', () => {
    const fused = reciprocalRankFusion([['a', 'a', 'b']], 60);
    expect(fused.find((f) => f.id === 'a')!.score).toBeCloseTo(1 / 61, 10);
    expect(fused.find((f) => f.id === 'b')!.ranks).toEqual([3]);
  });

  it('handles empty input and rejects a bad k', () => {
    expect(reciprocalRankFusion([[], []])).toEqual([]);
    expect(() => reciprocalRankFusion([['a']], 0)).toThrow();
  });
});
