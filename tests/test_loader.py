import json
from pathlib import Path

import pytest

from meetgraph.loader import MeetingFormatError, load_meetings, organization_from_email, parse_markdown

SAMPLE = Path(__file__).resolve().parents[1] / "sample_data" / "meetings"


def write(tmp_path: Path, name: str, content) -> Path:
    p = tmp_path / name
    p.write_text(content if isinstance(content, str) else json.dumps(content))
    return p


def test_sample_data_loads_newest_first():
    ms = load_meetings(SAMPLE)
    assert len(ms) == 15
    assert [m.date for m in ms] == sorted((m.date for m in ms), reverse=True)
    assert len({m.id for m in ms}) == 15
    assert all(m.title and (m.notes or m.transcript) for m in ms)


def test_json_meeting_with_turn_list_transcript(tmp_path):
    write(tmp_path, "m1.json", {
        "title": "Sync", "date": "2026-01-02",
        "attendees": ["Ana", {"name": "Bo", "email": "bo@acme.example"}],
        "notes": "Agreed the plan.",
        "transcript": [{"speaker": "Ana", "text": "Hi"}, {"speaker": "Bo", "text": "Hello"}],
    })
    (m,) = load_meetings(tmp_path)
    assert m.id == "m1"
    assert m.transcript == "Ana: Hi\nBo: Hello"
    assert [p.name for p in m.attendees] == ["Ana", "Bo"]
    assert m.organizations == ["acme"]  # derived from the email domain


def test_markdown_front_matter_and_transcript_split():
    raw = parse_markdown("---\ntitle: T\ndate: 2026-01-01\n---\nSome notes.\n\n## Transcript\nA: one\nB: two\n")
    assert raw["notes"] == "Some notes."
    assert raw["transcript"] == "A: one\nB: two"


def test_markdown_without_transcript(tmp_path):
    write(tmp_path, "x.md", "---\ntitle: T\ndate: 2026-01-01\nid: custom-id\n---\n# Notes\nBody\n")
    (m,) = load_meetings(tmp_path)
    assert m.id == "custom-id" and m.transcript is None and "Body" in m.notes


@pytest.mark.parametrize("content,msg", [
    ({"date": "2026-01-01", "notes": "x"}, "title"),
    ({"title": "T", "notes": "x"}, "date"),
    ({"title": "T", "date": "2026-01-01"}, "notes, a transcript"),
    ({"title": "T", "date": "2026-01-01", "notes": "x", "attendees": [{"role": "PM"}]}, "attendee"),
])
def test_invalid_meetings_raise_with_file_name(tmp_path, content, msg):
    write(tmp_path, "bad.json", content)
    with pytest.raises(MeetingFormatError, match=msg) as e:
        load_meetings(tmp_path)
    assert "bad.json" in str(e.value)


def test_markdown_requires_front_matter(tmp_path):
    write(tmp_path, "bad.md", "no front matter")
    with pytest.raises(MeetingFormatError, match="front matter"):
        load_meetings(tmp_path)


def test_duplicate_ids_rejected(tmp_path):
    write(tmp_path, "a.json", {"id": "same", "title": "A", "date": "2026-01-01", "notes": "x"})
    write(tmp_path, "b.json", {"id": "same", "title": "B", "date": "2026-01-02", "notes": "y"})
    with pytest.raises(MeetingFormatError, match="duplicate"):
        load_meetings(tmp_path)


def test_organization_from_email():
    assert organization_from_email("ana@northwind.example") == "northwind"
    assert organization_from_email("someone@gmail.com") is None
    assert organization_from_email(None) is None
