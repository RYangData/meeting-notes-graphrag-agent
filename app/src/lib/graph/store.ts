import { readFileSync } from "node:fs";
import { artifactsDir } from "../artifacts";
import { resolve } from "node:path";

// In-memory knowledge graph loaded from the static export (artifacts/graph.json) written by the
// Python indexer. No database at serve time. Node types come from the graph schema
// (config/schema.default.json by default), recorded in graph.json.

export interface GraphSchema {
  /** deterministic node types built from attendees: Person, Organization */
  anchorTypes: string[];
  /** extracted types merged across meetings (Topic, Project, Team, Customer, ...) */
  subjectTypes: string[];
  /** extracted types unique to one meeting (Decision, ActionItem, ...) */
  perMeetingTypes: string[];
  relationTypes: string[];
  descriptions: Record<string, string>;
}

export interface GraphNode {
  id: string;
  type: string;
  label: string;
  description: string;
  meetingCount: number;
  embedding: number[] | null;
}
export interface GraphEdge {
  source: string;
  rel: string;
  target: string;
  kind: "entity-meeting" | "meeting-entity" | "entity-entity" | "meeting-meeting";
}

export class GraphStore {
  schema: GraphSchema;
  hubs: string[];
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
  // adjacency for fast traversal
  outByNode: Map<string, GraphEdge[]>;
  inByNode: Map<string, GraphEdge[]>;
  byType: Map<string, GraphNode[]>;

  constructor(nodes: GraphNode[], edges: GraphEdge[], schema: GraphSchema, hubs: string[] = []) {
    this.schema = schema;
    this.hubs = hubs;
    this.nodes = new Map(nodes.map((n) => [n.id, n]));
    this.edges = edges;
    this.outByNode = new Map();
    this.inByNode = new Map();
    this.byType = new Map();
    for (const n of nodes) {
      if (!this.byType.has(n.type)) this.byType.set(n.type, []);
      this.byType.get(n.type)!.push(n);
    }
    for (const e of edges) {
      if (!this.outByNode.has(e.source)) this.outByNode.set(e.source, []);
      this.outByNode.get(e.source)!.push(e);
      if (!this.inByNode.has(e.target)) this.inByNode.set(e.target, []);
      this.inByNode.get(e.target)!.push(e);
    }
  }

  static load(dir = artifactsDir()): GraphStore {
    const json = JSON.parse(readFileSync(resolve(dir, "graph.json"), "utf8"));
    const nodes: GraphNode[] = (json.nodes as Omit<GraphNode, "embedding">[]).map((n) => ({ ...n, embedding: null }));
    // attach entity embeddings from the compact binary (for vector resolution)
    try {
      const ids: string[] = JSON.parse(readFileSync(resolve(dir, "entity_emb_ids.json"), "utf8"));
      const buf = readFileSync(resolve(dir, "entity_embeddings.bin"));
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const flat = new Float32Array(ab);
      const dim = ids.length ? flat.length / ids.length : 0;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      for (let i = 0; i < ids.length; i++) {
        const n = byId.get(ids[i]);
        if (n) n.embedding = Array.from(flat.subarray(i * dim, (i + 1) * dim));
      }
    } catch { /* no embeddings file: vector resolution falls back to substring matching */ }
    return new GraphStore(nodes, json.edges, json.schema, json.hubs ?? []);
  }

  /** Resolve a free-text name to candidate entity nodes (fuzzy contains, by degree). */
  resolveEntity(name: string, types?: string[]): GraphNode[] {
    const q = name.toLowerCase().trim();
    let cands = [...this.nodes.values()].filter(
      (n) => n.label.toLowerCase().includes(q) || q.includes(n.label.toLowerCase()),
    );
    if (types) cands = cands.filter((n) => types.includes(n.type));
    return cands.sort((a, b) => b.meetingCount - a.meetingCount).slice(0, 8);
  }

  /** Resolve by vector similarity against node embeddings, the better entry-node lookup
   *  (substring matching misses "audit logs" → "log retention").
   *  `queryVec` is the embedded topic/query; returns top nodes above `minSim`. */
  resolveByVector(queryVec: number[], types: string[], topK = 10, minSim = 0.4): GraphNode[] {
    const qn = Math.hypot(...queryVec) || 1;
    const scored: { n: GraphNode; s: number }[] = [];
    for (const n of this.nodes.values()) {
      if (!n.embedding || !types.includes(n.type)) continue;
      let dot = 0, en = 0;
      for (let i = 0; i < n.embedding.length; i++) { dot += queryVec[i] * n.embedding[i]; en += n.embedding[i] * n.embedding[i]; }
      const s = dot / (qn * (Math.sqrt(en) || 1));
      if (s >= minSim) scored.push({ n, s });
    }
    return scored.sort((a, b) => b.s - a.s).slice(0, topK).map((x) => x.n);
  }

  /** Meetings an entity participates in / discusses (chronological handled by caller via meetings.json). */
  meetingsForEntity(entityId: string): string[] {
    const out = new Set<string>();
    for (const e of this.outByNode.get(entityId) || []) {
      if (e.kind === "entity-meeting") out.add(e.target);
    }
    for (const e of this.inByNode.get(entityId) || []) {
      if (e.kind === "meeting-entity") out.add(e.source);
    }
    return [...out];
  }

  /** N-hop neighborhood of a node: returns nodes + edges reachable within `hops`. */
  expand(seedIds: string[], hops: number, relFilter?: string[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const seen = new Set<string>(seedIds);
    const edges: GraphEdge[] = [];
    const seenEdges = new Set<GraphEdge>(); // an edge is reachable from both ends; report it once
    let frontier = [...seedIds];
    for (let h = 0; h < hops; h++) {
      const next: string[] = [];
      for (const id of frontier) {
        const adj = [...(this.outByNode.get(id) || []), ...(this.inByNode.get(id) || [])];
        for (const e of adj) {
          if (relFilter && !relFilter.includes(e.rel)) continue;
          if (seenEdges.has(e)) continue;
          seenEdges.add(e);
          edges.push(e);
          for (const nb of [e.source, e.target]) {
            if (!seen.has(nb)) { seen.add(nb); next.push(nb); }
          }
        }
      }
      frontier = next;
    }
    const nodes = [...seen].map((id) => this.nodes.get(id)).filter(Boolean) as GraphNode[];
    return { nodes, edges };
  }
}

let _g: GraphStore | null = null;
export function getGraph(): GraphStore {
  if (!_g) _g = GraphStore.load();
  return _g;
}
