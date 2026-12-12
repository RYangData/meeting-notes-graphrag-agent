import type { Meeting } from "../data/types";
import { embedQuery } from "../providers/embed";
import { generateHypothetical } from "./hyde";
import { getStore } from "./store";

export interface MeetingHit {
  meetingId: string;
  title: string;
  date: string;
  organizations: string[];
  attendees: string[];
  score: number;
  snippet: string;
  source: "semantic" | "keyword" | "graph";
  /** which retrievers contributed (semantic path only): dense/bm25/rerank */
  via?: string[];
}

function meetingHeader(m: Meeting) {
  return {
    title: m.title,
    date: m.date ? m.date.slice(0, 10) : "",
    organizations: m.organizations,
    attendees: m.attendees.map((a) => a.name).filter(Boolean),
  };
}

function snippetAround(text: string, terms: string[], len = 280): string {
  const lower = text.toLowerCase();
  let idx = -1;
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase());
    if (i >= 0 && (idx < 0 || i < idx)) idx = i;
  }
  if (idx < 0) return text.slice(0, len).trim();
  const start = Math.max(0, idx - 60);
  return (start > 0 ? "…" : "") + text.slice(start, start + len).trim() + "…";
}

/**
 * Semantic retrieval:
 *   [optional HyDE] → embed query → hybrid (dense ∪ BM25, RRF) → [optional rerank]
 *
 * HyDE is off by default and agent-selectable: it can help vague queries and hurt precise
 * ones, and it costs one model call, so the agent turns it on only for open-ended questions.
 * The query is embedded with the same provider and model as the index (index.json).
 */
export async function semanticSearch(
  query: string,
  opts?: { limit?: number; rerank?: boolean; hyde?: boolean },
): Promise<MeetingHit[]> {
  const store = getStore();
  const limit = opts?.limit ?? 8;

  // Guard degenerate queries before spending an embedding call (some providers reject
  // empty input, and HyDE on a blank query invents noise).
  if (!query || query.trim().length < 2) return [];

  // HyDE: expand the query into a hypothetical answering note before embedding.
  const queryText = opts?.hyde ? await generateHypothetical(query) : query;
  const qv = await embedQuery(store.embedding, queryText);

  const hits = await store.hybrid().retrieve(qv, opts?.hyde ? query : queryText, {
    limit,
    rerank: opts?.rerank,
  });

  const terms = query.split(/\s+/).filter((w) => w.length > 3);
  return hits.map((h) => {
    const m = store.meetingById.get(h.meetingId)!;
    const text = m.notes || m.transcript || "";
    return {
      meetingId: h.meetingId,
      ...meetingHeader(m),
      score: Number(h.score.toFixed(4)),
      snippet: snippetAround(text, terms),
      source: "semantic" as const,
      via: h.via,
    };
  });
}

/** Literal substring/term search over titles, notes, and transcripts. Good for
 *  exact names, quotes, jargon, and acronyms that embeddings can blur. */
export function keywordSearch(query: string, limit = 8): MeetingHit[] {
  const store = getStore();
  const terms = query.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  if (terms.length === 0) return [];

  const scored: { m: Meeting; score: number; field: string }[] = [];
  for (const m of store.meetings) {
    const title = m.title.toLowerCase();
    const notes = m.notes.toLowerCase();
    const tr = (m.transcript || "").toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 5;
      // count occurrences (capped) in notes + transcript
      const inNotes = notes.split(t).length - 1;
      const inTr = tr.split(t).length - 1;
      score += Math.min(inNotes, 5) * 2 + Math.min(inTr, 5);
    }
    if (score > 0) scored.push({ m, score, field: m.notes || m.transcript || "" });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ m, score, field }) => ({
    meetingId: m.id,
    ...meetingHeader(m),
    score,
    snippet: snippetAround(field, terms),
    source: "keyword" as const,
  }));
}

/** Full detail for one meeting (notes always; transcript optional + truncated). */
export function getMeeting(meetingId: string, includeTranscript = false): {
  found: boolean;
  meeting?: Record<string, unknown>;
} {
  const store = getStore();
  const m = store.meetingById.get(meetingId);
  if (!m) return { found: false };
  return {
    found: true,
    meeting: {
      id: m.id,
      ...meetingHeader(m),
      notes: m.notes,
      ...(includeTranscript && m.transcript
        ? { transcript: m.transcript.slice(0, 12000) }
        : { transcriptAvailable: !!m.transcript }),
    },
  };
}
