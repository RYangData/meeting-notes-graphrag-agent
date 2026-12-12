import json
import subprocess
import sys
from pathlib import Path

from meetgraph.build import main as build_main
from meetgraph.extract import clean_extraction, parse_json_object
from meetgraph.graph import build_graph, canonical_org
from meetgraph.loader import Meeting, Person
from meetgraph.schema import classify_meeting, extraction_system_prompt, load_schema

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = load_schema()


def meeting(mid, date, people, orgs=(), title="Sync"):
    return Meeting(id=mid, title=title, date=date, attendees=[Person(p) for p in people],
                   organizations=list(orgs), notes="notes", transcript=None, tags=[])


def test_schema_prompt_lists_types_and_relations():
    p = extraction_system_prompt(SCHEMA)
    for t in ("Team", "Project", "Decision", "ActionItem", "Customer", "ABOUT", "WORKS_ON"):
        assert t in p


def test_classify_meeting():
    assert classify_meeting(SCHEMA, "Platform standup", []) == "standup"
    assert classify_meeting(SCHEMA, "Chat", ["retro"]) == "retro"
    assert classify_meeting(SCHEMA, "Lunch", []) == "other"


def test_parse_and_clean_extraction():
    raw = '```json\n{"nodes":[{"temp_id":"n0","type":"Project","label":"Billing migration"},' \
          '{"temp_id":"n1","type":"Decision","label":"Ship in April"},{"temp_id":"n2","type":"Bogus","label":"x"}],' \
          '"edges":[{"source_temp_id":"n1","target_temp_id":"n0","type":"ABOUT"},' \
          '{"source_temp_id":"n1","target_temp_id":"n2","type":"ABOUT"},{"source_temp_id":"n0","target_temp_id":"n1","type":"INVENTED"}]}\n```'
    obj = clean_extraction(parse_json_object(raw), SCHEMA)
    assert [n["type"] for n in obj["nodes"]] == ["Project", "Decision"]
    assert obj["edges"] == [{"source_temp_id": "n1", "target_temp_id": "n0", "type": "ABOUT"}]
    assert parse_json_object("not json") is None
    assert clean_extraction(None, SCHEMA) == {"nodes": [], "edges": []}


def test_canonical_org():
    assert canonical_org("Calder Logistics Ltd") == "calderlogistics"
    assert canonical_org("acme.example") == "acme"


def test_anchors_hubs_followups_and_supersedes():
    ms = [meeting("m1", "2026-01-01", ["Ana", "Bo"], ["Host", "Calder"]),
          meeting("m2", "2026-02-01", ["Ana"], ["Host"]),
          meeting("m3", "2026-03-01", ["Ana", "Bo"], ["Host", "Calder"]),
          meeting("m4", "2026-04-01", ["Cy"], ["Host"])]
    ex = {
        "m1": {"nodes": [{"temp_id": "a", "type": "Project", "label": "Billing migration"},
                         {"temp_id": "b", "type": "Decision", "label": "Cut over on 2 March"}],
               "edges": [{"source_temp_id": "b", "target_temp_id": "a", "type": "ABOUT"}]},
        "m3": {"nodes": [{"temp_id": "a", "type": "Project", "label": "billing migration"},
                         {"temp_id": "b", "type": "Decision", "label": "Cut over on 6 April"}],
               "edges": [{"source_temp_id": "b", "target_temp_id": "a", "type": "ABOUT"}]},
    }
    g = build_graph(ms, ex, SCHEMA)
    assert g.hubs == ["Host"]  # in 4/4 meetings -> dropped; Calder (2/4) is not above the 0.5 threshold
    assert "org:calder" in g.nodes and g.nodes["org:calder"].meetings == {"m1", "m3"}
    projects = [n for n in g.nodes.values() if n.type == "Project"]
    assert len(projects) == 1 and projects[0].meetings == {"m1", "m3"}  # merged across meetings
    rels = {(e["source"], e["rel"], e["target"]) for e in g.edges}
    assert ("m1", "FOLLOWS_UP", "m2") in rels and ("m1", "FOLLOWS_UP", "m3") in rels
    assert ("decision:m3:1", "SUPERSEDES", "decision:m1:1") in rels
    assert ("person:ana", "ATTENDED", "m2") in rels


def test_build_cli_offline(tmp_path, monkeypatch):
    monkeypatch.setenv("EMBED_PROVIDER", "hash")
    out = tmp_path / "art"
    assert build_main(["--input", str(ROOT / "sample_data" / "meetings"), "--out", str(out), "--no-extract"]) == 0
    index = json.loads((out / "index.json").read_text())
    graph = json.loads((out / "graph.json").read_text())
    assert len(index["meetings"]) == 15 and index["embedding"]["provider"] == "hash"
    assert (out / "embeddings.bin").stat().st_size == len(index["chunks"]) * 512 * 4
    ids = json.loads((out / "entity_emb_ids.json").read_text())
    assert (out / "entity_embeddings.bin").stat().st_size == len(ids) * 512 * 4
    assert graph["schema"]["anchorTypes"] == ["Person", "Organization"]
    assert {n["type"] for n in graph["nodes"]} == {"Person", "Organization"}


def test_retrieval_eval_runs_end_to_end(tmp_path):
    env = {"EMBED_PROVIDER": "hash", "RERANK_PROVIDER": "none", "PATH": "/usr/bin:/bin"}
    art = tmp_path / "art"
    subprocess.run([sys.executable, "-m", "meetgraph.build", "--input", "sample_data/meetings", "--out", str(art), "--no-extract"],
                   cwd=ROOT, env=env, check=True, capture_output=True)
    res = subprocess.run([sys.executable, "eval/run_retrieval.py", "--artifacts", str(art), "--out", str(tmp_path / "res")],
                         cwd=ROOT, env=env, check=True, capture_output=True, text=True)
    assert "| hybrid |" in res.stdout and "| graph |" in res.stdout
    data = json.loads((tmp_path / "res" / "retrieval.json").read_text())
    assert data["results"]["n"] == 16
