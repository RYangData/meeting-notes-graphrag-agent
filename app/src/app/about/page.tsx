"use client";

import Link from "next/link";

import { useEffect, useState } from "react";

// One-page explainer of how the system works, with live numbers from the loaded artifacts.

interface CorpusStats { meetings: number; withTranscript: number; dateRange: { from: string; to: string } | null; people: number; organizations: number }
interface GraphStats { stats: { totalNodes: number; totalEdges: number; typeCounts: Record<string, number> }; schema?: { subjectTypes: string[]; perMeetingTypes: string[]; relationTypes: string[]; descriptions: Record<string, string> } }

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="mb-3 text-xl font-semibold text-neutral-900">{title}</h2>
      <div className="space-y-3 text-sm leading-relaxed text-neutral-700">{children}</div>
    </section>
  );
}

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3">
      <div className="text-2xl font-bold text-neutral-900">{value}</div>
      <div className="text-xs text-neutral-500">{label}</div>
    </div>
  );
}

export default function About() {
  const [corpus, setCorpus] = useState<CorpusStats | null>(null);
  const [graph, setGraph] = useState<GraphStats | null>(null);
  useEffect(() => {
    fetch("/api/corpus").then((r) => r.json()).then((d) => setCorpus(d.stats)).catch(() => {});
    fetch("/api/graph").then((r) => r.json()).then(setGraph).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-neutral-50">
      <header className="flex items-center gap-4 border-b border-neutral-200 bg-white px-6 py-3">
        <Link href="/" className="text-sm text-neutral-500 hover:text-neutral-900">← Chat</Link>
        <h1 className="font-semibold">How it works</h1>
        <a href="/graph" className="ml-auto text-sm text-neutral-500 hover:text-neutral-900">Knowledge graph →</a>
      </header>
      <main className="mx-auto max-w-3xl px-6 py-10">
        <p className="mb-8 text-base text-neutral-700">
          A multi-turn agent that answers questions over a folder of meeting notes and transcripts. It pairs a hybrid
          retriever (dense vectors plus BM25, fused with Reciprocal Rank Fusion) with a typed knowledge graph extracted
          from the notes, and lets the model choose which to use per question.
        </p>

        <Section title="What is indexed">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat value={corpus?.meetings ?? "–"} label="meetings" />
            <Stat value={corpus?.withTranscript ?? "–"} label="with transcript" />
            <Stat value={corpus?.people ?? "–"} label="people" />
            <Stat value={graph?.stats.totalNodes ?? "–"} label="graph nodes" />
          </div>
          {corpus?.dateRange && <p>Meetings from {corpus.dateRange.from} to {corpus.dateRange.to}.</p>}
        </Section>

        <Section title="Retrieval">
          <pre className="overflow-x-auto rounded-lg bg-neutral-900 p-4 text-xs leading-relaxed text-neutral-100">{`query ─┬─ dense (top-3 chunk mean per meeting) ┐
       ├─ BM25 keyword                       ├─ Reciprocal Rank Fusion ─ [optional cross-encoder rerank] ─ meetings
       └─ [optional HyDE expansion]          ┘
entity / topic ─ graph resolution (label + vector match) ─ typed neighbourhood ─ meetings in date order`}</pre>
          <p>
            Notes and transcripts are chunked (about 600 tokens, 50 overlap) and embedded once at index time. The index
            is a static file the server holds in memory; at this scale a brute-force cosine scan takes milliseconds, so
            there is no vector database.
          </p>
        </Section>

        <Section title="Knowledge graph">
          <p>
            People and organisations come straight from the attendee lists. An LLM then extracts the schema&apos;s node
            types from each meeting&apos;s notes and links them with typed edges. Two kinds of temporal edge are computed,
            not extracted: FOLLOWS_UP chains consecutive meetings of the same person, organisation, customer or project,
            and SUPERSEDES links a later decision to the earlier one about the same project or topic.
          </p>
          {graph?.schema && (
            <ul className="list-disc pl-5">
              {[...graph.schema.subjectTypes, ...graph.schema.perMeetingTypes].map((t) => (
                <li key={t}><strong>{t}</strong> ({graph.stats.typeCounts[t] ?? 0}): {graph.schema!.descriptions[t]}</li>
              ))}
            </ul>
          )}
          <p>The schema is a JSON file (config/schema.default.json); pass a different one to the indexer to tune the graph to your meetings.</p>
        </Section>

        <Section title="Three agent architectures">
          <p>A triage step first decides whether a message needs the meetings at all. Questions that do run through the architecture selected in the sidebar:</p>
          <ul className="list-disc pl-5">
            <li><strong>A, parallel fan-out:</strong> one tool-calling agent issues semantic and graph searches in parallel, then expands graph hops only if needed.</li>
            <li><strong>B, deterministic pipeline:</strong> no agent. Hybrid search and graph retrieval run in parallel and one call writes the answer. The control.</li>
            <li><strong>C, deep orchestrator:</strong> a planner splits the question into sub-queries, each runs its own retrieval, and a synthesiser writes one answer.</li>
          </ul>
          <p>All three share the same retrieval code, so comparing them measures orchestration, not retriever quality.</p>
        </Section>

        <Section title="Evaluation">
          <p>
            The eval harness in <code>eval/</code> scores retrieval with standard IR metrics and bootstrap 95% confidence
            intervals, scores answers with an LLM judge on four separate axes (faithfulness, answers the question,
            conciseness, citations), and benchmarks the fast model against the main model on each subtask. The bundled
            sample set only proves the harness runs; real results come from running it on a public corpus such as AMI.
          </p>
        </Section>
      </main>
    </div>
  );
}
