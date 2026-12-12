"use client";

import type { Message } from "ai";

const TOOL_LABELS: Record<string, string> = {
  semantic_search: "Semantic search",
  keyword_search: "Keyword search",
  find_entity: "Resolving entity",
  graph_lookup: "Graph lookup",
  get_meeting: "Reading meeting",
};

/** Renders the tool invocations attached to an assistant message as compact
 *  chips, so the user can see what the agent retrieved (its "sources"). */
export function ToolActivity({ message }: { message: Message }) {
  const parts = message.toolInvocations ?? [];
  if (parts.length === 0) return null;

  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {parts.map((t, i) => {
        const label = TOOL_LABELS[t.toolName] ?? t.toolName;
        const arg =
          (t.args as Record<string, unknown>)?.query ??
          (t.args as Record<string, unknown>)?.name ??
          (t.args as Record<string, unknown>)?.entityId ??
          (t.args as Record<string, unknown>)?.meetingId ??
          "";
        const count =
          t.state === "result" && t.result
            ? ((t.result as { results?: unknown[]; meetings?: unknown[] }).results?.length ??
              (t.result as { meetings?: unknown[] }).meetings?.length)
            : undefined;
        return (
          <span
            key={`${t.toolCallId}-${i}`}
            className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-600"
            title={String(arg)}
          >
            <span className={t.state === "result" ? "text-emerald-600" : "text-amber-500"}>●</span>
            {label}
            {arg ? <span className="max-w-[160px] truncate text-neutral-400">· {String(arg)}</span> : null}
            {count !== undefined ? <span className="text-neutral-400">({count})</span> : null}
          </span>
        );
      })}
    </div>
  );
}
