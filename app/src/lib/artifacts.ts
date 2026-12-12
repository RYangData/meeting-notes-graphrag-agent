import { existsSync } from "node:fs";
import { resolve } from "node:path";

// Resolve the artifacts directory robustly across dev (../artifacts) and the
// Vercel bundle (./artifacts, included via vercel.json includeFiles).
let _dir: string | null = null;
export function artifactsDir(): string {
  if (_dir) return _dir;
  const candidates = [
    process.env.ARTIFACTS_DIR,
    resolve(process.cwd(), "artifacts"),
    resolve(process.cwd(), "../artifacts"),
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (existsSync(resolve(c, "graph.json")) || existsSync(resolve(c, "index.json"))) {
      _dir = c;
      return c;
    }
  }
  _dir = candidates[1];
  return _dir;
}
