import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

// Cross-encoder rerank, second stage over a small fused candidate pool. RERANK_PROVIDER selects it:
//   none (default)  no rerank; the fused hybrid order is used
//   cohere          COHERE_API_KEY, model COHERE_RERANK_MODEL (default rerank-v3.5)
//   bedrock         AWS credential chain, model BEDROCK_RERANK_MODEL (default cohere.rerank-v3-5:0)

export interface RerankHit {
  index: number; // index into the input documents array
  relevanceScore: number;
}

export function rerankProvider(): "none" | "cohere" | "bedrock" {
  const p = (process.env.RERANK_PROVIDER || "none").trim().toLowerCase();
  if (p !== "none" && p !== "cohere" && p !== "bedrock") throw new Error(`Unknown RERANK_PROVIDER: ${p}`);
  return p;
}

let _client: BedrockRuntimeClient | null = null;

export async function rerank(query: string, documents: string[], topN?: number): Promise<RerankHit[]> {
  if (documents.length === 0) return [];
  const top_n = topN ?? documents.length;
  const provider = rerankProvider();
  if (provider === "none") return documents.slice(0, top_n).map((_, i) => ({ index: i, relevanceScore: 1 / (i + 1) }));

  if (provider === "cohere") {
    const key = process.env.COHERE_API_KEY;
    if (!key) throw new Error("RERANK_PROVIDER=cohere needs COHERE_API_KEY");
    const res = await fetch("https://api.cohere.com/v2/rerank", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.COHERE_RERANK_MODEL || "rerank-v3.5", query, documents, top_n }),
    });
    if (!res.ok) throw new Error(`Cohere rerank ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as { results: { index: number; relevance_score: number }[] };
    return j.results.map((r) => ({ index: r.index, relevanceScore: r.relevance_score }));
  }

  _client ??= new BedrockRuntimeClient({ region: process.env.AWS_REGION, credentials: fromNodeProviderChain() });
  const res = await _client.send(new InvokeModelCommand({
    modelId: process.env.BEDROCK_RERANK_MODEL || "cohere.rerank-v3-5:0",
    body: JSON.stringify({ query, documents, top_n, api_version: 2 }),
    contentType: "application/json", accept: "application/json",
  }));
  const j = JSON.parse(new TextDecoder().decode(res.body)) as { results: { index: number; relevance_score: number }[] };
  return j.results.map((r) => ({ index: r.index, relevanceScore: r.relevance_score }));
}
