"""The AMI adapter against a tiny hand-made tree in the AMI NXT layout (no download)."""
import json

from adapters import ami
from meetgraph.loader import load_meetings

NS = 'xmlns:nite="http://nite.sourceforge.net/"'


def make_tree(root):
    (root / "corpusResources").mkdir(parents=True)
    (root / "abstractive").mkdir()
    (root / "words").mkdir()
    (root / "corpusResources" / "meetings.xml").write_text(
        f'<?xml version="1.0"?><nite:root {NS}>'
        '<meeting type="scenario" observation="XX1001a" dateOnly="13-12-04" startTime="10h05">'
        '<speaker nxt_agent="A" global_name="P001" role="PM"/><speaker nxt_agent="B" global_name="P002" role="ID"/>'
        "</meeting></nite:root>")
    (root / "abstractive" / "XX1001a.abssumm.xml").write_text(
        f'<?xml version="1.0"?><nite:root {NS}><abstract><sentence>The team met.</sentence></abstract>'
        "<decisions><sentence>Price is 25 Euro.</sentence></decisions><actions><sentence>Draw a design.</sentence></actions>"
        "</nite:root>")
    (root / "words" / "XX1001a.A.words.xml").write_text(
        f'<?xml version="1.0"?><nite:root {NS}><w starttime="1.0">Hello</w><w starttime="1.2" punc="true">.</w>'
        '<vocalsound starttime="1.5"/><w starttime="5.0">Agreed</w></nite:root>')
    (root / "words" / "XX1001a.B.words.xml").write_text(
        f'<?xml version="1.0"?><nite:root {NS}><w starttime="2.0">Hi</w><w starttime="2.5">there</w></nite:root>')


def test_convert_and_load(tmp_path):
    root = tmp_path / "ami"
    make_tree(root)
    index = ami.read_meetings_index(root)
    assert index["XX1001a"]["date"] == "2004-12-13T10:05:00"
    m = ami.convert(root, "XX1001a", index["XX1001a"])
    assert m["transcript"] == "Project Manager: Hello.\nIndustrial Designer: Hi there\nProject Manager: Agreed"
    assert "## Summary\nThe team met." in m["notes"] and "- Price is 25 Euro." in m["notes"]
    assert [a["name"] for a in m["attendees"]] == ["Project Manager (P001)", "Industrial Designer (P002)"]
    out = tmp_path / "out"
    out.mkdir()
    (out / "ami-XX1001a.json").write_text(json.dumps(m))
    (loaded,) = load_meetings(out)
    assert loaded.id == "ami-XX1001a" and loaded.tags == ["ami", "scenario", "XX1001"]
