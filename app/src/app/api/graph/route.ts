import { NextResponse } from "next/server";
import { getGraph } from "@/lib/graph/store";

export const runtime = "nodejs";

/**
 * Serves the knowledge graph for the /graph viewer. By default returns the
 * SUBJECT layer (entities + typed edges), hiding the heavy lexical chunk layer.
 * Supports ?focus=<entityId>&hops=N to return a neighborhood, and ?types= filter.
 */
export function GET(req: Request) {
  const g = getGraph();
  const url = new URL(req.url);
  const focus = url.searchParams.get("focus");
  const hops = Math.min(3, Number(url.searchParams.get("hops") || 2));
  const typesParam = url.searchParams.get("types");
  const types = typesParam ? typesParam.split(",") : null;

  let nodes = [...g.nodes.values()];
  let edges = g.edges.filter((e) => e.kind === "entity-entity" || e.kind === "meeting-entity" || e.kind === "entity-meeting");

  if (focus) {
    const sub = g.expand([focus], hops);
    const ids = new Set(sub.nodes.map((n) => n.id));
    nodes = sub.nodes;
    edges = sub.edges;
    void ids;
  }
  if (types) nodes = nodes.filter((n) => types.includes(n.type));

  // For the default full view, cap to keep the client viz responsive: keep all
  // subject entities + their entity-entity edges, drop raw meeting nodes (shown
  // as counts on entities instead).
  const subjectTypes = new Set([...g.schema.anchorTypes, ...g.schema.subjectTypes, ...g.schema.perMeetingTypes]);
  const subjectNodes = nodes.filter((n) => subjectTypes.has(n.type));
  const nodeIds = new Set(subjectNodes.map((n) => n.id));
  const subjectEdges = edges.filter((e) => e.kind === "entity-entity" && nodeIds.has(e.source) && nodeIds.has(e.target));

  // type counts for the legend/filter
  const typeCounts: Record<string, number> = {};
  for (const n of g.nodes.values()) typeCounts[n.type] = (typeCounts[n.type] || 0) + 1;
  const relCounts: Record<string, number> = {};
  for (const e of g.edges) relCounts[e.rel] = (relCounts[e.rel] || 0) + 1;

  return NextResponse.json({
    nodes: subjectNodes.map((n) => ({ id: n.id, type: n.type, label: n.label, meetingCount: n.meetingCount, description: n.description })),
    edges: subjectEdges.map((e) => ({ source: e.source, target: e.target, rel: e.rel })),
    stats: { totalNodes: g.nodes.size, totalEdges: g.edges.length, typeCounts, relCounts },
    schema: g.schema,
  });
}
