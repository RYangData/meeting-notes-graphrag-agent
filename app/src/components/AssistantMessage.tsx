"use client";

import { useMemo, useRef, useState } from "react";
import type { Source } from "./Citations";
import { splitThinking, renderAnswer } from "@/lib/answer";

// Renders an assistant turn as: a dimmed "thinking" preamble (the agent narrating
// its search plan) above the clean final answer. Inline [Title — date] citations
// in the answer become clickable numbered markers — hover shows a snippet popover,
// click opens the full MeetingDrawer.
export function AssistantMessage({
  content,
  sources,
  onOpen,
}: {
  content: string;
  sources: Source[];
  onOpen: (s: Source) => void;
}) {
  const { thinking, answer, hasAnswer } = useMemo(() => splitThinking(content), [content]);
  // While streaming (no marker yet) show the running text as thinking; once the
  // marker arrives, the body below the marker is the real answer.
  const answerText = hasAnswer ? answer : "";
  const { html } = useMemo(() => renderAnswer(answerText, sources), [answerText, sources]);

  const byId = useMemo(() => new Map(sources.map((s) => [s.meetingId, s])), [sources]);
  const [hover, setHover] = useState<{ src: Source; x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Event delegation for the citation markers rendered via dangerouslySetInnerHTML.
  const onClick = (e: React.MouseEvent) => {
    const t = (e.target as HTMLElement).closest("[data-cite]") as HTMLElement | null;
    if (!t) return;
    const s = byId.get(t.dataset.cite!);
    if (s) onOpen(s);
  };
  const onOver = (e: React.MouseEvent) => {
    const t = (e.target as HTMLElement).closest("[data-cite]") as HTMLElement | null;
    if (!t) { setHover(null); return; }
    const s = byId.get(t.dataset.cite!);
    if (!s) return;
    const r = t.getBoundingClientRect();
    const box = ref.current!.getBoundingClientRect();
    setHover({ src: s, x: r.left - box.left + r.width / 2, y: r.bottom - box.top });
  };

  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {thinking && (
        <div className="mb-2 border-l-2 border-neutral-200 pl-3 text-xs italic leading-relaxed text-neutral-400">
          {thinking}
        </div>
      )}
      {answerText && (
        <div
          className="notes-prose cite-prose text-sm leading-relaxed text-neutral-800"
          onClick={onClick}
          onMouseOver={onOver}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}

      {hover && (
        <div
          className="pointer-events-none absolute z-20 w-72 -translate-x-1/2 rounded-lg border border-neutral-200 bg-white p-2.5 text-left shadow-lg"
          style={{ left: hover.x, top: hover.y + 6 }}
        >
          <div className="mb-0.5 text-[11px] font-semibold text-neutral-800">{hover.src.title}</div>
          {hover.src.date && <div className="mb-1 text-[10px] tabular-nums text-neutral-400">{hover.src.date.slice(0, 10)}</div>}
          {hover.src.snippet ? (
            <div className="line-clamp-4 text-[11px] leading-snug text-neutral-600">
              <mark className="bg-indigo-100 text-neutral-800">{hover.src.snippet}</mark>
            </div>
          ) : (
            <div className="text-[11px] italic text-neutral-400">Click to open the meeting</div>
          )}
        </div>
      )}
    </div>
  );
}
