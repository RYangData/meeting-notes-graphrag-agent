"""Schema-constrained LLM extraction: one call per meeting, cached on disk so re-runs are free."""
from __future__ import annotations

import concurrent.futures as cf
import hashlib
import json
from pathlib import Path

from . import providers
from .loader import Meeting
from .schema import Schema, extraction_system_prompt

MAX_INPUT_CHARS = 8000


def parse_json_object(raw: str) -> dict | None:
    """Tolerant JSON extraction: strip code fences, fall back to the outermost {...}."""
    s = raw.strip()
    if s.startswith("```"):
        s = s.split("\n", 1)[1] if "\n" in s else ""
        s = s.rsplit("```", 1)[0]
    try:
        obj = json.loads(s)
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError:
        pass
    i, j = s.find("{"), s.rfind("}")
    if 0 <= i < j:
        try:
            obj = json.loads(s[i:j + 1])
            return obj if isinstance(obj, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def clean_extraction(obj: dict | None, schema: Schema) -> dict:
    """Keep only nodes/edges whose types are in the schema and whose endpoints exist."""
    if not obj:
        return {"nodes": [], "edges": []}
    allowed = set(schema.type_names)
    nodes, ids = [], set()
    for n in obj.get("nodes") or []:
        if not isinstance(n, dict):
            continue
        label = str(n.get("label") or "").strip()
        tid = str(n.get("temp_id") or "").strip()
        if n.get("type") in allowed and label and tid and tid not in ids:
            ids.add(tid)
            nodes.append({"temp_id": tid, "type": n["type"], "label": label[:200],
                          "description": str(n.get("description") or "")[:300]})
    edges = []
    for e in obj.get("edges") or []:
        if not isinstance(e, dict):
            continue
        s, t, ty = e.get("source_temp_id"), e.get("target_temp_id"), e.get("type")
        if s in ids and t in ids and s != t and ty in schema.relation_types:
            edges.append({"source_temp_id": s, "target_temp_id": t, "type": ty})
    return {"nodes": nodes, "edges": edges}


def extraction_input(m: Meeting) -> str:
    body = m.notes or (m.transcript or "")
    return f"Meeting title: {m.title}\nDate: {m.date[:10]}\n\nNotes:\n{body[:MAX_INPUT_CHARS]}"


def cache_key(m: Meeting, system: str, model: str) -> str:
    h = hashlib.sha1()
    for part in (m.id, extraction_input(m), system, model):
        h.update(part.encode("utf-8"))
        h.update(b"\x00")
    return h.hexdigest()


def extract_meeting(m: Meeting, schema: Schema, cache_dir: Path) -> dict:
    system = extraction_system_prompt(schema)
    cf_path = cache_dir / f"{cache_key(m, system, providers.model_name())}.json"
    if cf_path.exists():
        return json.loads(cf_path.read_text())
    raw = providers.chat(extraction_input(m), system=system, max_tokens=4000)
    obj = clean_extraction(parse_json_object(raw), schema)
    cf_path.write_text(json.dumps(obj))
    return obj


def extract_all(meetings: list[Meeting], schema: Schema, cache_dir: Path, concurrency: int = 6) -> dict[str, dict]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    out: dict[str, dict] = {}
    with cf.ThreadPoolExecutor(max_workers=concurrency) as ex:
        futs = {ex.submit(extract_meeting, m, schema, cache_dir): m for m in meetings}
        for i, fut in enumerate(cf.as_completed(futs), 1):
            out[futs[fut].id] = fut.result()
            if i % 25 == 0 or i == len(meetings):
                print(f"  extracted {i}/{len(meetings)}")
    return out
