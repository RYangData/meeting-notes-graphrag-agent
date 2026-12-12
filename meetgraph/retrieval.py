"""Python twin of the app's retrieval (app/src/lib/retrieval/*, app/src/lib/graph/*), over the same
artifacts, so the eval harness scores exactly what the app serves.

  dense   mean of each meeting's top-3 chunk cosines
  bm25    BM25 over chunks, deduplicated to meetings
  hybrid  Reciprocal Rank Fusion of dense and bm25, then optional cross-encoder rerank of the top C
  graph   resolve an entity/topic to graph nodes, return every meeting linked to them (chronological)
"""
from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import providers
from .text import tokenize

RRF_K = int(os.environ.get("RRF_K", "60"))
POOL_SIZE = int(os.environ.get("POOL_SIZE", "50"))
RERANK_TOP_C = int(os.environ.get("RERANK_TOP_C", "40"))


class BM25:
    K1, B = 1.5, 0.75

    def __init__(self, docs: list[str]):
        self.toks = [tokenize(d) for d in docs]
        self.dl = [len(t) for t in self.toks]
        self.avg = sum(self.dl) / len(self.dl) if self.dl else 0.0
        df: dict[str, int] = {}
        for t in self.toks:
            for w in set(t):
                df[w] = df.get(w, 0) + 1
        n = len(docs)
        self.idf = {w: math.log(1 + (n - d + 0.5) / (d + 0.5)) for w, d in df.items()}
        self.tf: list[dict[str, int]] = []
        for t in self.toks:
            tf: dict[str, int] = {}
            for w in t:
                tf[w] = tf.get(w, 0) + 1
            self.tf.append(tf)

    def search(self, query: str, n: int) -> list[tuple[int, float]]:
        q = set(tokenize(query))
        scores = []
        for i, tf in enumerate(self.tf):
            if not self.dl[i]:
                continue
            s = 0.0
            for w in q:
                f = tf.get(w)
                if f:
                    s += self.idf.get(w, 0.0) * (f * (self.K1 + 1)) / (f + self.K1 * (1 - self.B + self.B * self.dl[i] / self.avg))
            if s > 0:
                scores.append((i, s))
        scores.sort(key=lambda x: -x[1])
        return scores[:n]


def rrf(lists: list[list[str]], k: int = RRF_K) -> list[tuple[str, float]]:
    scores: dict[str, float] = {}
    for lst in lists:
        for rank, id_ in enumerate(lst):
            scores[id_] = scores.get(id_, 0.0) + 1.0 / (k + rank + 1)
    return sorted(scores.items(), key=lambda x: -x[1])


def cosine_rows(q: np.ndarray, mat: np.ndarray) -> np.ndarray:
    qn = q / (np.linalg.norm(q) + 1e-12)
    norms = np.linalg.norm(mat, axis=1)
    norms[norms == 0] = 1.0
    return (mat @ qn) / norms


@dataclass
class Artifacts:
    meetings: list[dict]
    chunks: list[dict]
    chunk_vecs: np.ndarray
    spec: providers.EmbedSpec
    graph: dict
    node_ids: list[str]
    node_vecs: np.ndarray

    @classmethod
    def load(cls, folder: str | Path) -> "Artifacts":
        d = Path(folder)
        index = json.loads((d / "index.json").read_text())
        e = index["embedding"]
        spec = providers.EmbedSpec(e["provider"], e["model"], int(e["dim"]))
        vecs = np.fromfile(d / "embeddings.bin", dtype=np.float32).reshape(len(index["chunks"]), spec.dim)
        node_ids = json.loads((d / "entity_emb_ids.json").read_text())
        node_vecs = np.fromfile(d / "entity_embeddings.bin", dtype=np.float32).reshape(len(node_ids), spec.dim)
        return cls(index["meetings"], index["chunks"], vecs, spec, json.loads((d / "graph.json").read_text()), node_ids, node_vecs)


class Retriever:
    def __init__(self, art: Artifacts):
        self.art = art
        self.bm25 = BM25([c["text"] for c in art.chunks])
        self.chunk_mids = [c["meetingId"] for c in art.chunks]
        self.by_id = {m["id"]: m for m in art.meetings}
        self.nodes = {n["id"]: n for n in art.graph["nodes"]}
        self.node_row = {nid: i for i, nid in enumerate(art.node_ids)}
        self.meetings_of: dict[str, set[str]] = {}
        for e in art.graph["edges"]:
            if e["kind"] == "entity-meeting":
                self.meetings_of.setdefault(e["source"], set()).add(e["target"])
            elif e["kind"] == "meeting-entity":
                self.meetings_of.setdefault(e["target"], set()).add(e["source"])

    def embed_query(self, text: str) -> np.ndarray:
        return np.asarray(providers.embed(self.art.spec, [text], "query")[0], dtype=np.float32)

    def dense(self, qv: np.ndarray, pool: int = POOL_SIZE) -> list[str]:
        sims = cosine_rows(qv, self.art.chunk_vecs)
        per: dict[str, list[float]] = {}
        for mid, s in zip(self.chunk_mids, sims):
            per.setdefault(mid, []).append(float(s))
        scored = [(mid, sum(sorted(ss, reverse=True)[:3]) / min(3, len(ss))) for mid, ss in per.items()]
        scored.sort(key=lambda x: -x[1])
        return [m for m, _ in scored[:pool]]

    def lexical(self, query: str, pool: int = POOL_SIZE) -> list[str]:
        out: list[str] = []
        for i, _ in self.bm25.search(query, pool * 3):
            mid = self.chunk_mids[i]
            if mid not in out:
                out.append(mid)
            if len(out) >= pool:
                break
        return out

    def hybrid(self, query: str, qv: np.ndarray | None = None, rerank: bool | None = None, limit: int = 25) -> list[str]:
        qv = self.embed_query(query) if qv is None else qv
        fused = [m for m, _ in rrf([self.dense(qv), self.lexical(query)])]
        do_rerank = (providers.rerank_provider() != "none") if rerank is None else rerank
        if not do_rerank or len(fused) < 2:
            return fused[:limit]
        cand = fused[:RERANK_TOP_C]
        docs = [f"{self.by_id[m]['title']}\n{self.by_id[m]['notes']}"[:4000] for m in cand]
        ranked = providers.rerank(query, docs, len(cand))
        return [cand[i] for i, _ in ranked if 0 <= i < len(cand)][:limit]

    def resolve(self, name: str, types: list[str], qv: np.ndarray | None = None, min_sim: float = 0.42) -> list[str]:
        """Substring match on node labels, plus vector match against node embeddings."""
        q = name.lower().strip()
        hits = [n["id"] for n in self.nodes.values() if n["type"] in types and (q in n["label"].lower() or n["label"].lower() in q)]
        if qv is not None and len(self.art.node_ids):
            sims = cosine_rows(qv, self.art.node_vecs)
            for i in np.argsort(-sims)[:10]:
                nid = self.art.node_ids[i]
                if sims[i] >= min_sim and self.nodes.get(nid, {}).get("type") in types and nid not in hits:
                    hits.append(nid)
        return hits

    def graph(self, anchor: dict | None, query: str, limit: int = 60) -> list[str]:
        schema = self.art.graph["schema"]
        if anchor and anchor.get("type") in ("person", "organization"):
            types = ["Person"] if anchor["type"] == "person" else ["Organization", "Customer"]
            ids = self.resolve(anchor["value"], types)
        elif anchor and anchor.get("value"):
            ids = self.resolve(anchor["value"], schema["subjectTypes"], self.embed_query(anchor["value"]))
        else:
            ids = []
        mids = sorted({m for nid in ids for m in self.meetings_of.get(nid, set())},
                      key=lambda m: self.by_id.get(m, {}).get("date", ""))
        return mids[:limit]
