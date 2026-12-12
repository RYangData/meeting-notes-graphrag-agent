"""LLM-as-judge for answer quality: four separate 1-5 scores (not blended into one number)."""
from __future__ import annotations

from . import providers
from .extract import parse_json_object

AXES = ("faithfulness", "answers_question", "conciseness", "citations")

JUDGE_SYSTEM = """You are a strict evaluator of an AI meeting analyst's answer. Score each axis from 1 to 5 (5 is best). Be calibrated and critical.

- faithfulness: are the claims supported by the retrieved meetings listed below? 1 = fabricated, 5 = fully supported.
- answers_question: does it directly and completely answer what was asked? 1 = evasive or off-topic, 5 = complete.
- conciseness: is it appropriately short, without padding? 1 = bloated, 5 = tight.
- citations: does it cite specific meetings as [Title - date] where it makes factual claims? 1 = none, 5 = well cited.

Reply with JSON only: {"faithfulness":N,"answers_question":N,"conciseness":N,"citations":N,"comment":"at most 15 words"}"""


def judge(query: str, answer: str, context: str = "") -> dict:
    prompt = f"Question: {query}\n\nRetrieved meetings (titles, dates, excerpts):\n{context or '(not provided)'}\n\nAnswer:\n{answer}"
    obj = parse_json_object(providers.chat(prompt, system=JUDGE_SYSTEM, max_tokens=1000))
    if not obj:
        return {k: None for k in AXES}
    return {k: obj.get(k) if isinstance(obj.get(k), (int, float)) else None for k in AXES} | {"comment": obj.get("comment", "")}


def aggregate(rows: list[dict]) -> dict:
    out = {}
    for k in AXES:
        vals = [r[k] for r in rows if isinstance(r.get(k), (int, float))]
        out[k] = round(sum(vals) / len(vals), 2) if vals else None
    return out
