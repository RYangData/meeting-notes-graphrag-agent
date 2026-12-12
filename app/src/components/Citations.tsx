"use client";

// Collects the meetings an assistant turn actually retrieved (from its tool
// results) and renders them as a collapsible "Context used" panel of clickable
// source cards. Clicking one opens the MeetingDrawer with the cited snippet.

import { useState } from "react";
import type { Message } from "ai";

export interface Source {
  meetingId: string;
  title: string;
  date?: string;
  snippet?: string;
}

// Pull every meeting referenced across a message's tool results, deduped by id.
// Handles the shapes our tools return: semantic/keyword_search → {results:[{meetingId,title,snippet,date?}]};
// graph_retrieve/expand_graph → {meetings:[{meetingId,title,date}]}; get_meeting → {meeting:{id,title}}.
export function extractSources(message: Message): Source[] {
  const byId = new Map<string, Source>();
  const add = (s: Partial<Source> & { meetingId?: string; id?: string }) => {
    const id = s.meetingId ?? s.id;
    if (!id) return;
    const prev = byId.get(id);
    byId.set(id, {
      meetingId: id,
      title: s.title ?? prev?.title ?? id,
      date: s.date ?? prev?.date,
      // keep the first non-empty snippet we see for this meeting
      snippet: prev?.snippet || s.snippet,
    });
  };

  for (const t of message.toolInvocations ?? []) {
    if (t.state !== "result" || !t.result) continue;
    const r = t.result as Record<string, unknown>;
    if (Array.isArray(r.results)) (r.results as Source[]).forEach(add);
    if (Array.isArray(r.meetings)) (r.meetings as Source[]).forEach(add);
    if (r.meeting && typeof r.meeting === "object") add(r.meeting as Source);
  }
  return [...byId.values()];
}

const fmtDate = (iso?: string) => (iso ? iso.slice(0, 10) : "");

export function Citations({ sources, onOpen }: { sources: Source[]; onOpen: (s: Source) => void }) {
  const [open, setOpen] = useState(false);
  if (sources.length === 0) return null;

  return (
    <div className="mt-2.5 text-xs">
      {/* one-line header / toggle */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-600"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>
        <span className="font-medium">{sources.length} source{sources.length === 1 ? "" : "s"}</span>
        <svg className={`transition-transform ${open ? "rotate-180" : ""}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>

      {open && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {sources.map((s, i) => (
            <button
              key={s.meetingId}
              onClick={() => onOpen(s)}
              className="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-neutral-200 bg-white py-0.5 pl-1 pr-2.5 transition hover:border-indigo-300 hover:bg-indigo-50/60"
              title={`${s.title}${fmtDate(s.date) ? ` · ${fmtDate(s.date)}` : ""}`}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-[9px] font-semibold tabular-nums text-neutral-500 group-hover:bg-indigo-100 group-hover:text-indigo-600">
                {i + 1}
              </span>
              <span className="truncate text-[11px] font-medium text-neutral-600 group-hover:text-indigo-700">{s.title}</span>
              {fmtDate(s.date) && (
                <span className="shrink-0 text-[10px] tabular-nums text-neutral-400">{fmtDate(s.date)}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
