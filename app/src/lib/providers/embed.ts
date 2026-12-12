import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import type { EmbeddingSpec } from "../data/types";
import { hashEmbed } from "./hash";

// Query embedding. The provider and model come from the index (index.json "embedding"), not from
// the environment, so queries are always embedded the same way as the chunks they are compared to.
// Credentials come from the environment: COHERE_API_KEY for cohere, the AWS chain for bedrock.

let _bedrock: BedrockRuntimeClient | null = null;
const bedrock = () =>
  (_bedrock ??= new BedrockRuntimeClient({ region: process.env.AWS_REGION, credentials: fromNodeProviderChain() }));

async function withRetry<T>(fn: () => Promise<T>, tries = Number(process.env.EMBED_MAX_RETRIES) || 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const s = `${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? ""}`;
      if (!/throttl|rate|timeout|too many|429|500|503/i.test(s)) throw e;
      await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    }
  }
  throw last;
}

export async function embedQuery(spec: EmbeddingSpec, text: string): Promise<number[]> {
  if (spec.provider === "hash") return hashEmbed(text, spec.dim);

  if (spec.provider === "cohere") {
    const key = process.env.COHERE_API_KEY;
    if (!key) throw new Error("This index was embedded with Cohere: set COHERE_API_KEY");
    return withRetry(async () => {
      const res = await fetch("https://api.cohere.com/v2/embed", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: spec.model, texts: [text.slice(0, 40000)], input_type: "search_query",
          embedding_types: ["float"], output_dimension: spec.dim,
        }),
      });
      if (!res.ok) throw new Error(`Cohere embed ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return ((await res.json()) as { embeddings: { float: number[][] } }).embeddings.float[0];
    });
  }

  // bedrock: Titan (one text per call) or Cohere on Bedrock (batch API with input_type)
  const titan = spec.model.includes("titan");
  const body = titan
    ? { inputText: text.slice(0, 30000), dimensions: spec.dim, normalize: true }
    : { texts: [text.slice(0, 40000)], input_type: "search_query", embedding_types: ["float"], output_dimension: spec.dim };
  return withRetry(async () => {
    const res = await bedrock().send(new InvokeModelCommand({
      modelId: spec.model, body: JSON.stringify(body), contentType: "application/json", accept: "application/json",
    }));
    const j = JSON.parse(new TextDecoder().decode(res.body));
    if (titan) return j.embedding as number[];
    return (Array.isArray(j.embeddings) ? j.embeddings[0] : j.embeddings.float[0]) as number[];
  });
}
