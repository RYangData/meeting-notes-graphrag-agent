/**
 * Retrieval configuration for the serving path, overridable by environment variables.
 * The eval harness (eval/run_retrieval.py) reads the same variables, so a setting you
 * tune there maps to exactly one place here.
 */
export interface RetrievalConfig {
  /** Reciprocal Rank Fusion constant */
  rrfK: number;
  /** candidate meetings pulled from each first-stage retriever before fusion */
  poolSize: number;
  /** rerank the top-C fused candidates with the cross-encoder (only when RERANK_PROVIDER is set) */
  rerankTopC: number;
  /** default number of meeting hits returned to the agent */
  defaultLimit: number;
}

export const RETRIEVAL: RetrievalConfig = {
  // k=60 is the canonical RRF constant (Cormack et al., 2009).
  rrfK: Number(process.env.RRF_K || 60),
  poolSize: Number(process.env.POOL_SIZE || 50),
  rerankTopC: Number(process.env.RERANK_TOP_C || 40),
  defaultLimit: 8,
};
