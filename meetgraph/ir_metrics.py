"""Standard IR metrics over a ranked list and a set of relevant ids (multi-relevant, graded nDCG),
plus bootstrap 95% confidence intervals. The TypeScript app does not need these; they are eval-only."""
from __future__ import annotations
import math
from dataclasses import dataclass
import numpy as np


@dataclass
class Judgment:
    ranked: list[str]            # retrieved ids, best first
    relevant: dict[str, float]   # relevant id -> graded relevance (>=1); binary uses 1


def precision_at_k(j: Judgment, k: int) -> float:
    if k == 0:
        return 0.0
    top = j.ranked[:k]
    return sum(1 for x in top if x in j.relevant) / k


def recall_at_k(j: Judgment, k: int) -> float:
    total = len(j.relevant)
    if total == 0:
        return 0.0
    top = j.ranked[:k]
    return sum(1 for x in top if x in j.relevant) / total


def success_at_k(j: Judgment, k: int) -> float:
    return 1.0 if any(x in j.relevant for x in j.ranked[:k]) else 0.0


def reciprocal_rank(j: Judgment) -> float:
    for i, x in enumerate(j.ranked):
        if x in j.relevant:
            return 1.0 / (i + 1)
    return 0.0


def average_precision(j: Judgment) -> float:
    total = len(j.relevant)
    if total == 0:
        return 0.0
    hits = 0
    s = 0.0
    for i, x in enumerate(j.ranked):
        if x in j.relevant:
            hits += 1
            s += hits / (i + 1)
    return s / total


def ndcg_at_k(j: Judgment, k: int) -> float:
    dcg = 0.0
    for i, x in enumerate(j.ranked[:k]):
        g = j.relevant.get(x, 0.0)
        if g > 0:
            dcg += g / math.log2(i + 2)
    grades = sorted(j.relevant.values(), reverse=True)[:k]
    idcg = sum(g / math.log2(i + 2) for i, g in enumerate(grades))
    return dcg / idcg if idcg else 0.0


def f1_at_k(j: Judgment, k: int) -> float:
    p, r = precision_at_k(j, k), recall_at_k(j, k)
    return 2 * p * r / (p + r) if (p + r) else 0.0


def aggregate(js: list[Judgment]) -> dict:
    n = len(js) or 1
    mean = lambda f: sum(f(j) for j in js) / n
    return {
        "n": len(js),
        "p1": mean(lambda j: precision_at_k(j, 1)),
        "p5": mean(lambda j: precision_at_k(j, 5)),
        "p10": mean(lambda j: precision_at_k(j, 10)),
        "r1": mean(lambda j: recall_at_k(j, 1)),
        "r5": mean(lambda j: recall_at_k(j, 5)),
        "r10": mean(lambda j: recall_at_k(j, 10)),
        "f1_10": mean(lambda j: f1_at_k(j, 10)),
        "success5": mean(lambda j: success_at_k(j, 5)),
        "success10": mean(lambda j: success_at_k(j, 10)),
        "mrr": mean(reciprocal_rank),
        "map": mean(average_precision),
        "ndcg10": mean(lambda j: ndcg_at_k(j, 10)),
    }


def bootstrap_ci(js: list[Judgment], metric, iters: int = 1000, seed: int = 12345):
    rng = np.random.default_rng(seed)
    vals = np.array([metric(j) for j in js])
    base = float(vals.mean()) if len(vals) else 0.0
    idx = rng.integers(0, len(vals), size=(iters, len(vals)))
    means = vals[idx].mean(axis=1)
    return {"mean": base, "lo": float(np.percentile(means, 2.5)), "hi": float(np.percentile(means, 97.5))}


def fmt(m: dict) -> str:
    return (f"P@1={m['p1']:.3f} R@5={m['r5']:.3f} R@10={m['r10']:.3f} "
            f"MRR={m['mrr']:.3f} MAP={m['map']:.3f} nDCG@10={m['ndcg10']:.3f} F1@10={m['f1_10']:.3f}")
