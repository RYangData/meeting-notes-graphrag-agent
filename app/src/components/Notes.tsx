"use client";

// Notes are Markdown (or occasionally HTML, which is sanitised). Both are rendered by the
// shared dependency-free renderer in lib/markdown.

import { renderNoteHtml } from "@/lib/markdown";

export function Notes({ text }: { text: string }) {
  if (!text?.trim()) return <p className="text-sm text-neutral-400">No notes.</p>;
  return (
    <div
      className="notes-prose text-sm leading-relaxed text-neutral-800 dark:text-neutral-200"
      dangerouslySetInnerHTML={{ __html: renderNoteHtml(text) }}
    />
  );
}
