import type { Chunk, Meeting } from "../data/types";
import { BM25 } from "./bm25";
import { reciprocalRankFusion } from "./fusion";
import { rerank, rerankProvider } from "../providers/rerank";
import { cosine } from "./vector";
import { RETRIEVAL } from "./config";

/**
 * Hybrid retriever for the serving path.
 * Pipeline: dense kNN (top-3 chunk mean per meeting) ∪ BM25 → Reciprocal Rank Fusion
 * → optional cross-encoder rerank of the top-C. The Python twin used by the eval
 * harness is meetgraph/retrieval.py:Retriever.
 *
 * The embedding of the query is supplied by the caller (so HyDE expansion can be
 * applied upstream by the agent), keeping this class embedding-model-agnostic.
 */
export interface HybridHit {
  meetingId: string;
  /** fused (and possibly rerank) score, higher = better */
  score: number;
  /** which retrievers contributed (for transparency/debugging) */
  via: string[];
}

export class HybridRetriever {
  private chunks: Chunk[];
  private dim: number;
  private flat: Float32Array;
  private bm25: BM25;
  private byMeeting: Map<string, Meeting>;

  constructor(args: { chunks: Chunk[]; embeddings: Float32Array; dim: number; meetings: Meeting[] }) {
    this.chunks = args.chunks;
    this.flat = args.embeddings;
    this.dim = args.dim;
    this.bm25 = new BM25(args.chunks);
    this.byMeeting = new Map(args.meetings.map((m) => [m.id, m]));
  }

  /** Dense: rank meetings by the MEAN of their top-3 chunk cosines, return
   *  top-`pool` meeting ids. Top-k mean pooling (vs best-chunk max) is more
   *  robust once transcripts are indexed — a meeting with relevance spread
   *  across passages isn't beaten by one lucky high-similarity chunk, and one
   *  stray transcript chunk can't flood the ranking. */
  private denseMeetings(qv: number[], pool: number): string[] {
    const perMeeting = new Map<string, number[]>();
    for (let i = 0; i < this.chunks.length; i++) {
      const s = cosine(qv, this.flat, 0, i * this.dim, this.dim);
      const m = this.chunks[i].meetingId;
      const arr = perMeeting.get(m);
      if (arr) arr.push(s);
      else perMeeting.set(m, [s]);
    }
    const scored = [...perMeeting.entries()].map(([id, ss]) => {
      const top = ss.sort((a, b) => b - a).slice(0, 3);
      return [id, top.reduce((a, b) => a + b, 0) / top.length] as const;
    });
    return scored.sort((a, b) => b[1] - a[1]).slice(0, pool).map(([id]) => id);
  }

  /** BM25: top chunks deduped to meetings. */
  private lexicalMeetings(query: string, pool: number): string[] {
    const hits = this.bm25.search(query, pool * 3);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const { index } of hits) {
      const m = this.chunks[index].meetingId;
      if (!seen.has(m)) { seen.add(m); out.push(m); }
      if (out.length >= pool) break;
    }
    return out;
  }

  /**
   * Full hybrid retrieve. `queryVec` is the (already embedded) query/HyDE vector;
   * `queryText` drives BM25 + rerank. `rerankEnabled` lets the agent skip the
   * cross-encoder hop for latency-sensitive calls.
   */
  async retrieve(
    queryVec: number[],
    queryText: string,
    opts?: { limit?: number; rerank?: boolean },
  ): Promise<HybridHit[]> {
    const limit = opts?.limit ?? RETRIEVAL.defaultLimit;
    const pool = RETRIEVAL.poolSize;

    const dense = this.denseMeetings(queryVec, pool);
    const lexical = this.lexicalMeetings(queryText, pool);
    const fused = reciprocalRankFusion([{ ids: dense }, { ids: lexical }], RETRIEVAL.rrfK);

    const denseSet = new Set(dense);
    const lexSet = new Set(lexical);
    const tag = (id: string) => [denseSet.has(id) && "dense", lexSet.has(id) && "bm25"].filter(Boolean) as string[];

    const doRerank = rerankProvider() !== "none" && (opts?.rerank ?? true) && RETRIEVAL.rerankTopC > 0 && fused.length > 1;
    if (!doRerank) {
      return fused.slice(0, limit).map((f) => ({ meetingId: f.id, score: f.score, via: tag(f.id) }));
    }

    // Cross-encoder rerank of the top-C fused candidates (document = title+notes).
    const cand = fused.slice(0, RETRIEVAL.rerankTopC);
    const docs = cand.map((c) => {
      const m = this.byMeeting.get(c.id);
      return `${m?.title ?? ""}\n${m?.notes ?? ""}`.slice(0, 4000);
    });
    try {
      const ranked = await rerank(queryText, docs, cand.length);
      return ranked
        .filter((r) => r.index >= 0 && r.index < cand.length) // guard malformed indices
        .slice(0, limit)
        .map((r) => ({
          meetingId: cand[r.index].id,
          score: r.relevanceScore,
          via: [...tag(cand[r.index].id), "rerank"],
        }));
    } catch {
      // Rerank hop failed (throttle/error) — degrade gracefully to the fused
      // ordering rather than failing the whole search.
      return fused.slice(0, limit).map((f) => ({ meetingId: f.id, score: f.score, via: tag(f.id) }));
    }
  }
}
