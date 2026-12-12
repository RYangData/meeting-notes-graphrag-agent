"""The configurable graph schema (config/schema.default.json) and the extraction prompt built from it."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

DEFAULT_SCHEMA = Path(__file__).resolve().parents[1] / "config" / "schema.default.json"
ANCHOR_TYPES = ("Person", "Organization")


@dataclass
class EntityType:
    name: str
    description: str
    meeting_rel: str
    per_meeting: bool  # Decisions/ActionItems are unique to a meeting; Topics etc. merge across meetings


@dataclass
class Schema:
    entity_types: list[EntityType]
    relation_types: dict[str, str]
    follows_up_types: list[str]
    supersedes: dict | None
    meeting_types: dict[str, list[str]]
    hub_threshold: float
    fuzzy_merge_threshold: int

    @property
    def type_names(self) -> list[str]:
        return [t.name for t in self.entity_types]

    def type(self, name: str) -> EntityType | None:
        return next((t for t in self.entity_types if t.name == name), None)

    def as_export(self) -> dict:
        """The part of the schema the app needs (written into graph.json)."""
        return {
            "anchorTypes": list(ANCHOR_TYPES),
            "subjectTypes": [t.name for t in self.entity_types if not t.per_meeting],
            "perMeetingTypes": [t.name for t in self.entity_types if t.per_meeting],
            "relationTypes": sorted({*self.relation_types, *(t.meeting_rel for t in self.entity_types),
                                     "ATTENDED", "PARTICIPATED_IN", "FOLLOWS_UP", "SUPERSEDES"}),
            "descriptions": {t.name: t.description for t in self.entity_types},
        }


def load_schema(path: str | Path | None = None) -> Schema:
    raw = json.loads(Path(path or DEFAULT_SCHEMA).read_text(encoding="utf-8"))
    types = [EntityType(t["name"], t.get("description", ""), t.get("meeting_rel", "DISCUSSED"), bool(t.get("per_meeting", False)))
             for t in raw["entity_types"]]
    names = [t.name for t in types]
    if len(set(names)) != len(names):
        raise ValueError("entity type names must be unique")
    for n in names:
        if n in ANCHOR_TYPES or not re.fullmatch(r"[A-Z][A-Za-z0-9]*", n):
            raise ValueError(f"invalid entity type name {n!r} (PascalCase, not Person/Organization)")
    temporal = raw.get("temporal", {})
    return Schema(
        entity_types=types,
        relation_types={r["name"]: r.get("description", "") for r in raw.get("relation_types", [])},
        follows_up_types=list(temporal.get("follows_up_types", [])),
        supersedes=temporal.get("supersedes"),
        meeting_types=raw.get("meeting_types", {}),
        hub_threshold=float(raw.get("hub_threshold", 0.5)),
        fuzzy_merge_threshold=int(raw.get("fuzzy_merge_threshold", 88)),
    )


def slug(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:80]


def extraction_system_prompt(schema: Schema) -> str:
    types = "\n".join(f"- {t.name}: {t.description}" for t in schema.entity_types)
    rels = "\n".join(f"- {name}: {desc}" for name, desc in schema.relation_types.items())
    return f"""You extract a small knowledge graph from the notes of one meeting.

Extract only these node types:
{types}

Extract only these relationship types, between nodes you create:
{rels}

Meeting-level links (which meeting discussed or produced what) and attendees are added automatically; focus on the nodes and the relationships among them.

Be precise: extract only what the notes clearly state. Prefer fewer, high-confidence nodes. Use the same label for the same concept. Use short canonical lowercase labels for recurring themes.

Reply with JSON only, no prose and no code fences, in this shape:
{{"nodes":[{{"temp_id":"n0","type":"<node type>","label":"...","description":"one line grounded in the notes"}}],"edges":[{{"source_temp_id":"n0","target_temp_id":"n1","type":"<relationship type>"}}]}}"""


def classify_meeting(schema: Schema, title: str, tags: list[str]) -> str:
    """Deterministic meeting type from keyword rules over the title and tags (first match wins)."""
    hay = " ".join([title, *tags]).lower()
    for mtype, keywords in schema.meeting_types.items():
        if any(k.lower() in hay for k in keywords):
            return mtype
    return "other"
