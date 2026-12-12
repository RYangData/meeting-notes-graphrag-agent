"""Download the AMI Meeting Corpus manual annotations and convert them to this repo's meeting format.

    python -m adapters.ami --out data/ami/meetings              # all meetings with a summary (142)
    python -m adapters.ami --out data/ami/meetings --limit 20   # first 20 (by meeting id)
    python -m adapters.ami --out data/ami/meetings --series ES2002,ES2008

Source: the AMI Meeting Corpus, manual annotations v1.6.2
  https://groups.inf.ed.ac.uk/ami/corpus/
  Licence: Creative Commons Attribution 4.0 International (CC BY 4.0)
  Cite: Carletta, J. et al. (2005). The AMI Meeting Corpus: A Pre-announcement. MLMI 2005.

What the conversion does (and does not do):
  - notes      = the human-written abstractive summary (abstract, decisions, actions, problems)
  - transcript = the manually transcribed words, merged into speaker turns in time order
  - attendees  = the speakers, named by role and AMI participant code (e.g. "Project Manager (MIO082)")
  - date       = the recording date and start time from corpusResources/meetings.xml
  - tags       = the AMI meeting type and series (e.g. scenario, ES2002)
  Only meetings that have an abstractive summary are converted. The download is cached outside
  the repo (default ~/.cache/meetgraph/ami); converted files go to --out, which is gitignored.
"""
from __future__ import annotations

import argparse
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

AMI_URL = "https://groups.inf.ed.ac.uk/ami/AMICorpusAnnotations/ami_public_manual_1.6.2.zip"
NITE = "{http://nite.sourceforge.net/}"
ROLES = {"PM": "Project Manager", "ID": "Industrial Designer", "UI": "User Interface Designer", "ME": "Marketing Expert"}
SECTIONS = (("abstract", "Summary"), ("decisions", "Decisions"), ("actions", "Action items"), ("problems", "Open problems"))


def download(cache_dir: Path) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    zpath = cache_dir / "ami_public_manual_1.6.2.zip"
    if not zpath.exists():
        print(f"downloading {AMI_URL} (~23 MB) …")
        tmp = zpath.with_suffix(".part")
        urllib.request.urlretrieve(AMI_URL, tmp)
        tmp.rename(zpath)
    root = cache_dir / "ami_public_manual_1.6.2"
    if not (root / "corpusResources" / "meetings.xml").exists():
        with zipfile.ZipFile(zpath) as z:
            z.extractall(root)
    return root


def read_meetings_index(root: Path) -> dict[str, dict]:
    """observation id -> {date, type, speakers: {agent letter: (role, participant code)}}."""
    tree = ET.parse(root / "corpusResources" / "meetings.xml")
    out: dict[str, dict] = {}
    for m in tree.getroot().iter("meeting"):
        obs = m.get("observation")
        date = _iso_date(m.get("dateOnly", ""), m.get("startTime", ""))
        speakers = {s.get("nxt_agent"): (s.get("role", ""), s.get("global_name", "")) for s in m.iter("speaker")}
        out[obs] = {"date": date, "type": m.get("type", ""), "speakers": speakers}
    return out


def _iso_date(date_only: str, start: str) -> str:
    d = re.fullmatch(r"(\d{1,2})-(\d{1,2})-(\d{2}|\d{4})", date_only.strip())
    if not d:
        return ""
    day, month, year = d.groups()
    year = f"20{year}" if len(year) == 2 else year
    t = re.fullmatch(r"(\d{1,2})h(\d{2})", start.strip())
    hhmm = f"T{int(t.group(1)):02d}:{t.group(2)}:00" if t else ""
    return f"{year}-{int(month):02d}-{int(day):02d}{hhmm}"


def summary_notes(path: Path) -> str:
    root = ET.parse(path).getroot()
    parts: list[str] = []
    for tag, heading in SECTIONS:
        sentences = [" ".join((s.text or "").split()) for el in root.iter(tag) for s in el.iter("sentence")]
        sentences = [s for s in sentences if s]
        if sentences:
            body = " ".join(sentences) if tag == "abstract" else "\n".join(f"- {s}" for s in sentences)
            parts.append(f"## {heading}\n{body}")
    return "\n\n".join(parts)


def transcript(root: Path, obs: str, speakers: dict[str, tuple[str, str]]) -> str:
    """Merge every speaker's word stream by start time into turns ("Speaker: words")."""
    words: list[tuple[float, str, str]] = []
    for f in sorted((root / "words").glob(f"{obs}.*.words.xml")):
        agent = f.name.split(".")[1]
        stream: list[list] = []  # [start, text]; punctuation is glued to the same speaker's previous word
        for w in ET.parse(f).getroot().iter("w"):
            if not w.text or not w.get("starttime"):
                continue
            if w.get("punc") == "true" and stream:
                stream[-1][1] += w.text
            elif w.get("punc") != "true":
                stream.append([float(w.get("starttime")), w.text])
        words.extend((start, agent, text) for start, text in stream)
    words.sort(key=lambda x: x[0])
    turns: list[tuple[str, list[str]]] = []
    for _, agent, text in words:
        if not turns or turns[-1][0] != agent:
            turns.append((agent, []))
        turns[-1][1].append(text)
    lines = []
    for agent, toks in turns:
        role = ROLES.get(speakers.get(agent, ("", ""))[0], f"Speaker {agent}")
        lines.append(f"{role}: {' '.join(toks)}")
    return "\n".join(lines)


def convert(root: Path, obs: str, meta: dict) -> dict:
    attendees = []
    for agent in sorted(meta["speakers"]):
        role, code = meta["speakers"][agent]
        label = ROLES.get(role, role or f"Speaker {agent}")
        attendees.append({"name": f"{label} ({code})" if code else label, "role": label})
    series = re.match(r"[A-Z]+\d+", obs)
    return {
        "id": f"ami-{obs}",
        "title": f"AMI {meta['type'] or 'meeting'} {obs}",
        "date": meta["date"] or "2005-01-01",
        "tags": [t for t in ("ami", meta["type"], series.group(0) if series else "") if t],
        "attendees": attendees,
        "notes": summary_notes(root / "abstractive" / f"{obs}.abssumm.xml"),
        "transcript": transcript(root, obs, meta["speakers"]),
        "source": "AMI Meeting Corpus (CC BY 4.0), https://groups.inf.ed.ac.uk/ami/corpus/",
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, help="output folder for converted meetings (JSON)")
    ap.add_argument("--cache", default=str(Path.home() / ".cache" / "meetgraph" / "ami"), help="download cache folder")
    ap.add_argument("--limit", type=int, default=None, help="convert at most N meetings")
    ap.add_argument("--series", default=None, help="comma-separated series prefixes, e.g. ES2002,IS1000")
    args = ap.parse_args(argv)

    root = download(Path(args.cache).expanduser())
    index = read_meetings_index(root)
    ids = sorted(p.name.split(".")[0] for p in (root / "abstractive").glob("*.abssumm.xml"))
    if args.series:
        prefixes = tuple(s.strip() for s in args.series.split(",") if s.strip())
        ids = [i for i in ids if i.startswith(prefixes)]
    ids = [i for i in ids if i in index][: args.limit]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for obs in ids:
        (out / f"ami-{obs}.json").write_text(json.dumps(convert(root, obs, index[obs]), indent=1, ensure_ascii=False))
    print(f"wrote {len(ids)} meetings to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
