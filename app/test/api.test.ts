// Route handlers called directly (no server, no model calls) against artifacts built from the
// sample data. Build them first: python -m meetgraph.build --input sample_data/meetings --out artifacts --no-extract
import { describe, expect, it, beforeAll } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const ART = resolve(__dirname, "../../artifacts");
const built = existsSync(resolve(ART, "index.json"));

describe.skipIf(!built)("API routes on the sample artifacts", () => {
  beforeAll(() => { process.env.ARTIFACTS_DIR = ART; });

  it("/api/corpus summarises the meetings", async () => {
    const { GET } = await import("@/app/api/corpus/route");
    const body = await GET().json();
    expect(body.stats.meetings).toBe(15);
    expect(body.stats.hubs).toEqual(["Fernhill"]);
    expect(body.stats.topOrganizations.map((o: { label: string }) => o.label)).toContain("Calder Logistics");
  });

  it("/api/graph returns nodes and the schema", async () => {
    const { GET } = await import("@/app/api/graph/route");
    const body = await GET(new Request("http://local/api/graph")).json();
    expect(body.schema.anchorTypes).toEqual(["Person", "Organization"]);
    expect(body.nodes.length).toBeGreaterThan(0);
  });

  it("keyword and semantic search find the right meeting with hash embeddings", async () => {
    const { keywordSearch, semanticSearch } = await import("@/lib/retrieval/search");
    expect(keywordSearch("credit notes")[0].meetingId).toBe("2026-02-02-platform-planning");
    const hits = await semanticSearch("CSV export outage root cause", { limit: 3 });
    expect(hits.map((h) => h.meetingId)).toContain("2026-01-15-incident-review");
  });

  it("graph_retrieve lists an organisation's meetings in date order", async () => {
    const { graphRetrieve } = await import("@/lib/graph/retrieve");
    const r = await graphRetrieve({ entity: "Ostrava Health" });
    expect(r.meetings.map((m) => m.meetingId)).toEqual(["2026-01-27-ostrava-qbr", "2026-03-10-ostrava-renewal"]);
  });
});

describe("/api/chat without credentials", () => {
  it("fails fast with a clear message and makes no model call", async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.LLM_PROVIDER;
    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(new Request("http://local/api/chat", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/);
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  });
});
