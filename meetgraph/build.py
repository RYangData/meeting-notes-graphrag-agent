"""Index a folder of meetings into the static artifacts the app serves.

    python -m meetgraph.build --input sample_data/meetings --out artifacts
    python -m meetgraph.build --input my_meetings --out artifacts --schema my_schema.json

Steps: load -> chunk -> embed chunks -> deterministic graph -> LLM extraction (cached; skipped
with --no-extract) -> merge + temporal edges -> embed graph nodes -> write artifacts/.

Outputs (all under --out):
  index.json               meetings + chunk metadata + the embedding spec
  embeddings.bin           float32 chunk vectors, row i = chunks[i]
  graph.json               schema, nodes, typed edges
  entity_embeddings.bin    float32 node vectors; entity_emb_ids.json gives the row order
  extraction_cache/        one JSON per (meeting, prompt, model), reused on re-runs
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from . import providers
from .extract import extract_all
from .graph import build_graph, entity_embedding_text, export_graph
from .loader import load_meetings
from .schema import load_schema
from .text import chunk_meeting


class EmbedCache:
    """Disk cache of vectors keyed by (embedding spec, purpose, text) so re-indexing only embeds new text."""

    def __init__(self, path: Path, spec: providers.EmbedSpec):
        self.path, self.spec = path, spec
        self.data: dict[str, list[float]] = json.loads(path.read_text()) if path.exists() else {}

    def key(self, text: str) -> str:
        return hashlib.sha1(f"{self.spec.provider}|{self.spec.model}|{self.spec.dim}|{text}".encode()).hexdigest()

    def embed(self, texts: list[str], batch: int = 96) -> np.ndarray:
        todo = list(dict.fromkeys(t for t in texts if self.key(t) not in self.data))
        for i in range(0, len(todo), batch):
            part = todo[i:i + batch]
            for t, v in zip(part, providers.embed(self.spec, part, "document")):
                self.data[self.key(t)] = v
            if self.spec.provider != "hash":
                self.path.write_text(json.dumps(self.data))
        rows = [self.data[self.key(t)] for t in texts]
        return np.asarray(rows, dtype=np.float32).reshape(len(texts), self.spec.dim)


def meeting_json(m) -> dict:
    return {"id": m.id, "title": m.title, "date": m.date, "tags": m.tags, "organizations": m.organizations,
            "attendees": [{"name": p.name, "email": p.email, "organization": p.organization, "role": p.role} for p in m.attendees],
            "notes": m.notes, "transcript": m.transcript}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True, help="folder of meeting files (.json / .md)")
    ap.add_argument("--out", default="artifacts", help="output folder (default: artifacts)")
    ap.add_argument("--schema", default=None, help="graph schema JSON (default: config/schema.default.json)")
    ap.add_argument("--no-extract", action="store_true", help="skip LLM extraction; build only the deterministic graph")
    ap.add_argument("--concurrency", type=int, default=6, help="parallel extraction calls")
    args = ap.parse_args(argv)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    schema = load_schema(args.schema)
    spec = providers.embed_spec_from_env()

    meetings = load_meetings(args.input)
    if not meetings:
        print(f"no meetings found in {args.input}", file=sys.stderr)
        return 1
    chunks = [c for m in meetings for c in chunk_meeting(m.id, m.notes, m.transcript)]
    print(f"{len(meetings)} meetings, {len(chunks)} chunks; embeddings: {spec.provider}/{spec.model} ({spec.dim}d)")

    cache = EmbedCache(out / "embed_cache.json", spec)
    cache.embed([c.text for c in chunks]).tofile(out / "embeddings.bin")

    extractions: dict[str, dict] = {}
    if args.no_extract:
        print("skipping LLM extraction (--no-extract): graph has people, organisations and temporal links only")
    else:
        print(f"extracting with {providers.llm_provider()} / {providers.model_name()} …")
        extractions = extract_all(meetings, schema, out / "extraction_cache", args.concurrency)

    g = build_graph(meetings, extractions, schema)
    nodes = sorted(g.nodes.values(), key=lambda n: n.id)
    node_vecs = cache.embed([entity_embedding_text(n) for n in nodes]) if nodes else np.zeros((0, spec.dim), np.float32)
    node_vecs.tofile(out / "entity_embeddings.bin")
    (out / "entity_emb_ids.json").write_text(json.dumps([n.id for n in nodes]))
    (out / "graph.json").write_text(json.dumps(export_graph(g, schema, [n.id for n in nodes])))

    index = {
        "builtAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "embedding": spec.as_dict(),
        "meetings": [meeting_json(m) for m in meetings],
        "chunks": [{"id": c.id, "meetingId": c.meeting_id, "kind": c.kind, "ord": c.ord, "text": c.text} for c in chunks],
    }
    (out / "index.json").write_text(json.dumps(index))
    by_type: dict[str, int] = {}
    for n in nodes:
        by_type[n.type] = by_type.get(n.type, 0) + 1
    print(f"graph: {len(nodes)} nodes {by_type}, {len(g.edges)} edges; hubs dropped: {g.hubs or 'none'}")
    print(f"wrote {out}/index.json, embeddings.bin, graph.json, entity_embeddings.bin")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
