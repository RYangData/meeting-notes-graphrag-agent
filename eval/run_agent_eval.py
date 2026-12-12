"""End-to-end agent eval: send each eval-set question to the running app, once per architecture and run,
then score (a) recall of the meetings the agent surfaced against the gold set and (b) the answer with the
LLM judge. Records wall-clock latency.

    cd app && npm run dev                      # in another terminal, with ANTHROPIC_API_KEY set
    python eval/run_agent_eval.py --base http://localhost:3000 --archs A,B,C --runs 3

Needs a model key for the app and for the judge. Responses are cached in eval/results/agent_cache/.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from meetgraph.ir_metrics import Judgment, recall_at_k  # noqa: E402
from meetgraph.judge import aggregate, judge  # noqa: E402


def call_agent(base: str, query: str, arch: str, timeout: int = 300) -> dict:
    body = json.dumps({"messages": [{"role": "user", "content": query}], "architecture": arch}).encode()
    req = urllib.request.Request(f"{base}/api/chat", data=body, headers={"Content-Type": "application/json"})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", "replace")
        header = resp.headers.get("X-Retrieved-Meetings", "")
    answer, meetings = "", [m for m in header.split(",") if m.strip()]
    # AI SDK data stream: 0:"text" chunks, a:{tool result}
    for line in raw.split("\n"):
        if line.startswith("0:"):
            try:
                answer += json.loads(line[2:])
            except json.JSONDecodeError:
                pass
        elif line.startswith("a:"):
            for mid in re.findall(r'"meetingId":"([^"]+)"', line):
                if mid not in meetings:
                    meetings.append(mid)
    answer = answer.split("===RESPONSE===")[-1].strip()
    return {"answer": answer, "meetings": meetings, "latency_s": round(time.time() - t0, 2)}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://localhost:3000")
    ap.add_argument("--evalset", default="eval/datasets/sample_evalset.json")
    ap.add_argument("--archs", default="A,B,C")
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--out", default="eval/results")
    args = ap.parse_args()
    queries = json.loads(Path(args.evalset).read_text())["queries"]
    archs = args.archs.split(",")
    cache = Path(args.out) / "agent_cache"
    cache.mkdir(parents=True, exist_ok=True)

    by_id = {q["id"]: q for q in queries}

    def one(arch: str, qid: str, run: int) -> dict:
        q = by_id[qid]
        path = cache / f"{Path(args.evalset).stem}_{arch}_{q['id']}_r{run}.json"
        if path.exists():
            return json.loads(path.read_text())
        try:
            res = call_agent(args.base, q["query"], arch)
        except Exception as e:  # noqa: BLE001
            res = {"answer": "", "meetings": [], "latency_s": None, "error": str(e)[:200]}
        path.write_text(json.dumps(res))
        return res

    jobs = [(a, q["id"], r) for a in archs for q in queries for r in range(args.runs)]
    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        out = dict(zip(jobs, ex.map(lambda j: one(*j), jobs)))

    lines = [f"Agent eval on `{args.evalset}`: {len(queries)} questions x {args.runs} runs.", "",
             "| arch | recall@10 of surfaced meetings | faithfulness | answers | concise | citations | mean latency (s) | errors |",
             "|---|---|---|---|---|---|---|---|"]
    detail = {}
    for a in archs:
        recalls, scores, lats, errors = [], [], [], 0
        for q in queries:
            gold = {g: 1.0 for g in q["gold_meeting_ids"]}
            for r in range(args.runs):
                res = out[(a, q["id"], r)]
                if res.get("error"):
                    errors += 1
                    continue
                recalls.append(recall_at_k(Judgment(res["meetings"], gold), 10))
                lats.append(res["latency_s"])
                if res["answer"]:
                    scores.append(judge(q["query"], res["answer"]))
        agg = aggregate(scores)
        detail[a] = {"recall10": recalls, "judge": scores, "latency_s": lats, "errors": errors}
        mean = lambda xs: f"{sum(xs) / len(xs):.2f}" if xs else "n/a"  # noqa: E731
        lines.append(f"| {a} | {mean(recalls)} | {agg['faithfulness']} | {agg['answers_question']} | {agg['conciseness']} | "
                     f"{agg['citations']} | {mean(lats)} | {errors} |")
    md = "\n".join(lines) + "\n"
    Path(args.out, "agent.md").write_text(md)
    Path(args.out, "agent.json").write_text(json.dumps(detail, indent=1))
    print(md)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
