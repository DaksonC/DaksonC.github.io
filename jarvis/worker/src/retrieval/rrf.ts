export interface Fused {
  id: string;
  score: number;
  /** 1-based rank of the id in each input list, null when absent. */
  ranks: Array<number | null>;
}

/**
 * Reciprocal Rank Fusion (Cormack et al., 2009): score(d) = sum over lists of 1 / (k + rank(d)).
 * Rank-based, so it fuses cosine similarities and BM25 scores without calibrating them.
 * Ties are broken by best single rank, then by id, so the order is deterministic.
 */
export function reciprocalRankFusion(lists: ReadonlyArray<readonly string[]>, k = 60): Fused[] {
  if (!Number.isFinite(k) || k <= 0) throw new Error('RRF k must be positive');
  const byId = new Map<string, Fused>();
  lists.forEach((list, li) => {
    const seen = new Set<string>();
    list.forEach((id, i) => {
      if (seen.has(id)) return; // a duplicate in the same list counts once, at its best rank
      seen.add(id);
      let entry = byId.get(id);
      if (!entry) {
        entry = { id, score: 0, ranks: lists.map(() => null) };
        byId.set(id, entry);
      }
      entry.ranks[li] = i + 1;
      entry.score += 1 / (k + i + 1);
    });
  });
  const best = (f: Fused) => Math.min(...f.ranks.map((r) => r ?? Infinity));
  return [...byId.values()].sort((a, b) => b.score - a.score || best(a) - best(b) || a.id.localeCompare(b.id));
}
