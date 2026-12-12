import type { CoreMessage } from "ai";

// Rough char->token ratio; good enough to bound the window without a tokenizer.
const CHARS_PER_TOKEN = 4;
const MAX_HISTORY_TOKENS = 12000; // budget for prior turns; tool results dominate otherwise

function approxTokens(m: CoreMessage): number {
  const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
  return Math.ceil(content.length / CHARS_PER_TOKEN);
}

/**
 * Bound conversation history for long-running chats. Tool-call/tool-result
 * messages from earlier turns are the heaviest (full meeting notes), so we drop
 * the OLDEST messages first while always keeping the most recent user turn and
 * never splitting an assistant tool-call from its tool result.
 *
 * Returns the trimmed history plus a flag so the caller can note truncation.
 */
export function trimHistory(messages: CoreMessage[]): { messages: CoreMessage[]; truncated: boolean } {
  // Always keep the trailing user message.
  if (messages.length <= 2) return { messages, truncated: false };

  let total = messages.reduce((s, m) => s + approxTokens(m), 0);
  if (total <= MAX_HISTORY_TOKENS) return { messages, truncated: false };

  const kept = [...messages];
  let truncated = false;
  // drop from the front, but never drop the final user turn
  while (total > MAX_HISTORY_TOKENS && kept.length > 1) {
    const removed = kept.shift()!;
    total -= approxTokens(removed);
    truncated = true;
  }
  // If we orphaned a leading tool result, drop it too (must follow a tool call).
  while (kept.length && kept[0].role === "tool") {
    total -= approxTokens(kept[0]);
    kept.shift();
  }
  return { messages: kept, truncated };
}
