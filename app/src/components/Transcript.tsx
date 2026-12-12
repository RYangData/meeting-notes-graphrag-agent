"use client";

// Renders a transcript as a chat-style list of speaker turns (parsing: lib/transcript.ts).

import { parseTurns } from "@/lib/transcript";

// Stable colour per speaker label (works in light + dark).
const PALETTE = [
  "text-indigo-600 dark:text-indigo-400",
  "text-emerald-600 dark:text-emerald-400",
  "text-rose-600 dark:text-rose-400",
  "text-amber-600 dark:text-amber-400",
  "text-sky-600 dark:text-sky-400",
  "text-violet-600 dark:text-violet-400",
];
function colourFor(speaker: string, order: string[]): string {
  const i = order.indexOf(speaker);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}

export function Transcript({ text }: { text: string }) {
  if (!text?.trim()) return <p className="text-sm text-neutral-400">No transcript.</p>;
  const turns = parseTurns(text);
  const order = [...new Set(turns.map((t) => t.speaker).filter(Boolean))];

  return (
    <div className="space-y-2.5 text-sm leading-relaxed">
      {turns.map((t, i) => (
        <div key={i} className="flex gap-2.5">
          <div className={`w-20 shrink-0 pt-0.5 text-right text-xs font-medium ${colourFor(t.speaker, order)}`}>
            {t.speaker || "—"}
          </div>
          <p className="flex-1 border-l border-neutral-200 pl-2.5 text-neutral-700 dark:border-neutral-700 dark:text-neutral-300">
            {t.text}
          </p>
        </div>
      ))}
    </div>
  );
}
