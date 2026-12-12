import { generateText } from "ai";
import { fastModel } from "../providers/chat";

/**
 * HyDE, Hypothetical Document Embeddings (Gao et al., 2022). Instead of embedding a short,
 * under-specified query, ask the model for a hypothetical note that would answer it and embed
 * that: it sits closer to real notes in embedding space, which helps vague or thematic queries,
 * at the cost of one generation before retrieval. Runs on the fast model.
 */
const HYDE_SYSTEM = `You write a short hypothetical meeting note that would plausibly answer the user's question, as if excerpted from a team's meeting notes. Write 2-4 sentences of concrete content. Do not hedge and do not say you don't know; write a plausible note. Output only the note text.`;

export async function generateHypothetical(query: string): Promise<string> {
  const { text } = await generateText({ model: fastModel(), system: HYDE_SYSTEM, prompt: query, maxTokens: 1000 });
  // Keep the query's exact terms alongside the expansion (helps the lexical side of hybrid search).
  return `${query}\n\n${text.trim()}`;
}
