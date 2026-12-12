import { generateText, type CoreMessage, type LanguageModel } from "ai";

/**
 * Orchestrator triage. A cheap classification step that runs before the agent and decides
 * whether retrieval is needed at all. Routing this outside the agent loop makes "don't retrieve
 * when you shouldn't" reliable; a prompt hint alone loses to the model's urge to search.
 *
 * Intents:
 *  - conversational: greetings, thanks, capability or clarifying questions, general knowledge,
 *    or follow-ups answerable from the conversation so far.
 *  - system: questions about how this assistant works (its index, retrieval, tools, data, limits).
 *  - corpus: needs facts, history or themes from the meetings, so run retrieval.
 *
 * Plain text out (one word) rather than a forced tool call, so it works on every model.
 */
export type Intent = "conversational" | "system" | "corpus";
export interface Triage { intent: Intent; reason: string }

const TRIAGE_SYSTEM = `You are the router for a meetings assistant. Classify the user's latest message into exactly one intent, using the conversation for context.

- conversational: greetings, thanks, small talk, "what can you do?", clarifying questions, requests to summarise or rephrase the conversation so far, or general knowledge not specific to these meetings.
- system: questions about how the assistant itself works: its meeting index, embeddings, retrieval pipeline, tools, what data it can see, its limits, or why it behaved a certain way. Phrases like "the meeting index", "your search", "how do you find" are about the assistant.
- corpus: anything that needs content from the meetings: facts, decisions, action items, what someone said, relationship history, themes.

Reply with one word: conversational, system or corpus.`;

export function parseIntent(text: string): Intent | null {
  const m = text.toLowerCase().match(/\b(conversational|system|corpus)\b/);
  return (m?.[1] as Intent) ?? null;
}

export async function triage(
  model: LanguageModel,
  messages: CoreMessage[],
  experimental_telemetry?: { isEnabled: boolean; functionId?: string; metadata?: Record<string, string | number | boolean> },
): Promise<Triage> {
  const { text } = await generateText({ model, system: TRIAGE_SYSTEM, messages, maxTokens: 1000, experimental_telemetry });
  const intent = parseIntent(text);
  // If the classifier answer can't be parsed, default to corpus: retrieval is the safe fallback.
  return intent ? { intent, reason: "classified" } : { intent: "corpus", reason: "unparsed-classifier-output" };
}
