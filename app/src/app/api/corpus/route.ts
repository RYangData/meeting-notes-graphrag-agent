import { NextResponse } from "next/server";
import { getStore } from "@/lib/retrieval/store";
import { getGraph } from "@/lib/graph/store";

// Rough token estimate (chars/4), close enough for a chart.
const tok = (s: string) => Math.round((s?.length ?? 0) / 4);

/**
 * Corpus overview + lightweight per-meeting summaries for the /corpus viewer.
 * Reuses the already-in-memory Store (no embedding work), and strips the heavy
 * note/transcript bodies — full text is fetched on demand via /api/corpus/meeting.
 */
export function GET() {
  const store = getStore();
  const meetings = store.meetings;

  const summaries = meetings.map((m) => ({
    id: m.id,
    title: m.title,
    date: m.date,
    attendees: m.attendees.length,
    attendeeNames: m.attendees.map((a) => a.name),
    organizations: m.organizations,
    notesTokens: tok(m.notes),
    transcriptTokens: m.transcript ? tok(m.transcript) : 0,
    hasTranscript: !!m.transcript,
    tags: m.tags,
  }));

  // ---- aggregate stats for the visualisations ----
  const withTranscript = summaries.filter((m) => m.hasTranscript).length;
  const dates = summaries.map((m) => m.date).filter(Boolean).sort();

  // meetings per month
  const byMonth = new Map<string, number>();
  for (const m of summaries) {
    const month = (m.date || "").slice(0, 7); // YYYY-MM
    if (month) byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
  }
  const months = [...byMonth.entries()].sort().map(([month, count]) => ({ month, count }));

  // notes-length histogram (token buckets)
  const buckets = [0, 100, 200, 300, 400, 500, 700, 1000, 1500, Infinity];
  const notesHist = buckets.slice(0, -1).map((lo, i) => {
    const hi = buckets[i + 1];
    const count = summaries.filter((m) => m.notesTokens >= lo && m.notesTokens < hi).length;
    return { label: hi === Infinity ? `${lo}+` : `${lo}–${hi}`, count, lo, hi: hi === Infinity ? null : hi };
  });

  // top people / organisations by meeting count (from the graph's membership edges)
  const graph = getGraph();
  const persons = graph.byType.get("Person") ?? [];
  const orgs = graph.byType.get("Organization") ?? [];
  const topPeople = [...persons]
    .sort((a, b) => b.meetingCount - a.meetingCount)
    .slice(0, 15)
    .map((e) => ({ label: e.label, count: e.meetingCount }));
  const topOrganizations = [...orgs]
    .sort((a, b) => b.meetingCount - a.meetingCount)
    .slice(0, 15)
    .map((e) => ({ label: e.label, count: e.meetingCount }));

  return NextResponse.json({
    stats: {
      meetings: summaries.length,
      withTranscript,
      dateRange: dates.length ? { from: dates[0].slice(0, 10), to: dates[dates.length - 1].slice(0, 10) } : null,
      totalTokens: summaries.reduce((s, m) => s + m.notesTokens + m.transcriptTokens, 0),
      people: persons.length,
      organizations: orgs.length,
      hubs: graph.hubs,
      months,
      notesHist,
      topPeople,
      topOrganizations,
    },
    meetings: summaries,
  });
}
