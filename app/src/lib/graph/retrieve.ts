import { getGraph, type GraphNode } from "./store";
import { getStore } from "../retrieval/store";
import { semanticSearch } from "../retrieval/search";
import { embedQuery } from "../providers/embed";

// GraphRAG retrieval: resolve entry nodes (entity/topic resolution first, hybrid
// fallback) → traverse typed edges → return a compact subgraph + the meetings
// behind it (chronological), with citations. Reads the static graph export.

export interface GraphResult {
  entryEntities: { id: string; type: string; label: string; meetingCount: number }[];
  meetings: { meetingId: string; title: string; date: string; via: string }[];
  relations: { source: string; rel: string; target: string }[];
  note?: string;
}

function meetingHeader(meetingId: string) {
  const store = getStore();
  const m = store.meetingById.get(meetingId);
  return {
    meetingId,
    title: m?.title ?? meetingId,
    date: m?.date ? m.date.slice(0, 10) : "",
  };
}

/**
 * graph_retrieve: entity/topic-resolution-first, hybrid-fallback entry nodes,
 * then 1-hop expansion. Returns entry entities, their meetings (chronological),
 * and the typed relations among the neighborhood.
 */
export async function graphRetrieve(args: {
  entity?: string;
  topic?: string;
  query?: string;
  limit?: number;
}): Promise<GraphResult> {
  const g = getGraph();
  const limit = args.limit ?? 25;
  let entry: GraphNode[] = [];

  // 1) direct resolution (the exact membership win)
  const name = args.entity || args.topic;
  let note: string | undefined;
  if (name) {
    // Entities: people, organisations, plus extracted organisation-like types (e.g. Customer, Team).
    // Topics: every type that merges across meetings.
    const types = args.entity
      ? [...g.schema.anchorTypes, ...g.schema.subjectTypes]
      : g.schema.subjectTypes;
    entry = g.resolveEntity(name, types);
    // 1b) substring matching rarely catches themes ("audit logs" vs the node labels), so also
    // resolve by vector similarity against node embeddings and merge with the substring hits.
    if (args.topic || entry.length < 3) {
      try {
        const qv = await embedQuery(getStore().embedding, name);
        const vhits = g.resolveByVector(qv, types, 10, 0.42);
        const seen = new Set(entry.map((e) => e.id));
        for (const h of vhits) if (!seen.has(h.id)) entry.push(h);
      } catch { /* embedding unavailable: keep substring hits */ }
    }
  }

  // 2) hybrid fallback when no clean entity named
  if (entry.length === 0 && (args.query || name)) {
    const hits = await semanticSearch(args.query || name!, { limit: 5 });
    // map the hit meetings back to entities that participate in them
    const seedMeetingIds = new Set(hits.map((h) => h.meetingId));
    const candidates = new Map<string, GraphNode>();
    for (const m of seedMeetingIds) {
      // entities linked to this meeting
      for (const e of [...(g.inByNode.get(m) || []), ...(g.outByNode.get(m) || [])]) {
        const eid = e.kind === "entity-meeting" ? e.source : e.kind === "meeting-entity" ? e.target : null;
        if (eid && g.nodes.has(eid)) candidates.set(eid, g.nodes.get(eid)!);
      }
    }
    entry = [...candidates.values()].sort((a, b) => b.meetingCount - a.meetingCount).slice(0, 6);
    note = "no exact entity match; used hybrid entry-node fallback";
  }

  if (entry.length === 0) {
    return { entryEntities: [], meetings: [], relations: [], note: "no matching entity/topic in the graph" };
  }

  // 3) collect meetings for entry entities (chronological)
  const meetingSet = new Map<string, string>(); // meetingId -> via label
  for (const e of entry) {
    for (const mid of g.meetingsForEntity(e.id)) {
      if (!meetingSet.has(mid)) meetingSet.set(mid, e.label);
    }
  }
  const meetings = [...meetingSet.entries()]
    .map(([mid, via]) => ({ ...meetingHeader(mid), via }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || "")) // chronological for evolution
    .slice(0, limit);

  // 4) 1-hop typed relations among the neighborhood
  const { edges } = g.expand(entry.map((e) => e.id), 1);
  const relations = edges
    .filter((e) => e.kind === "entity-entity" || e.kind === "meeting-entity")
    .slice(0, 40)
    .map((e) => ({
      source: g.nodes.get(e.source)?.label ?? e.source,
      rel: e.rel,
      target: g.nodes.get(e.target)?.label ?? e.target,
    }));

  return {
    entryEntities: entry.map((e) => ({ id: e.id, type: e.type, label: e.label, meetingCount: e.meetingCount })),
    meetings,
    relations,
    note,
  };
}

/** expand_graph: agent-controlled further hops from named entities. */
export async function expandGraph(args: { entityIds: string[]; hops?: number; relTypes?: string[] }): Promise<GraphResult> {
  const g = getGraph();
  const { nodes, edges } = g.expand(args.entityIds, args.hops ?? 2, args.relTypes);
  const meetingSet = new Map<string, string>();
  for (const id of args.entityIds) {
    for (const mid of g.meetingsForEntity(id)) meetingSet.set(mid, g.nodes.get(id)?.label ?? id);
  }
  const meetings = [...meetingSet.entries()]
    .map(([mid, via]) => ({ ...meetingHeader(mid), via }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
    .slice(0, 40);
  return {
    entryEntities: nodes.filter((n) => args.entityIds.includes(n.id)).map((e) => ({ id: e.id, type: e.type, label: e.label, meetingCount: e.meetingCount })),
    meetings,
    relations: edges.filter((e) => e.kind === "entity-entity").slice(0, 60).map((e) => ({
      source: g.nodes.get(e.source)?.label ?? e.source,
      rel: e.rel,
      target: g.nodes.get(e.target)?.label ?? e.target,
    })),
  };
}
