"""Text primitives shared by indexing, the eval harness and (mirrored in TypeScript) the app:
the BM25 tokenizer, chunking, and the offline hash embedder.

The TypeScript twins live in app/src/lib/retrieval/bm25.ts, app/src/lib/embeddings/hash.ts.
tests/fixtures/hash_embed.json pins the hash embedder so both sides stay identical.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass

STOPWORDS = frozenset(
    "the a an and or of to in is are was were be been being on for with as at by from this that these those "
    "it its his her their our your my we you they i he she them us".split()
)

CHARS_PER_CHUNK = 2400  # ~600 tokens
OVERLAP = 200  # ~50 tokens carried into the next chunk


def tokenize(text: str) -> list[str]:
    return [t for t in re.sub(r"[^a-z0-9\s]", " ", text.lower()).split() if len(t) > 1 and t not in STOPWORDS]


# ---------------------------------------------------------------- chunking

@dataclass
class Chunk:
    id: str  # "{meeting_id}::{kind}::{ord}"
    meeting_id: str
    kind: str  # "notes" | "transcript"
    ord: int
    text: str


def split_text(text: str, max_len: int = CHARS_PER_CHUNK, overlap: int = OVERLAP) -> list[str]:
    """Whitespace-normalise, then cut into ~max_len windows that prefer to end on a sentence."""
    clean = re.sub(r"\s+", " ", text).strip()
    if len(clean) <= max_len:
        return [clean] if clean else []
    out: list[str] = []
    start = 0
    while start < len(clean):
        end = min(start + max_len, len(clean))
        if end < len(clean):
            window = clean[start:end]
            last_stop = window.rfind(". ")
            if last_stop > max_len * 0.6:
                end = start + last_stop + 1
        out.append(clean[start:end].strip())
        if end >= len(clean):
            break
        start = end - overlap
    return out


def chunk_meeting(meeting_id: str, notes: str, transcript: str | None) -> list[Chunk]:
    chunks: list[Chunk] = []
    for kind, body in (("notes", notes), ("transcript", transcript or "")):
        for i, text in enumerate(split_text(body)):
            chunks.append(Chunk(id=f"{meeting_id}::{kind}::{i}", meeting_id=meeting_id, kind=kind, ord=i, text=text))
    return chunks


# ---------------------------------------------------------------- hash embedder

HASH_DIM = 512


def fnv1a32(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def hash_embed(text: str, dim: int = HASH_DIM) -> list[float]:
    """Deterministic, dependency-free bag-of-words embedding (feature hashing of unigrams + bigrams).

    It is lexical, not semantic: it exists so the pipeline, tests and sample data run offline with no
    API key. Use a real embedding provider (Cohere or Bedrock) for actual semantic retrieval.
    """
    toks = tokenize(text)
    feats: dict[str, int] = {}
    for t in toks:
        feats["w:" + t] = feats.get("w:" + t, 0) + 1
    for a, b in zip(toks, toks[1:]):
        k = f"b:{a}_{b}"
        feats[k] = feats.get(k, 0) + 1
    vec = [0.0] * dim
    for f in sorted(feats):
        h = fnv1a32(f)
        sign = -1.0 if (h >> 16) & 1 else 1.0
        vec[h % dim] += sign * (1.0 + math.log(feats[f]))
    norm = math.sqrt(sum(x * x for x in vec))
    return [x / norm for x in vec] if norm else vec
