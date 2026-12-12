import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { createAnthropic } from "@ai-sdk/anthropic";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import type { LanguageModel } from "ai";

// Chat model seam. LLM_PROVIDER selects the provider:
//   anthropic (default)  ANTHROPIC_API_KEY; models ANTHROPIC_MODEL / ANTHROPIC_FAST_MODEL
//   bedrock              standard AWS credential chain (AWS_PROFILE, AWS_REGION, env keys or a role);
//                        models BEDROCK_CHAT_MODEL / BEDROCK_FAST_MODEL (Bedrock model or inference-profile ids)
// The "fast" model handles triage and HyDE; the main model answers and plans.
// The Python indexer and eval harness read the same variables (meetgraph/providers.py).

export type LlmProvider = "anthropic" | "bedrock";

export function llmProvider(): LlmProvider {
  const p = (process.env.LLM_PROVIDER || "anthropic").trim().toLowerCase();
  if (p !== "anthropic" && p !== "bedrock") throw new Error(`Unknown LLM_PROVIDER: ${p}`);
  return p;
}

function required(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set (see .env.example)`);
  return v;
}

export function modelId(fast = false): string {
  if (llmProvider() === "bedrock") return required(fast ? "BEDROCK_FAST_MODEL" : "BEDROCK_CHAT_MODEL");
  return fast
    ? process.env.ANTHROPIC_FAST_MODEL || "claude-haiku-5-5"
    : process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
}

let _anthropic: ReturnType<typeof createAnthropic> | null = null;
let _bedrock: ReturnType<typeof createAmazonBedrock> | null = null;

function model(fast: boolean): LanguageModel {
  if (llmProvider() === "bedrock") {
    _bedrock ??= createAmazonBedrock({ region: process.env.AWS_REGION, credentialProvider: fromNodeProviderChain() });
    return _bedrock(modelId(fast));
  }
  _anthropic ??= createAnthropic(); // reads ANTHROPIC_API_KEY
  return _anthropic(modelId(fast));
}

/** Main answer and architecture-C planner model. */
export const chatModel = (): LanguageModel => model(false);

/** Triage and HyDE model. */
export const fastModel = (): LanguageModel => model(true);

/** True when the selected provider has credentials configured (used for a clear error message). */
export function chatConfigured(): boolean {
  if (llmProvider() === "anthropic") return Boolean(process.env.ANTHROPIC_API_KEY);
  return Boolean(process.env.BEDROCK_CHAT_MODEL && process.env.BEDROCK_FAST_MODEL);
}
