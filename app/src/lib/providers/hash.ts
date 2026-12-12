import { tokenize } from "../retrieval/bm25";

// TypeScript twin of meetgraph/text.py:hash_embed. Deterministic feature hashing of unigrams and
// bigrams, so the sample data and tests run with no API key. Lexical, not semantic.
// tests/fixtures/hash_embed.json pins both implementations to the same output.

export const HASH_DIM = 512;

export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function hashEmbed(text: string, dim = HASH_DIM): number[] {
  const toks = tokenize(text);
  const feats = new Map<string, number>();
  for (const t of toks) feats.set(`w:${t}`, (feats.get(`w:${t}`) ?? 0) + 1);
  for (let i = 0; i + 1 < toks.length; i++) {
    const k = `b:${toks[i]}_${toks[i + 1]}`;
    feats.set(k, (feats.get(k) ?? 0) + 1);
  }
  const vec = new Array<number>(dim).fill(0);
  // Sorted iteration matches the Python implementation's summation order exactly.
  for (const f of [...feats.keys()].sort()) {
    const h = fnv1a32(f);
    const sign = (h >>> 16) & 1 ? -1 : 1;
    vec[h % dim] += sign * (1 + Math.log(feats.get(f)!));
  }
  const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
  return norm ? vec.map((x) => x / norm) : vec;
}
