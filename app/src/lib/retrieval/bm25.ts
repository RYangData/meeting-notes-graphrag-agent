import type { Chunk } from "../data/types";

/**
 * Lightweight in-memory BM25 over chunks. Lexical retrieval complements dense
 * search on exact names, acronyms, product codenames, and quoted phrases — the
 * cases where embeddings blur surface form. No external dependency: ten thousand
 * chunks index and score in milliseconds.
 *
 * BM25 params: k1=1.5 (term-frequency saturation), b=0.75 (length normalization),
 * the standard defaults. The Python twin is meetgraph/retrieval.py:BM25.
 */
const K1 = 1.5;
const B = 0.75;

const STOPWORDS = new Set(
  "the a an and or of to in is are was were be been being on for with as at by from this that these those it its his her their our your my we you they i he she them us".split(
    " ",
  ),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export class BM25 {
  private chunks: Chunk[];
  private docTokens: string[][];
  private df = new Map<string, number>();
  private idf = new Map<string, number>();
  private docLen: number[];
  private avgLen = 0;

  constructor(chunks: Chunk[]) {
    this.chunks = chunks;
    this.docTokens = chunks.map((c) => tokenize(c.text));
    this.docLen = this.docTokens.map((t) => t.length);
    this.avgLen = this.docLen.reduce((a, b) => a + b, 0) / (this.docLen.length || 1);

    for (const toks of this.docTokens) {
      for (const t of new Set(toks)) this.df.set(t, (this.df.get(t) || 0) + 1);
    }
    const N = chunks.length;
    for (const [t, df] of this.df) {
      // BM25 idf with +0.5 smoothing
      this.idf.set(t, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
    }
  }

  /** Score every chunk for the query, return top-n {chunkIndex, score}. */
  search(query: string, n: number): { index: number; score: number }[] {
    const qTokens = [...new Set(tokenize(query))];
    const scores: { index: number; score: number }[] = [];
    for (let i = 0; i < this.chunks.length; i++) {
      const toks = this.docTokens[i];
      if (toks.length === 0) continue;
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      let s = 0;
      for (const qt of qTokens) {
        const f = tf.get(qt);
        if (!f) continue;
        const idf = this.idf.get(qt) || 0;
        s += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * this.docLen[i]) / this.avgLen)));
      }
      if (s > 0) scores.push({ index: i, score: s });
    }
    scores.sort((a, b) => b.score - a.score);
    return scores.slice(0, n);
  }
}
