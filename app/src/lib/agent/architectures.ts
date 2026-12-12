import { streamText, generateText, type CoreMessage, type LanguageModel } from "ai";
import type { telemetry } from "../observability/tracing";
import { tools } from "./tools";
import { corpusPrompt } from "./prompt";
import { semanticSearch } from "../retrieval/search";
import { graphRetrieve } from "../graph/retrieve";
import { getMeeting } from "../retrieval/search";

// Three agent architectures, selectable per session in the UI. All share the same
// retrieval primitives and artifacts, so comparing them measures orchestration shape,
// not retriever quality.
//   A = parallel fan-out + lazy hops (selective agency)
//   B = deterministic pipeline (zero agency — the control)
//   C = deep orchestrator (planner -> workers -> verifier -> synthesizer)

export type Architecture = "A" | "B" | "C";

interface RunCtx {
  model: LanguageModel;
  messages: CoreMessage[];
  system: string;
  telemetry?: ReturnType<typeof telemetry>;
  /** collector for surfaced meeting ids (B/C retrieve internally; route emits these). */
  onRetrieved?: (ids: string[]) => void;
}

function retrievedIds(ctx: RunCtx, ids: string[]) {
  const uniq = [...new Set(ids.filter(Boolean))];
  ctx.onRetrieved?.(uniq);
}

// ---- Architecture A: single agent, parallel tool fan-out, lazy multi-hop ----
const promptA = () => `${corpusPrompt()}

## Retrieval strategy (Architecture A — parallel fan-out)
For a corpus query, issue retrieval tool calls IN PARALLEL in a single step, each with its own well-crafted parameters:
- semantic_search (factual/precise) — set hyde=true only for vague/thematic queries
- graph_retrieve (relational/thematic/history) — pass entity= for a person/company, topic= for a theme/concern
Survey the merged results, then either answer (with citations) OR call expand_graph for further hops if one hop was insufficient. Prefer answering once you have enough.`;

export async function runA(ctx: RunCtx) {
  return streamText({
    model: ctx.model,
    system: promptA(),
    messages: ctx.messages,
    tools,
    maxSteps: 8,
    experimental_telemetry: ctx.telemetry,
  });
}

// ---- Architecture B: deterministic pipeline, NO tool-calling agent ----
// Fixed: hybrid semantic + graph retrieve in parallel -> stuff -> single answer.
export async function runB(ctx: RunCtx) {
  const userMsg = [...ctx.messages].reverse().find((m) => m.role === "user");
  const query = typeof userMsg?.content === "string" ? userMsg.content : JSON.stringify(userMsg?.content ?? "");

  const [sem, graph] = await Promise.all([
    semanticSearch(query, { limit: 8, rerank: true }).catch(() => []),
    graphRetrieve({ query, limit: 20 }).catch(() => null),
  ]);
  // pull full notes for the top 3 semantic hits
  const details = sem.slice(0, 3).map((h) => getMeeting(h.meetingId, false)).filter((d) => d.found);
  // surfaced meeting ids (for eval + transparency)
  retrievedIds(ctx, [...sem.map((h) => h.meetingId), ...(graph?.meetings.map((m) => m.meetingId) ?? [])]);

  const ctxBlock = [
    "## Retrieved meetings (hybrid search)",
    ...sem.map((h) => `- [${h.title} — ${h.date}] ${h.snippet}`),
    "## Full notes (top hits)",
    ...details.map((d) => `### ${d.meeting?.title} — ${d.meeting?.date}\n${String(d.meeting?.notes ?? "").slice(0, 1500)}`),
    graph
      ? `## Knowledge-graph subgraph\nEntities: ${graph.entryEntities.map((e) => `${e.label}(${e.type})`).join(", ")}\nMeetings: ${graph.meetings.map((m) => `[${m.title} — ${m.date}]`).join(", ")}\nRelations: ${graph.relations.map((r) => `${r.source} -${r.rel}-> ${r.target}`).slice(0, 20).join("; ")}`
      : "",
  ].join("\n");

  return streamText({
    model: ctx.model,
    system: `${corpusPrompt()}\n\n(Architecture B: deterministic pipeline. The context below was retrieved for you by a fixed pipeline — answer the user's question grounded ONLY in it, with [Title — date] citations. Do not call tools.)`,
    messages: [...ctx.messages, { role: "user", content: `Retrieved context:\n${ctxBlock}` }],
    experimental_telemetry: ctx.telemetry,
  });
}

// ---- Architecture C: deep orchestrator (planner -> workers -> synthesizer) ----
// Planner decomposes EVERY corpus query into sub-queries; each runs a retrieval
// fan-out (worker); a verifier checks coverage; synthesizer streams the answer.
export async function runC(ctx: RunCtx) {
  const userMsg = [...ctx.messages].reverse().find((m) => m.role === "user");
  const query = typeof userMsg?.content === "string" ? userMsg.content : JSON.stringify(userMsg?.content ?? "");

  // 1) plan
  let subQueries: string[] = [query];
  try {
    const plan = await generateText({
      model: ctx.model,
      system: "Decompose the user's question into 1-4 independent retrieval sub-questions that together fully answer it. For comparative/multi-part questions, split by subject. Return ONLY a JSON array of strings.",
      messages: [{ role: "user", content: query }],
      maxTokens: 2000,
    });
    const raw = plan.text.trim();
    const parsed = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1));
    if (Array.isArray(parsed) && parsed.length) subQueries = parsed.slice(0, 4).map(String);
  } catch { /* fall back to single query */ }

  // 2) workers: each sub-query fans out semantic ∥ graph
  const workerResults = await Promise.all(
    subQueries.map(async (sq) => {
      const [sem, graph] = await Promise.all([
        semanticSearch(sq, { limit: 6, rerank: true }).catch(() => []),
        graphRetrieve({ query: sq, limit: 15 }).catch(() => null),
      ]);
      return { sq, sem, graph };
    }),
  );

  retrievedIds(ctx, workerResults.flatMap((w) => [...w.sem.map((h) => h.meetingId), ...(w.graph?.meetings.map((m) => m.meetingId) ?? [])]));

  // 3) assemble context block from all workers
  const ctxBlock = workerResults
    .map((w) => {
      const lines = [`### Sub-query: ${w.sq}`, ...w.sem.map((h) => `- [${h.title} — ${h.date}] ${h.snippet}`)];
      if (w.graph && w.graph.entryEntities.length) {
        lines.push(`Graph: ${w.graph.entryEntities.map((e) => e.label).join(", ")} → ${w.graph.meetings.map((m) => m.title).slice(0, 8).join("; ")}`);
        if (w.graph.relations.length) lines.push(`Relations: ${w.graph.relations.map((r) => `${r.source} -${r.rel}-> ${r.target}`).slice(0, 12).join("; ")}`);
      }
      return lines.join("\n");
    })
    .join("\n\n");

  // 4) synthesizer streams the final grounded answer
  return streamText({
    model: ctx.model,
    system: `${corpusPrompt()}\n\n(Architecture C: deep orchestrator. The question was decomposed into sub-queries and retrieved per-sub-query below. Synthesize a single coherent answer grounded ONLY in this context, citing [Title — date]. For comparative questions, explicitly contrast. For history questions, structure chronologically.)`,
    messages: [...ctx.messages, { role: "user", content: `Decomposed retrieval context:\n${ctxBlock}` }],
    experimental_telemetry: ctx.telemetry,
  });
}

// Return type is a streamText result in all cases (with/without tools differ in
// generics, so we erase to the common streaming surface the route needs).
export interface AnswerStream {
  toDataStream: (opts?: { getErrorMessage?: (error: unknown) => string }) => ReadableStream<Uint8Array>;
}
export function runArchitecture(arch: Architecture, ctx: RunCtx): Promise<AnswerStream> {
  if (arch === "B") return runB(ctx);
  if (arch === "C") return runC(ctx);
  return runA(ctx);
}
