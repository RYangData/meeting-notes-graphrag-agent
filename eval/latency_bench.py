"""Latency bench for the LLM subtasks on the request path: compare the main model with the fast model
on latency AND quality, so a subtask moves to the faster model only where quality holds.

    python eval/latency_bench.py              # uses LLM_PROVIDER and its main/fast models

Subtasks and their quality checks:
  triage   intent classification on a labelled mini-set            -> accuracy
  hyde     hypothetical note generation                             -> share of usable outputs (> 40 chars)
  planner  question decomposition into a JSON array of sub-queries  -> share of valid JSON arrays
  judge    LLM-judge scoring of three fixed answers                 -> mean absolute difference vs the main model
Decision rule: triage accuracy within 0.05 of the main model; hyde/planner >= 0.9; judge MAE <= 0.75.
Needs a model key. Writes eval/results/latency.md.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from meetgraph import providers  # noqa: E402
from meetgraph.extract import parse_json_object  # noqa: E402

TRIAGE_SYS = """Classify the user's message into exactly one intent. Reply with the single word only.
- conversational: greetings, thanks, "what can you do", small talk, general knowledge.
- system: questions about how the assistant, its index, retrieval or tools work.
- corpus: needs facts, history or themes from the meetings."""
TRIAGE_SET = [
    ("hey there", "conversational"), ("thanks, that helps!", "conversational"),
    ("what can you do?", "conversational"), ("what does SSO stand for?", "conversational"),
    ("how does your retrieval pipeline work?", "system"), ("explain the meeting index", "system"),
    ("what data can you see?", "system"), ("why did you miss that meeting?", "system"),
    ("what did people say about pricing?", "corpus"), ("how has our relationship with Calder Logistics evolved?", "corpus"),
    ("what were the action items from the last standup?", "corpus"), ("when is the billing migration cut-over?", "corpus"),
]
HYDE_SYS = "Write a 2-4 sentence hypothetical meeting note that would answer the question. Output only the note."
PLANNER_SYS = "Decompose the question into 1-4 independent retrieval sub-questions. Reply with a JSON array of strings only."
QUERIES = [q for q, label in TRIAGE_SET if label == "corpus"] + [
    "compare how Calder Logistics and Ostrava Health feel about pricing",
    "what is the history of the audit log retention request?",
]
JUDGE_SYS = 'Score the answer 1-5 on each axis. Reply with JSON only: {"faithfulness":N,"answers_question":N,"conciseness":N,"citations":N}'
JUDGE_SAMPLES = [
    ("When is the billing cut-over?", "It moved from 2 March to 6 April 2026 [Billing migration go/no-go review - 2026-02-16]."),
    ("How has Calder Logistics developed?", "Kickoff in January for 140 seats [Calder Logistics onboarding kickoff - 2026-01-08]; by February SSO was live with 120 active seats [Calder Logistics check-in - 2026-02-10]."),
    ("What is the team culture like?", "I think the culture is probably fine and people seem happy."),  # weak answer on purpose
]


def timed(fn):
    t0 = time.time()
    out = fn()
    return out, time.time() - t0


def stats(lats: list[float]) -> dict:
    return {"p50_ms": int(np.percentile(lats, 50) * 1000), "mean_ms": int(np.mean(lats) * 1000)}


def bench() -> dict:
    rep: dict = {}
    for name, fast in (("main", False), ("fast", True)):
        lats, correct = [], 0
        for msg, gold in TRIAGE_SET:
            out, dt = timed(lambda: providers.chat(msg, system=TRIAGE_SYS, max_tokens=500, fast=fast))
            lats.append(dt)
            correct += gold in out.strip().lower()
        rep.setdefault("triage", {})[name] = {**stats(lats), "quality": round(correct / len(TRIAGE_SET), 3)}

        lats, ok = [], 0
        for q in QUERIES:
            out, dt = timed(lambda: providers.chat(q, system=HYDE_SYS, max_tokens=1000, fast=fast))
            lats.append(dt)
            ok += len(out.strip()) > 40
        rep.setdefault("hyde", {})[name] = {**stats(lats), "quality": round(ok / len(QUERIES), 3)}

        lats, ok = [], 0
        for q in QUERIES:
            out, dt = timed(lambda: providers.chat(q, system=PLANNER_SYS, max_tokens=1000, fast=fast))
            lats.append(dt)
            s = out.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
            try:
                arr = json.loads(s)
                ok += isinstance(arr, list) and bool(arr)
            except json.JSONDecodeError:
                pass
        rep.setdefault("planner", {})[name] = {**stats(lats), "quality": round(ok / len(QUERIES), 3)}

        lats, scores = [], []
        for q, ans in JUDGE_SAMPLES:
            out, dt = timed(lambda: providers.chat(f"Q: {q}\nA: {ans}", system=JUDGE_SYS, max_tokens=1000, fast=fast))
            lats.append(dt)
            d = parse_json_object(out) or {}
            scores.append([d.get(k) for k in ("faithfulness", "answers_question", "conciseness", "citations")])
        rep.setdefault("judge", {})[name] = {**stats(lats), "scores": scores}

    diffs = [abs(a - b) for ra, rb in zip(rep["judge"]["fast"]["scores"], rep["judge"]["main"]["scores"])
             for a, b in zip(ra, rb) if isinstance(a, (int, float)) and isinstance(b, (int, float))]
    rep["judge"]["main"]["quality"] = 0.0
    rep["judge"]["fast"]["quality"] = round(float(np.mean(diffs)), 2) if diffs else None
    return rep


def passes(task: str, main: dict, fast: dict) -> bool:
    q = fast["quality"]
    if q is None:
        return False
    if task == "judge":
        return q <= 0.75
    if task == "triage":
        return q >= main["quality"] - 0.05
    return q >= 0.9


def main() -> int:
    rep = bench()
    labels = {"triage": "accuracy", "hyde": "usable", "planner": "valid JSON", "judge": "MAE vs main"}
    lines = [f"Latency bench, provider `{providers.llm_provider()}`: main `{providers.model_name()}` vs fast `{providers.model_name(fast=True)}`.", "",
             "| subtask | model | p50 | mean | quality | fast model meets tolerance? |", "|---|---|---|---|---|---|"]
    for task, v in rep.items():
        verdict = "yes" if passes(task, v["main"], v["fast"]) else "no"
        for name in ("main", "fast"):
            lines.append(f"| {task} | {name} | {v[name]['p50_ms']} ms | {v[name]['mean_ms']} ms | "
                         f"{labels[task]}={v[name]['quality']} | {verdict if name == 'fast' else ''} |")
    md = "\n".join(lines) + "\n"
    out = ROOT / "eval" / "results"
    out.mkdir(parents=True, exist_ok=True)
    (out / "latency.md").write_text(md)
    (out / "latency.json").write_text(json.dumps(rep, indent=1))
    print(md)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
