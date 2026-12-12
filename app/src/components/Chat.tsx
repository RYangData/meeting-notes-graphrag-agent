"use client";

import { useChat } from "ai/react";
import { useEffect, useRef, useState } from "react";
import type { Conversation } from "./useChats";
import { ToolActivity } from "./ToolActivity";
import { Citations, extractSources, type Source } from "./Citations";
import { MeetingDrawer } from "./MeetingDrawer";
import { ArchFlow } from "./ArchFlow";
import { AssistantMessage } from "./AssistantMessage";
import { splitThinking, citedSourceIds } from "@/lib/answer";

// Examples that work on the bundled synthetic sample (sample_data/meetings).
const EXAMPLES = [
  "What were the action items from the most recent retro?",
  "When is the billing migration cut-over, and did the date change?",
  "How has our relationship with Calder Logistics developed?",
  "Which customers are blocked by per-seat pricing?",
];

export function Chat({
  conversation,
  onPersist,
  architecture = "A",
}: {
  conversation: Conversation;
  onPersist: (id: string, messages: import("ai").Message[]) => void;
  architecture?: "A" | "B" | "C";
}) {
  const { messages, input, handleInputChange, handleSubmit, status, setInput, stop, error, reload } = useChat({
    id: conversation.id, // re-init when the active chat changes
    api: "/api/chat",
    initialMessages: conversation.messages,
    maxSteps: 8,
    body: { architecture },
  });

  // Persist after each settled exchange.
  const idRef = useRef(conversation.id);
  idRef.current = conversation.id;
  useEffect(() => {
    if (status === "ready" && messages.length) onPersist(idRef.current, messages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const bottomRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Source-drawer state: which meeting (and cited snippet) to show on the right.
  const [drawer, setDrawer] = useState<Source | null>(null);

  const busy = status === "submitted" || status === "streaming";

  return (
    <div className="flex h-full flex-col">
      <div className="scroll-thin flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto max-w-3xl space-y-6">
          {messages.length === 0 && (
            <div className="pt-10 text-center">
              <h2 className="text-lg font-medium text-neutral-700">Ask about your meetings</h2>
              <p className="mt-1 text-sm text-neutral-400">Notes and transcripts, hybrid search plus a knowledge graph</p>
              <div className="mx-auto mt-6 grid max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
                {EXAMPLES.map((e) => (
                  <button
                    key={e}
                    onClick={() => setInput(e)}
                    className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-left text-sm text-neutral-600 hover:border-neutral-300 hover:bg-neutral-50"
                  >
                    {e}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, idx) => {
            const sources = m.role === "assistant" ? extractSources(m) : [];
            const isLast = idx === messages.length - 1;
            const showProgress = busy && m.role === "assistant" && isLast;
            // Scope the sources panel to ONLY the meetings cited in the answer,
            // numbered to match the inline markers. Falls back to all retrieved
            // sources if the model cited none (e.g. a no-results turn).
            const answerText = m.role === "assistant" ? splitThinking(m.content).answer : "";
            const citedIds = answerText ? citedSourceIds(answerText, sources) : [];
            const citedSources = citedIds.length
              ? citedIds.map((id) => sources.find((s) => s.meetingId === id)!).filter(Boolean)
              : sources;
            return (
              <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
                <div className={m.role === "user" ? "max-w-[80%]" : "w-full"}>
                  {showProgress && <ArchFlow architecture={architecture} message={m} active />}
                  {m.role === "assistant" && <ToolActivity message={m} />}
                  {m.role === "user" ? (
                    <div className="rounded-2xl bg-neutral-900 px-4 py-2 text-sm whitespace-pre-wrap text-white">
                      {m.content}
                    </div>
                  ) : m.content ? (
                    <AssistantMessage content={m.content} sources={sources} onOpen={setDrawer} />
                  ) : null}
                  {m.role === "assistant" && !busy && (
                    <Citations sources={citedSources} onOpen={setDrawer} />
                  )}
                </div>
              </div>
            );
          })}
          {/* Submitted but the assistant message hasn't streamed in yet. */}
          {status === "submitted" && messages[messages.length - 1]?.role === "user" && (
            <ArchFlow architecture={architecture} active />
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {error && (
        <div className="mx-auto w-full max-w-3xl px-4">
          <div className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <span>Something went wrong reaching the model or search index.</span>
            <button onClick={() => reload()} className="rounded-md border border-red-300 px-2 py-1 text-xs hover:bg-red-100">
              Retry
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="border-t border-neutral-200 bg-white p-3">
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <textarea
            value={input}
            onChange={handleInputChange}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (input.trim() && !busy) handleSubmit();
              }
            }}
            rows={1}
            placeholder="Ask about meetings, people, projects…"
            className="max-h-40 flex-1 resize-none rounded-xl border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-500"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => stop()}
              className="rounded-xl border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="rounded-xl bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
            >
              Send
            </button>
          )}
        </div>
      </form>

      <MeetingDrawer
        meetingId={drawer?.meetingId ?? null}
        highlight={drawer?.snippet}
        onClose={() => setDrawer(null)}
      />
    </div>
  );
}
