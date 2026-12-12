# Evaluation

The harness lives in `eval/` and scores three things separately, because they fail separately:

1. **Retrieval** (`eval/run_retrieval.py`): does each strategy surface the meetings that hold the answer?
2. **Answers** (`eval/run_agent_eval.py`): end to end through the running app, for each agent architecture.
3. **Model choice per subtask** (`eval/latency_bench.py`): is the fast model good enough for triage, HyDE,
   planning and judging, and how much faster is it?

No results are published in this repository yet. The bundled eval set covers 15 synthetic meetings; on a set
that small, recall@10 is nearly guaranteed, so its numbers only show that the harness runs. Publish numbers
produced on a public corpus (below), together with the command that produced them.

## Eval set format

```json
{"queries": [
  {"id": "e01", "category": "entity-history",
   "query": "How has our relationship with Calder Logistics developed?",
   "gold_meeting_ids": ["2026-01-08-calder-kickoff", "2026-02-10-calder-checkin"],
   "anchor": {"type": "organization", "value": "Calder Logistics"}}
]}
```

`category` groups the per-category table. `anchor` (person, organization, or topic) is what the graph strategy
resolves; `null` means the question names no entity, so only the hybrid strategies apply.

How to build gold sets you can defend:

- **entity history:** gold = every meeting the person or organisation attended. This is exact by construction,
  which is why the graph should reach full recall here and hybrid search should miss the tail.
- **topic or decision history:** gold = meetings whose notes clearly discuss the topic; keep only confident matches.
- **fact:** gold = the single meeting that states the fact.
- Prefer gold sets of 2 to 30 meetings for history questions, and check every id exists in the index.

## 1. Retrieval

```bash
python eval/run_retrieval.py --artifacts artifacts --evalset eval/datasets/sample_evalset.json
```

Strategies: `dense`, `bm25`, `hybrid` (RRF of the two), `hybrid+rerank` (only when `RERANK_PROVIDER` is set),
`graph` (resolve the anchor, return its meetings), `hybrid+graph` (RRF of hybrid and graph).
Metrics: recall@5 and @10, success@5, MRR and nDCG@10, each as a mean with a bootstrap 95% confidence interval
(1,000 resamples over queries), plus recall@10 per category. The Python retrieval in `meetgraph/retrieval.py`
mirrors the app's TypeScript code (same tokenizer, BM25 parameters, pooling, RRF constant and artifacts), so the
eval scores what the app serves.

The query embeddings use the provider recorded in the index. With `EMBED_PROVIDER=hash` this runs offline.

## 2. Answers (LLM as judge)

```bash
cd app && npm run dev            # with a model key in app/.env.local
python eval/run_agent_eval.py --base http://127.0.0.1:3000 --archs A,B,C --runs 3
```

Each question runs `--runs` times per architecture. For every run the harness records the meetings the agent
surfaced (from tool results, or the `X-Retrieved-Meetings` header for B and C), recall@10 of those against the
gold set, and wall-clock latency. The judge (`meetgraph/judge.py`) scores each answer from 1 to 5 on four axes
that are reported separately rather than blended: faithfulness, answers the question, conciseness, citations.
Report the mean over runs; with a non-deterministic agent, a single run is noise.

## 3. Model per subtask

```bash
python eval/latency_bench.py
```

Compares the main and fast models (`ANTHROPIC_MODEL` and `ANTHROPIC_FAST_MODEL`, or the Bedrock pair) on
triage accuracy over a labelled mini-set, HyDE usability, planner JSON validity, and judge agreement with the
main model. Decision rule: move a subtask to the fast model only if triage accuracy is within 0.05 of the main
model, HyDE and planner validity are at least 0.9, and judge mean absolute difference is at most 0.75.

## Running it on a public corpus

```bash
python -m adapters.ami --out data/ami/meetings                    # the 142 meetings that have a human-written summary
EMBED_PROVIDER=cohere python -m meetgraph.build --input data/ami/meetings --out artifacts
# write eval/datasets/ami_evalset.json (see "Eval set format"), then:
python eval/run_retrieval.py --evalset eval/datasets/ami_evalset.json
```

Results table to fill in (copy from `eval/results/*.md`):

| corpus | embeddings | strategy | R@10 [95% CI] | MRR [95% CI] | nDCG@10 [95% CI] |
|---|---|---|---|---|---|
| AMI (n = ?) | | dense | | | |
| | | bm25 | | | |
| | | hybrid | | | |
| | | graph | | | |
| | | hybrid+graph | | | |
