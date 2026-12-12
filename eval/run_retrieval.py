"""Retrieval eval: score each strategy against the gold meetings of an eval set, with bootstrap 95% CIs.

    python eval/run_retrieval.py --artifacts artifacts --evalset eval/datasets/sample_evalset.json

Strategies: dense | bm25 | hybrid (RRF) | hybrid+rerank (when RERANK_PROVIDER is set) | graph | hybrid+graph.
Writes a Markdown table to eval/results/retrieval.md and the per-query rankings to eval/results/retrieval.json.
Only the query embeddings (and rerank, if enabled) call a provider; with EMBED_PROVIDER=hash it runs offline.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from meetgraph import providers  # noqa: E402
from meetgraph.ir_metrics import (Judgment, bootstrap_ci, ndcg_at_k, recall_at_k,  # noqa: E402
                                  reciprocal_rank, success_at_k)
from meetgraph.retrieval import Artifacts, Retriever, rrf  # noqa: E402

METRICS = {
    "R@5": lambda j: recall_at_k(j, 5),
    "R@10": lambda j: recall_at_k(j, 10),
    "Success@5": lambda j: success_at_k(j, 5),
    "MRR": reciprocal_rank,
    "nDCG@10": lambda j: ndcg_at_k(j, 10),
}


def run(artifacts: str, evalset: str) -> tuple[dict, list[dict]]:
    r = Retriever(Artifacts.load(artifacts))
    queries = json.loads(Path(evalset).read_text())["queries"]
    known = set(r.by_id)
    missing = sorted({g for q in queries for g in q["gold_meeting_ids"]} - known)
    if missing:
        raise SystemExit(f"gold ids not in the index (wrong artifacts for this eval set?): {missing[:5]}")
    strategies = ["dense", "bm25", "hybrid"] + (["hybrid+rerank"] if providers.rerank_provider() != "none" else []) + ["graph", "hybrid+graph"]
    rows = []
    for q in queries:
        qv = r.embed_query(q["query"])
        ranked = {"dense": r.dense(qv), "bm25": r.lexical(q["query"])}
        ranked["hybrid"] = r.hybrid(q["query"], qv, rerank=False)
        if "hybrid+rerank" in strategies:
            ranked["hybrid+rerank"] = r.hybrid(q["query"], qv, rerank=True)
        ranked["graph"] = r.graph(q.get("anchor"), q["query"])
        ranked["hybrid+graph"] = [m for m, _ in rrf([ranked["hybrid"], ranked["graph"]])] if ranked["graph"] else ranked["hybrid"]
        rows.append({"id": q["id"], "category": q["category"], "gold": q["gold_meeting_ids"], "ranked": ranked})

    results: dict = {"n": len(rows), "strategies": {}}
    for s in strategies:
        js = [Judgment(row["ranked"][s], {g: 1.0 for g in row["gold"]}) for row in rows]
        results["strategies"][s] = {name: bootstrap_ci(js, fn) for name, fn in METRICS.items()}
        by_cat: dict[str, float] = {}
        for cat in sorted({row["category"] for row in rows}):
            cj = [j for j, row in zip(js, rows) if row["category"] == cat]
            by_cat[cat] = sum(recall_at_k(j, 10) for j in cj) / len(cj)
        results["strategies"][s]["R@10 by category"] = by_cat
    return results, rows


def to_markdown(results: dict, spec: str, evalset: str) -> str:
    lines = [f"Retrieval eval on `{evalset}` (n={results['n']}), embeddings `{spec}`, rerank `{providers.rerank_provider()}`.",
             "Mean with bootstrap 95% CI.", "",
             "| strategy | " + " | ".join(METRICS) + " |", "|---|" + "---|" * len(METRICS)]
    for s, m in results["strategies"].items():
        cells = [f"{m[k]['mean']:.2f} [{m[k]['lo']:.2f}, {m[k]['hi']:.2f}]" for k in METRICS]
        lines.append(f"| {s} | " + " | ".join(cells) + " |")
    cats = sorted(next(iter(results["strategies"].values()))["R@10 by category"])
    lines += ["", "R@10 by category:", "", "| strategy | " + " | ".join(cats) + " |", "|---|" + "---|" * len(cats)]
    for s, m in results["strategies"].items():
        lines.append(f"| {s} | " + " | ".join(f"{m['R@10 by category'][c]:.2f}" for c in cats) + " |")
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--artifacts", default="artifacts")
    ap.add_argument("--evalset", default="eval/datasets/sample_evalset.json")
    ap.add_argument("--out", default="eval/results")
    args = ap.parse_args()
    results, rows = run(args.artifacts, args.evalset)
    art = Artifacts.load(args.artifacts)
    md = to_markdown(results, f"{art.spec.provider}/{art.spec.model}", args.evalset)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "retrieval.md").write_text(md)
    (out / "retrieval.json").write_text(json.dumps({"results": results, "queries": rows}, indent=1))
    print(md)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
