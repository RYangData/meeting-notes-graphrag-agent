import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BM25, tokenize } from "@/lib/retrieval/bm25";
import { reciprocalRankFusion } from "@/lib/retrieval/fusion";
import { cosine } from "@/lib/retrieval/vector";
import { HybridRetriever } from "@/lib/retrieval/hybrid";
import { fnv1a32, hashEmbed } from "@/lib/providers/hash";
import type { Chunk, Meeting } from "@/lib/data/types";

const fixture = JSON.parse(readFileSync(resolve(__dirname, "../../tests/fixtures/hash_embed.json"), "utf8"));

describe("hash embedder matches the Python implementation", () => {
  it("fnv1a32", () => {
    for (const [s, h] of Object.entries(fixture.fnv1a32)) expect(fnv1a32(s)).toBe(h);
  });
  it("vectors", () => {
    for (const c of fixture.cases) {
      expect(tokenize(c.text)).toEqual(c.tokens);
      const v = hashEmbed(c.text, fixture.dim);
      const nz = Object.fromEntries(v.flatMap((x, i) => (x !== 0 ? [[String(i), x]] : [])));
      expect(Object.keys(nz).sort()).toEqual(Object.keys(c.nonzero).sort());
      for (const [k, x] of Object.entries(c.nonzero)) expect(nz[k]).toBeCloseTo(x as number, 8);
    }
  });
});

const chunk = (id: string, meetingId: string, text: string): Chunk => ({ id, meetingId, kind: "notes", ord: 0, text });
const meeting = (id: string, notes: string): Meeting => ({ id, title: id, date: "2026-01-01", attendees: [], organizations: [], tags: [], notes });

describe("BM25", () => {
  it("ranks the matching chunk first and skips non-matches", () => {
    const bm = new BM25([chunk("a", "m1", "the export job failed"), chunk("b", "m2", "pricing for schools"), chunk("c", "m3", "export export pagination")]);
    const hits = bm.search("export pagination", 3);
    expect(hits[0].index).toBe(2);
    expect(hits.map((h) => h.index).sort()).toEqual([0, 2]);
    expect(bm.search("nothing matches", 3)).toEqual([]);
  });
});

describe("Reciprocal Rank Fusion", () => {
  it("sums 1/(k+rank+1) across lists", () => {
    const fused = reciprocalRankFusion([{ ids: ["a", "b", "c"] }, { ids: ["b", "a", "d"] }], 60);
    const score = Object.fromEntries(fused.map((f) => [f.id, f.score]));
    expect(score.c).toBeCloseTo(1 / 63, 12);
    expect(score.a).toBeCloseTo(1 / 61 + 1 / 62, 12);
    expect(fused.slice(0, 2).map((f) => f.id).sort()).toEqual(["a", "b"]);
  });
});

describe("cosine", () => {
  it("works on matrix rows and zero vectors", () => {
    const flat = new Float32Array([1, 0, 0, 0, 0, 2]);
    expect(cosine([1, 0], flat, 0, 0, 2)).toBeCloseTo(1);
    expect(cosine([1, 0], flat, 0, 2, 2)).toBe(0);
    expect(cosine([1, 0], flat, 0, 4, 2)).toBeCloseTo(0);
  });
});

describe("HybridRetriever (hash embeddings, no rerank)", () => {
  it("finds the right meeting from either retriever", async () => {
    const texts = { m1: "billing migration cut-over moved to April", m2: "team lunch menu for friday", m3: "csv export outage root cause" };
    const chunks = Object.entries(texts).map(([m, t]) => chunk(`${m}::notes::0`, m, t));
    const flat = new Float32Array(chunks.flatMap((c) => hashEmbed(c.text)));
    const r = new HybridRetriever({ chunks, embeddings: flat, dim: 512, meetings: Object.entries(texts).map(([m, t]) => meeting(m, t)) });
    const hits = await r.retrieve(hashEmbed("when is the billing cut-over"), "when is the billing cut-over", { limit: 2 });
    expect(hits[0].meetingId).toBe("m1");
    expect(hits[0].via).toContain("bm25");
  });
});
