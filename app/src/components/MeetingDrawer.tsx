"use client";

// Right-side slide-in panel that shows a single meeting's notes & transcript —
// the Corpus Explorer detail view, repurposed as a drawer so chat citations can
// pop the actual source note/snippet without leaving the conversation.

import { useEffect, useState } from "react";
import { Notes } from "./Notes";
import { Transcript } from "./Transcript";

interface Detail {
  id: string;
  title: string;
  date: string;
  attendees: { name: string; email?: string | null; organization?: string | null; role?: string | null }[];
  organizations: string[];
  tags: string[];
  notes: string;
  transcript: string | null;
}

const fmtDate = (iso: string) => (iso ? iso.slice(0, 10) : "—");

export function MeetingDrawer({
  meetingId,
  highlight,
  onClose,
}: {
  meetingId: string | null;
  highlight?: string; // optional snippet to surface at the top (the cited passage)
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [tab, setTab] = useState<"notes" | "transcript">("notes");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!meetingId) return;
    setDetail(null);
    setTab("notes");
    setLoading(true);
    fetch(`/api/corpus/meeting?id=${meetingId}`)
      .then((r) => r.json())
      .then((d) => setDetail(d.error ? null : d))
      .finally(() => setLoading(false));
  }, [meetingId]);

  // Esc to close.
  useEffect(() => {
    if (!meetingId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [meetingId, onClose]);

  const open = !!meetingId;

  return (
    <>
      {/* scrim */}
      <div
        className={`fixed inset-0 z-40 bg-black/30 transition-opacity duration-200 ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={onClose}
        aria-hidden
      />
      {/* panel */}
      <aside
        className={`fixed right-0 top-0 z-50 flex h-full w-full max-w-xl flex-col border-l border-neutral-200 bg-white shadow-2xl transition-transform duration-300 dark:border-neutral-800 dark:bg-neutral-900 ${open ? "translate-x-0" : "translate-x-full"}`}
        role="dialog"
        aria-label="Meeting source"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
          <div className="min-w-0">
            <div className="text-[11px] font-medium uppercase tracking-wide text-indigo-500 dark:text-indigo-400">Source meeting</div>
            <h2 className="truncate text-lg font-semibold text-neutral-900 dark:text-neutral-100">{detail?.title ?? (loading ? "Loading…" : "—")}</h2>
            {detail && (
              <div className="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
                {fmtDate(detail.date)}
                {detail.tags.length > 0 && <> · {detail.tags.join(", ")}</>}
              </div>
            )}
          </div>
          <button onClick={onClose} className="shrink-0 rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200" title="Close (Esc)">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </header>

        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-4">
          {loading && !detail ? (
            <div className="flex h-40 items-center justify-center text-sm text-neutral-400">Loading source…</div>
          ) : !detail ? (
            <div className="flex h-40 items-center justify-center text-sm text-neutral-400">Couldn’t load this meeting.</div>
          ) : (
            <>
              {(detail.organizations.length > 0 || detail.attendees.length > 0) && (
                <div className="mb-4 flex flex-wrap gap-1 text-xs">
                  {detail.organizations.map((c) => (
                    <span key={c} className="rounded-full bg-neutral-200 px-2 py-0.5 text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200">{c}</span>
                  ))}
                  {detail.attendees.map((a, i) => (
                    <span key={i} className="rounded-full bg-white px-2 py-0.5 text-neutral-500 ring-1 ring-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:ring-neutral-700">{a.name}</span>
                  ))}
                </div>
              )}

              {highlight && (
                <div className="mb-4 rounded-lg border-l-2 border-indigo-400 bg-indigo-50 px-3 py-2 text-sm text-neutral-700 dark:bg-indigo-500/10 dark:text-neutral-300">
                  <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-indigo-500 dark:text-indigo-400">Cited passage</div>
                  {highlight}
                </div>
              )}

              <div className="mb-3 flex gap-1 border-b border-neutral-200 dark:border-neutral-800">
                <button
                  onClick={() => setTab("notes")}
                  className={`px-3 py-1.5 text-sm ${tab === "notes" ? "border-b-2 border-neutral-900 font-medium dark:border-neutral-100" : "text-neutral-500 dark:text-neutral-400"}`}
                >
                  Notes
                </button>
                <button
                  onClick={() => detail.transcript && setTab("transcript")}
                  disabled={!detail.transcript}
                  className={`px-3 py-1.5 text-sm ${tab === "transcript" ? "border-b-2 border-neutral-900 font-medium dark:border-neutral-100" : "text-neutral-500 dark:text-neutral-400"} ${!detail.transcript ? "cursor-not-allowed opacity-40" : ""}`}
                >
                  Transcript {detail.transcript ? "" : "(none)"}
                </button>
              </div>

              {tab === "notes" ? <Notes text={detail.notes} /> : <Transcript text={detail.transcript ?? ""} />}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
