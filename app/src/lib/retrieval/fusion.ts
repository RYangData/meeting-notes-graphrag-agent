/**
 * Reciprocal Rank Fusion (Cormack et al., 2009). Combines multiple ranked lists
 * into one by summing 1/(k + rank) contributions. Rank-based (not score-based)
 * so it needs no score normalization between dense cosine and BM25 — a key
 * reason RRF is the robust default for hybrid search.
 *
 * k dampens the influence of top ranks; k=60 is the canonical value.
 */
export const RRF_K = 60;

export interface RankedList {
  /** item ids in rank order (best first) */
  ids: string[];
  /** optional weight for this list (default 1) */
  weight?: number;
}

export function reciprocalRankFusion(lists: RankedList[], k = RRF_K): { id: string; score: number }[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    const w = list.weight ?? 1;
    list.ids.forEach((id, rank) => {
      scores.set(id, (scores.get(id) || 0) + (w * 1) / (k + rank + 1));
    });
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id, score]) => ({ id, score }));
}
