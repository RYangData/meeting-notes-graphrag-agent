"""Load meetings from a folder of files in the documented input format (docs/DATA_FORMAT.md).

One file per meeting, either:
  - ``*.json``: an object with title, date, attendees, notes, transcript (and optional id, tags), or
  - ``*.md``:   YAML front matter (title, date, attendees, tags, id) and a Markdown body.
                The body is the notes; everything after a ``## Transcript`` heading is the transcript.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

import yaml

CONSUMER_DOMAINS = {"gmail.com", "outlook.com", "icloud.com", "hotmail.com", "yahoo.com", "proton.me", "protonmail.com"}
TRANSCRIPT_HEADING = re.compile(r"^#{1,6}\s*transcript\s*$", re.IGNORECASE | re.MULTILINE)


class MeetingFormatError(ValueError):
    """Raised when a meeting file does not follow the input format."""


@dataclass
class Person:
    name: str
    email: str | None = None
    organization: str | None = None
    role: str | None = None


@dataclass
class Meeting:
    id: str
    title: str
    date: str  # ISO 8601 date or datetime, as given
    attendees: list[Person]
    organizations: list[str]
    notes: str
    transcript: str | None = None
    tags: list[str] = field(default_factory=list)


def organization_from_email(email: str | None) -> str | None:
    """Derive an organisation label from an email domain ("ana@northwind.example" -> "northwind")."""
    if not email or "@" not in email:
        return None
    domain = email.split("@", 1)[1].lower().strip()
    if not domain or domain in CONSUMER_DOMAINS:
        return None
    return domain.split(".")[0] or None


def _person(raw) -> Person:
    if isinstance(raw, str):
        name = raw.strip()
        if not name:
            raise MeetingFormatError("attendee name is empty")
        return Person(name=name)
    if not isinstance(raw, dict) or not str(raw.get("name") or raw.get("email") or "").strip():
        raise MeetingFormatError(f"attendee must be a string or an object with a name: {raw!r}")
    email = raw.get("email") or None
    org = raw.get("organization") or organization_from_email(email)
    return Person(
        name=str(raw.get("name") or email).strip(),
        email=email,
        organization=str(org).strip() if org else None,
        role=raw.get("role") or None,
    )


def _transcript(raw) -> str | None:
    """Accept a transcript as plain text or as a list of {speaker, text} turns."""
    if raw is None:
        return None
    if isinstance(raw, str):
        return raw.strip() or None
    if isinstance(raw, list):
        lines = []
        for turn in raw:
            if isinstance(turn, dict):
                speaker = str(turn.get("speaker") or "").strip()
                text = str(turn.get("text") or "").strip()
                if text:
                    lines.append(f"{speaker}: {text}" if speaker else text)
            elif isinstance(turn, str) and turn.strip():
                lines.append(turn.strip())
        return "\n".join(lines) or None
    raise MeetingFormatError("transcript must be a string or a list of {speaker, text} turns")


def meeting_from_dict(d: dict, default_id: str) -> Meeting:
    if not isinstance(d, dict):
        raise MeetingFormatError("a meeting must be an object")
    title = str(d.get("title") or "").strip()
    if not title:
        raise MeetingFormatError("missing required field: title")
    date = d.get("date")
    if not date:
        raise MeetingFormatError("missing required field: date")
    date = date.isoformat() if hasattr(date, "isoformat") else str(date).strip()
    notes = str(d.get("notes") or "").strip()
    transcript = _transcript(d.get("transcript"))
    if not notes and not transcript:
        raise MeetingFormatError("a meeting needs notes, a transcript, or both")
    attendees = [_person(a) for a in (d.get("attendees") or [])]
    orgs = list(dict.fromkeys(a.organization for a in attendees if a.organization))
    tags = [str(t).strip() for t in (d.get("tags") or []) if str(t).strip()]
    return Meeting(
        id=str(d.get("id") or default_id).strip(),
        title=title,
        date=date,
        attendees=attendees,
        organizations=orgs,
        notes=notes,
        transcript=transcript,
        tags=tags,
    )


def parse_markdown(text: str) -> dict:
    """Split ``---`` YAML front matter from the body; split the body into notes and transcript."""
    if not text.startswith("---"):
        raise MeetingFormatError("Markdown meetings must start with YAML front matter between '---' lines")
    parts = text.split("\n---", 1)
    if len(parts) != 2:
        raise MeetingFormatError("unterminated front matter (no closing '---')")
    front = yaml.safe_load(parts[0][3:]) or {}
    if not isinstance(front, dict):
        raise MeetingFormatError("front matter must be a mapping")
    body = parts[1].split("\n", 1)[1] if "\n" in parts[1] else ""
    m = TRANSCRIPT_HEADING.search(body)
    if m:
        front.setdefault("notes", body[: m.start()].strip())
        front.setdefault("transcript", body[m.end():].strip())
    else:
        front.setdefault("notes", body.strip())
    return front


def load_meeting_file(path: Path) -> Meeting:
    try:
        if path.suffix.lower() == ".json":
            raw = json.loads(path.read_text(encoding="utf-8"))
        elif path.suffix.lower() in (".md", ".markdown"):
            raw = parse_markdown(path.read_text(encoding="utf-8"))
        else:
            raise MeetingFormatError(f"unsupported file type: {path.suffix}")
        return meeting_from_dict(raw, default_id=path.stem)
    except MeetingFormatError as e:
        raise MeetingFormatError(f"{path.name}: {e}") from None


def load_meetings(folder: str | Path) -> list[Meeting]:
    """Load every ``.json`` / ``.md`` meeting in ``folder`` (recursively), newest first.

    Meeting ids must be unique across the folder.
    """
    root = Path(folder)
    if not root.is_dir():
        raise FileNotFoundError(f"meetings folder not found: {root}")
    files = sorted(p for p in root.rglob("*") if p.is_file() and p.suffix.lower() in (".json", ".md", ".markdown"))
    meetings = [load_meeting_file(p) for p in files]
    seen: dict[str, str] = {}
    for m, p in zip(meetings, files):
        if m.id in seen:
            raise MeetingFormatError(f"duplicate meeting id {m.id!r} in {p.name} and {seen[m.id]}")
        seen[m.id] = p.name
    meetings.sort(key=lambda m: (m.date, m.id), reverse=True)
    return meetings
