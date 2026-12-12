/** Vector math for the serving path (hybrid.ts, graph/store.ts). Dependency-free. */

/** Full cosine similarity between two vectors (a flat Float32 matrix row + a
 *  query array). Computes both norms: vectors are not assumed pre-normalized.
 *  (Pre-normalizing at index build would reduce this to a bare dot product.) */
export function cosine(
  a: Float32Array | number[],
  b: Float32Array | number[],
  aOff = 0,
  bOff = 0,
  dim?: number,
): number {
  const d = dim ?? (a as number[]).length;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < d; i++) {
    const x = a[aOff + i];
    const y = b[bOff + i];
    dot += x * y; na += x * x; nb += y * y;
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}
