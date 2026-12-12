"use client";

import { useEffect, useState } from "react";
import { useChats } from "@/components/useChats";
import { Chat } from "@/components/Chat";

type Arch = "A" | "B" | "C";
const ARCH_LABELS: Record<Arch, string> = {
  A: "A · Parallel fan-out + lazy hops",
  B: "B · Deterministic pipeline",
  C: "C · Deep orchestrator",
};

export default function Home() {
  const { conversations, active, activeId, newChat, selectChat, deleteChat, saveMessages } = useChats();
  const [arch, setArch] = useState<Arch>("A");

  useEffect(() => {
    if (conversations.length === 0) newChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations.length]);

  return (
    <div className="flex h-screen">
      <aside className="flex w-64 flex-col border-r border-neutral-200 bg-white">
        <div className="space-y-1 border-b border-neutral-200 p-3 text-sm">
          <a href="/about" className="block font-medium text-neutral-700 hover:text-neutral-900">📖 How it works</a>
          <a href="/graph" className="block text-neutral-500 hover:text-neutral-900">🕸️ Knowledge Graph</a>
          <a href="/corpus" className="block text-neutral-500 hover:text-neutral-900">📊 Corpus Explorer</a>
        </div>

        <div className="p-3">
          <button
            onClick={newChat}
            className="w-full rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            + New chat
          </button>
        </div>

        {/* Architecture selector (session-level) */}
        <div className="px-3 pb-2">
          <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-neutral-400">Agent architecture</label>
          <select
            value={arch}
            onChange={(e) => setArch(e.target.value as Arch)}
            className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-xs text-neutral-700"
          >
            {(["A", "B", "C"] as Arch[]).map((a) => (
              <option key={a} value={a}>{ARCH_LABELS[a]}</option>
            ))}
          </select>
        </div>

        <div className="scroll-thin flex-1 overflow-y-auto px-2 pb-3">
          {conversations.map((c) => (
            <div
              key={c.id}
              className={`group flex items-center gap-1 rounded-lg px-2 py-2 text-sm ${
                c.id === activeId ? "bg-neutral-100" : "hover:bg-neutral-50"
              }`}
            >
              <button onClick={() => selectChat(c.id)} className="flex-1 truncate text-left text-neutral-700">
                {c.title}
              </button>
              <button onClick={() => deleteChat(c.id)} className="opacity-0 transition group-hover:opacity-100" title="Delete chat">
                <span className="text-neutral-400 hover:text-red-500">×</span>
              </button>
            </div>
          ))}
        </div>

        <div className="border-t border-neutral-200 p-3 text-xs">
          <div className="text-neutral-400">Meeting Notes GraphRAG Agent</div>
        </div>
      </aside>

      <main className="flex-1">
        {active ? (
          <Chat key={active.id + arch} conversation={active} onPersist={saveMessages} architecture={arch} />
        ) : (
          <div className="flex h-full items-center justify-center text-neutral-400">Loading…</div>
        )}
      </main>
    </div>
  );
}
