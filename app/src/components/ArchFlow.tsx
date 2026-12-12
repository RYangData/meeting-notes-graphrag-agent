"use client";

// Live agent-architecture diagram shown while a turn is in flight. It renders the
// selected architecture as a VERTICAL TREE that mirrors the real topology — trunk
// stages flowing top→bottom, with parallel steps (fan-out search, sub-query
// workers) shown as branches off the trunk. The stage currently executing lights
// up (done = check, active = pulsing glow, pending = dim) with a progress bar.
//
// Signal source differs by architecture:
//  - A surfaces real tool-call events, so we infer the stage from tool state.
//  - B/C retrieve internally (no per-stage events), so we advance by elapsed time
//    while no answer text has streamed yet. Once answer text appears, the final
//    stage is active for all.

import { useEffect, useRef, useState } from "react";
import type { Message } from "ai";

type Arch = "A" | "B" | "C";
type NodeState = "done" | "active" | "pending";

// A trunk stage; `branches` (if present) are parallel sub-agents that run as part
// of that stage — drawn as branches off the trunk node.
interface Level { stage: number; label: string; desc: string; branches?: { label: string; desc: string }[] }

const TREE: Record<Arch, Level[]> = {
  A: [
    { stage: 0, label: "Route", desc: "Triage the question" },
    {
      stage: 1, label: "Fan-out search", desc: "issued in parallel",
      branches: [
        { label: "semantic_search", desc: "precise + reranked hits" },
        { label: "graph_retrieve", desc: "relational / thematic" },
      ],
    },
    { stage: 2, label: "Gather", desc: "Merge results · expand hops" },
    { stage: 3, label: "Answer", desc: "Compose with citations" },
  ],
  B: [
    { stage: 0, label: "Route", desc: "Triage the question" },
    {
      stage: 1, label: "Retrieve", desc: "fixed pipeline, parallel",
      branches: [
        { label: "Hybrid search", desc: "semantic + keyword + rerank" },
        { label: "Graph retrieve", desc: "subgraph + relations" },
      ],
    },
    { stage: 2, label: "Read notes", desc: "Pull full top-hit notes" },
    { stage: 3, label: "Answer", desc: "Grounded single pass" },
  ],
  C: [
    { stage: 0, label: "Route", desc: "Triage the question" },
    { stage: 1, label: "Plan", desc: "Decompose into sub-queries" },
    {
      stage: 2, label: "Workers", desc: "one per sub-query, parallel",
      branches: [
        { label: "Worker · sub-query 1", desc: "semantic ∥ graph" },
        { label: "Worker · sub-query 2", desc: "semantic ∥ graph" },
        { label: "Worker · sub-query 3", desc: "semantic ∥ graph" },
      ],
    },
    { stage: 3, label: "Synthesize", desc: "Combine into one answer" },
  ],
};

const ARCH_NAME: Record<Arch, string> = {
  A: "Parallel fan-out + lazy hops",
  B: "Deterministic pipeline",
  C: "Deep orchestrator",
};

// Which trunk stage is currently executing (0-based). prior = done, this = active.
// The FINAL answer stage lights only once the ===RESPONSE=== marker has streamed —
// NOT on the thinking narration that precedes/interleaves the tool calls (that text
// also lands in message.content, so keying on content alone jumps ahead wrongly).
function activeIndex(arch: Arch, message: Message | undefined, elapsedMs: number): number {
  const answering = (message?.content ?? "").includes("===RESPONSE===");
  if (answering) return 3; // final answer is streaming → final stage

  if (arch === "A") {
    const tools = message?.toolInvocations ?? [];
    if (tools.length === 0) return 0;                          // Route
    if (tools.some((t) => t.state !== "result")) return 1;     // Fan-out (a call is still in flight)
    return 2;                                                  // Gather (all calls have results)
  }
  // B / C: no tool events — advance by elapsed time through the pre-answer stages.
  if (elapsedMs < 900) return 0;
  if (elapsedMs < 3200) return 1;
  return 2;
}

function TrunkDot({ state, n }: { state: NodeState; n: number }) {
  return (
    <span
      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold transition-all duration-300 ${
        state === "done"
          ? "bg-indigo-500 text-white"
          : state === "active"
          ? "bg-indigo-100 text-indigo-700 ring-2 ring-indigo-400 ring-offset-1 animate-pulse"
          : "bg-neutral-100 text-neutral-400"
      }`}
    >
      {state === "done" ? (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
      ) : (
        n
      )}
    </span>
  );
}

export function ArchFlow({ architecture, message, active }: { architecture: Arch; message?: Message; active: boolean }) {
  const startRef = useRef<number>(0);
  const [shown, setShown] = useState(4);
  const targetRef = useRef(4);

  const elapsed = startRef.current ? performance.now() - startRef.current : 0;
  const idx = activeIndex(architecture, message, elapsed);
  const levels = TREE[architecture];
  const answering = (message?.content ?? "").includes("===RESPONSE===");
  // Stage-derived target. While the final answer streams, drive to 100; otherwise
  // cap at 92 so the bar never *reaches* 100 before the answer actually starts.
  const rawTarget = answering ? 100 : Math.min(92, ((idx + 0.5) / levels.length) * 100);
  // Monotonic: the target never moves backward, so the bar can't bounce/repeat.
  targetRef.current = Math.max(targetRef.current, rawTarget);

  // Ease `shown` toward the target on a fixed interval (NOT requestAnimationFrame,
  // which pauses when the pane is backgrounded). One timer, keyed only on `active`,
  // so target changes never restart it — that race was the source of the bouncing.
  // setShown is monotonic + clamped ≤100, so the bar advances once to 100 and stays.
  useEffect(() => {
    if (!active) { startRef.current = 0; setShown(4); targetRef.current = 4; return; }
    if (!startRef.current) startRef.current = performance.now();
    const id = setInterval(() => {
      setShown((cur) => Math.min(100, Math.max(cur, cur + (targetRef.current - cur) * 0.12)));
    }, 120);
    return () => clearInterval(id);
  }, [active]);

  if (!active) return null;

  return (
    <div className="mb-3 rounded-xl border border-neutral-200 bg-white px-4 py-3.5 shadow-sm">
      <div className="mb-3 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M12 1v6m0 6v6m11-7h-6m-6 0H1" /></svg>
        Architecture {architecture} · {ARCH_NAME[architecture]}
      </div>

      {/* vertical tree */}
      <div className="flex flex-col">
        {levels.map((lvl, li) => {
          const state: NodeState = lvl.stage < idx ? "done" : lvl.stage === idx ? "active" : "pending";
          const isLast = li === levels.length - 1;
          return (
            <div key={lvl.label}>
              {/* trunk node */}
              <div className="flex items-start gap-3">
                {/* rail: dot + vertical connector below */}
                <div className="flex flex-col items-center self-stretch">
                  <TrunkDot state={state} n={li + 1} />
                  {!isLast && <div className={`w-px flex-1 transition-colors duration-300 ${lvl.stage < idx ? "bg-indigo-400" : "bg-neutral-200"}`} style={{ minHeight: lvl.branches ? 8 : 14 }} />}
                </div>
                <div className={isLast ? "" : "pb-3"}>
                  <div className={`text-[13px] font-semibold leading-tight ${state === "pending" ? "text-neutral-400" : "text-neutral-800"}`}>{lvl.label}</div>
                  <div className={`mt-0.5 text-[11px] leading-tight ${state === "active" ? "text-indigo-500" : "text-neutral-400"}`}>{lvl.desc}</div>

                  {/* parallel branches under this trunk node */}
                  {lvl.branches && (
                    <div className="mt-2 flex flex-col gap-1.5">
                      {lvl.branches.map((br) => (
                        <div key={br.label} className="flex items-center gap-2">
                          {/* branch elbow */}
                          <svg width="14" height="14" viewBox="0 0 14 14" className={`shrink-0 ${state === "pending" ? "text-neutral-200" : "text-indigo-300"}`} fill="none" stroke="currentColor" strokeWidth="1.5">
                            <path d="M1 0 V7 H13" strokeLinecap="round" />
                          </svg>
                          <span
                            className={`flex h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-300 ${
                              state === "done" ? "bg-indigo-500" : state === "active" ? "bg-indigo-400 animate-pulse" : "bg-neutral-300"
                            }`}
                          />
                          <span className={`font-mono text-[11px] ${state === "pending" ? "text-neutral-400" : "text-neutral-700"}`}>{br.label}</span>
                          <span className="text-[10px] text-neutral-400">· {br.desc}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* progress bar */}
      <div className="mt-3.5 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-100">
          <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500" style={{ width: `${shown}%` }} />
        </div>
        <span className="tabular-nums text-[11px] font-medium text-neutral-400">{Math.round(shown)}%</span>
      </div>
    </div>
  );
}
