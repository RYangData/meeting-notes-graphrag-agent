"""Build the knowledge graph in memory and export it as static JSON for the app.

Layers:
  1. deterministic anchors: Person (attendees) and Organization (attendee organisations), with
     ATTENDED / PARTICIPATED_IN membership edges. Organisations present in more than
     ``hub_threshold`` of meetings (usually the host organisation) are dropped as uninformative hubs.
  2. LLM-extracted subject nodes (the schema's entity types), merged across meetings by exact and
     fuzzy label match, linked to their meetings with the type's ``meeting_rel``.
  3. synthesized temporal edges: FOLLOWS_UP chains consecutive meetings of the same entity, and
     SUPERSEDES links a later decision to the earlier one about the same project/topic.
"""
from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field

from rapidfuzz import fuzz

from .loader import Meeting
from .schema import Schema, classify_meeting, slug


@dataclass
class Node:
    id: str
    type: str
    label: str
    description: str = ""
    meetings: set[str] = field(default_factory=set)


@dataclass
class Graph:
    nodes: dict[str, Node] = field(default_factory=dict)
    edges: list[dict] = field(default_factory=list)  # {source, rel, target, kind}
    hubs: list[str] = field(default_factory=list)
    meeting_types: dict[str, str] = field(default_factory=dict)

    def add_edge(self, source: str, rel: str, target: str, kind: str) -> None:
        self.edges.append({"source": source, "rel": rel, "target": target, "kind": kind})


def canonical_org(name: str) -> str:
    s = name.lower().strip()
    s = re.sub(r"\.(com|so|ai|io|co|org|net|dev|example)\b", "", s)
    s = re.sub(r"\b(inc|llc|ltd|limited|gmbh|plc|corp|corporation|group|labs|technologies|technology)\b", "", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def person_key(name: str, email: str | None) -> str:
    return "person:" + (email or name).lower().strip()


def add_anchors(g: Graph, meetings: list[Meeting], schema: Schema) -> None:
    orgs: dict[str, dict] = {}
    for m in meetings:
        g.meeting_types[m.id] = classify_meeting(schema, m.title, m.tags)
        for p in m.attendees:
            pid = person_key(p.name, p.email)
            node = g.nodes.setdefault(pid, Node(pid, "Person", p.name, p.role or ""))
            node.meetings.add(m.id)
        for o in m.organizations:
            key = canonical_org(o)
            if key:
                d = orgs.setdefault(key, {"variants": set(), "meetings": set()})
                d["variants"].add(o)
                d["meetings"].add(m.id)
    total = len(meetings) or 1
    for key, d in orgs.items():
        if len(d["meetings"]) / total > schema.hub_threshold and len(meetings) > 1:
            g.hubs.append(sorted(d["variants"])[0])
            continue
        oid = "org:" + key
        label = sorted(d["variants"], key=lambda v: (-len(v), v))[0]
        g.nodes[oid] = Node(oid, "Organization", label, "", set(d["meetings"]))
    for n in list(g.nodes.values()):
        rel = "ATTENDED" if n.type == "Person" else "PARTICIPATED_IN"
        for mid in sorted(n.meetings):
            g.add_edge(n.id, rel, mid, "entity-meeting")


def _norm_label(s: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", s.lower()).strip()


def add_extractions(g: Graph, extractions: dict[str, dict], schema: Schema) -> None:
    """Merge per-meeting extractions into subject nodes + meeting/entity edges."""
    subj: dict[str, Node] = {}
    meeting_edges: list[tuple[str, str, str]] = []
    entity_edges: list[tuple[str, str, str]] = []
    for mid in sorted(extractions):
        ex = extractions[mid]
        tmp: dict[str, str] = {}
        for i, nd in enumerate(ex.get("nodes", [])):
            et = schema.type(nd["type"])
            if et is None:
                continue
            nid = f"{et.name.lower()}:{mid}:{i}" if et.per_meeting else f"{et.name.lower()}:{slug(nd['label'])}"
            tmp[nd["temp_id"]] = nid
            node = subj.setdefault(nid, Node(nid, et.name, nd["label"], nd.get("description", "")))
            node.meetings.add(mid)
            meeting_edges.append((mid, et.meeting_rel, nid))
        for ed in ex.get("edges", []):
            s, t = tmp.get(ed["source_temp_id"]), tmp.get(ed["target_temp_id"])
            if s and t:
                entity_edges.append((s, ed["type"], t))

    # fuzzy merge of near-duplicate labels within each mergeable type (most-mentioned node wins)
    merged: dict[str, str] = {}
    for et in schema.entity_types:
        if et.per_meeting:
            continue
        ids = sorted((n for n in subj.values() if n.type == et.name), key=lambda n: (-len(n.meetings), n.id))
        canon: list[Node] = []
        by_norm: dict[str, Node] = {}
        for n in ids:
            hit = by_norm.get(_norm_label(n.label))
            if hit is None:
                hit = next((c for c in canon if fuzz.token_set_ratio(n.label.lower(), c.label.lower()) >= schema.fuzzy_merge_threshold), None)
            if hit is not None:
                merged[n.id] = hit.id
                hit.meetings |= n.meetings
            else:
                canon.append(n)
                by_norm[_norm_label(n.label)] = n
    for nid in merged:
        subj.pop(nid, None)
    resolve = lambda x: merged.get(x, x)  # noqa: E731

    g.nodes.update(subj)
    seen: set[tuple] = set()
    for mid, rel, nid in meeting_edges:
        key = (mid, rel, resolve(nid))
        if key[2] in subj and key not in seen:
            seen.add(key)
            g.add_edge(mid, rel, key[2], "meeting-entity")
    for s, rel, t in entity_edges:
        key = (resolve(s), rel, resolve(t))
        if key[0] in subj and key[2] in subj and key[0] != key[2] and key not in seen:
            seen.add(key)
            g.add_edge(key[0], rel, key[2], "entity-entity")


def add_temporal(g: Graph, meeting_dates: dict[str, str], schema: Schema) -> None:
    pairs: set[tuple[str, str]] = set()
    for n in g.nodes.values():
        if n.type not in schema.follows_up_types:
            continue
        ordered = sorted((m for m in n.meetings if meeting_dates.get(m)), key=lambda m: (meeting_dates[m], m))
        pairs.update(zip(ordered, ordered[1:]))
    for a, b in sorted(pairs):
        g.add_edge(a, "FOLLOWS_UP", b, "meeting-meeting")

    sup = schema.supersedes
    if not sup:
        return
    by_anchor: dict[str, list[str]] = defaultdict(list)
    for e in g.edges:
        if e["kind"] == "entity-entity" and e["rel"] == sup.get("via"):
            src, dst = g.nodes.get(e["source"]), g.nodes.get(e["target"])
            if src and dst and src.type == sup.get("type") and dst.type in sup.get("anchor_types", []):
                by_anchor[dst.id].append(src.id)

    def first_date(nid: str) -> str:
        return min((meeting_dates.get(m, "") for m in g.nodes[nid].meetings), default="")

    for anchor in sorted(by_anchor):
        ordered = sorted(set(by_anchor[anchor]), key=lambda d: (first_date(d), d))
        for older, newer in zip(ordered, ordered[1:]):
            if first_date(older) and first_date(older) < first_date(newer):
                g.add_edge(newer, "SUPERSEDES", older, "entity-entity")


def build_graph(meetings: list[Meeting], extractions: dict[str, dict], schema: Schema) -> Graph:
    g = Graph()
    add_anchors(g, meetings, schema)
    add_extractions(g, extractions, schema)
    add_temporal(g, {m.id: m.date for m in meetings}, schema)
    return g


def export_graph(g: Graph, schema: Schema, embedded_ids: list[str]) -> dict:
    emb = set(embedded_ids)
    return {
        "schema": schema.as_export(),
        "hubs": g.hubs,
        "meetingTypes": g.meeting_types,
        "nodes": [{"id": n.id, "type": n.type, "label": n.label, "description": n.description,
                   "meetingCount": len(n.meetings), "hasEmb": n.id in emb} for n in sorted(g.nodes.values(), key=lambda n: n.id)],
        "edges": g.edges,
    }


def entity_embedding_text(n: Node) -> str:
    return f"{n.type}: {n.label}. {n.description}".strip()
