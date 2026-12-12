import json
import math
from pathlib import Path

import numpy as np

from meetgraph.ir_metrics import Judgment, bootstrap_ci, ndcg_at_k, recall_at_k, reciprocal_rank
from meetgraph.retrieval import BM25, cosine_rows, rrf
from meetgraph.text import CHARS_PER_CHUNK, OVERLAP, chunk_meeting, fnv1a32, hash_embed, split_text, tokenize

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "hash_embed.json").read_text())


def test_tokenize_drops_stopwords_punctuation_and_single_chars():
    assert tokenize("The CSV-export, a b of Q1!") == ["csv", "export", "q1"]


def test_split_text_short_and_long():
    assert split_text("  short   text ") == ["short text"]
    assert split_text("") == []
    long = ("This is a sentence about billing. " * 200).strip()
    parts = split_text(long)
    assert len(parts) > 1
    assert all(len(p) <= CHARS_PER_CHUNK for p in parts)
    # consecutive windows overlap by roughly OVERLAP characters
    assert parts[0][-50:] in long and parts[1][: OVERLAP // 2] in parts[0]


def test_chunk_ids_are_stable():
    cs = chunk_meeting("m1", "notes body", "A: hello")
    assert [c.id for c in cs] == ["m1::notes::0", "m1::transcript::0"]


def test_fnv1a_known_values():
    for s, h in FIXTURE["fnv1a32"].items():
        assert fnv1a32(s) == h


def test_hash_embed_matches_fixture_and_is_unit_length():
    for case in FIXTURE["cases"]:
        v = hash_embed(case["text"], FIXTURE["dim"])
        assert tokenize(case["text"]) == case["tokens"]
        nz = {str(i): x for i, x in enumerate(v) if x != 0}
        assert nz.keys() == case["nonzero"].keys()
        for k, x in case["nonzero"].items():
            assert math.isclose(nz[k], x, abs_tol=1e-8)
        if nz:
            assert math.isclose(sum(x * x for x in v), 1.0, rel_tol=1e-9)


def test_hash_embed_similarity_is_lexical():
    a, b, c = (np.array(hash_embed(t)) for t in ("billing migration date", "billing migration cut-over date", "team lunch menu"))
    assert a @ b > a @ c


def test_bm25_ranks_matching_doc_first():
    bm = BM25(["the export job failed", "pricing for schools", "export export pagination"])
    hits = bm.search("export pagination", 3)
    assert hits[0][0] == 2 and {i for i, _ in hits} == {0, 2}
    assert bm.search("nothing matches", 3) == []


def test_rrf_rewards_agreement():
    fused = rrf([["a", "b", "c"], ["b", "a", "d"]], k=60)
    assert [i for i, _ in fused][:2] in (["a", "b"], ["b", "a"])
    assert dict(fused)["d"] < dict(fused)["a"]
    assert math.isclose(dict(fused)["c"], 1 / 63)


def test_cosine_rows_handles_zero_rows():
    sims = cosine_rows(np.array([1.0, 0.0]), np.array([[1.0, 0.0], [0.0, 0.0], [0.0, 2.0]]))
    assert np.allclose(sims, [1.0, 0.0, 0.0])


def test_ir_metrics():
    j = Judgment(["x", "g1", "y", "g2"], {"g1": 1.0, "g2": 1.0})
    assert recall_at_k(j, 2) == 0.5 and recall_at_k(j, 4) == 1.0
    assert reciprocal_rank(j) == 0.5
    assert 0 < ndcg_at_k(j, 10) < 1
    ci = bootstrap_ci([j, Judgment(["g"], {"g": 1.0})], reciprocal_rank, iters=200)
    assert ci["lo"] <= ci["mean"] <= ci["hi"] and ci["mean"] == 0.75
