# Meeting notes GraphRAG agent

[![CI](https://github.com/RYangData/meeting-notes-graphrag-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/RYangData/meeting-notes-graphrag-agent/actions/workflows/ci.yml)

A chat agent that answers questions over a folder of meeting notes and transcripts. It pairs hybrid search
(dense vectors plus BM25, fused with Reciprocal Rank Fusion) with a typed knowledge graph that an LLM extracts
against a configurable schema, and lets the model choose between them per question: similarity search for
facts, the graph for "how has X developed" and "did that decision change", where the evidence is spread over
many meetings. A Python indexer builds static artifacts; a Next.js app serves the chat, a corpus explorer and a
3D graph viewer; an eval harness scores retrieval with bootstrap confidence intervals and answers with an LLM
judge. Started as an exercise on a private meeting corpus; this version is corpus-agnostic and ships with 15
invented sample meetings.

| Chat (`/`), three agent architectures in the sidebar | Corpus explorer (`/corpus`) |
|---|---|
| ![Chat page with example questions](docs/chat.png) | ![Corpus explorer over the 15 sample meetings](docs/corpus-explorer.png) |

Both screenshots are of the offline sample index with no model key, so no answer is shown.

## Quickstart

Needs Python 3.11+, Node 20+ and [uv](https://docs.astral.sh/uv/). No API key is needed for anything below
except chatting.

```bash
git clone https://github.com/RYangData/meeting-notes-graphrag-agent && cd meeting-notes-graphrag-agent
make setup      # Python venv + npm ci
make sample     # index the sample meetings offline: hash embeddings, no LLM extraction
make test       # Python + TypeScript unit tests
make dev        # http://127.0.0.1:3000
```

`/corpus`, `/graph` and `/about` work straight away. To chat, copy `.env.example` to `app/.env.local` and set
`ANTHROPIC_API_KEY` (or use Amazon Bedrock with your own AWS credentials, `LLM_PROVIDER=bedrock`); without a
key `/api/chat` answers 503 with a message saying what to set. `make check` runs everything CI runs;
`make help` lists the targets.

The offline sample uses a deterministic hash embedder, which matches words rather than meaning, and skips LLM
extraction, so its graph holds only people, organisations and their meeting links. For the full pipeline:

```bash
export ANTHROPIC_API_KEY=...                      # LLM extraction of projects, decisions, action items, ...
export EMBED_PROVIDER=cohere COHERE_API_KEY=...   # or EMBED_PROVIDER=bedrock with AWS credentials
.venv/bin/python -m meetgraph.build --input sample_data/meetings --out artifacts
```

## Architecture

```mermaid
flowchart LR
  subgraph Offline["Indexing (Python, meetgraph/)"]
    direction TB
    raw[meeting files<br/>JSON or Markdown] --> load[load + validate<br/>chunk notes and transcripts]
    load --> emb[embed chunks]
    load --> anchors[people + organisations<br/>from attendee lists]
    load --> ext[LLM extraction<br/>against the schema]
    anchors & ext --> merge[merge duplicates<br/>+ temporal edges]
    emb & merge --> art[/static artifacts<br/>index.json · embeddings.bin · graph.json/]
  end
  subgraph Live["App (TypeScript, Next.js)"]
    direction TB
    art --> store[in-memory store<br/>cosine scan + graph traversal]
    store --> agent[triage → architecture A / B / C]
    agent --> ui[chat · /graph · /corpus · /about]
  end
```

The indexer (`meetgraph/`) loads and validates the meeting files, chunks notes and transcripts, embeds the
chunks (cached on disk), builds the deterministic part of the graph from attendee lists, runs LLM extraction
(cached per meeting, prompt and model), merges near-duplicate entities, computes the temporal edges and writes
`index.json`, `embeddings.bin` and `graph.json`. The app (`app/`) loads those into memory and serves the agent.

## Design decisions

**1. Retrieval is a set of tools the model chooses between, not one fixed pipeline.** Fact questions go to
hybrid search: each meeting is scored by the mean of its top three chunk similarities (so one lucky chunk cannot
dominate), BM25 catches exact names and jargon, Reciprocal Rank Fusion (k = 60) merges the two, and a
cross-encoder can re-rank. Vague questions can turn on HyDE, which embeds a hypothetical answering note instead
of the short query. Relationship and history questions go to the graph, which returns every meeting linked to
an entity in date order. A single similarity pipeline is simpler, but it ranks the long tail of a customer
history poorly, whereas graph membership is complete by construction.

```mermaid
flowchart LR
  q[user message] --> tri{triage<br/>fast model}
  tri -- conversational --> direct[answer directly]
  tri -- about the assistant --> meta[answer from self-knowledge]
  tri -- needs the meetings --> arch{architecture}
  arch -- A --> a[tool-calling agent<br/>parallel search + graph,<br/>expand hops if needed]
  arch -- B --> b[fixed pipeline<br/>hybrid ∥ graph → one answer]
  arch -- C --> c[planner → sub-queries<br/>→ retrieval each → synthesis]
```

A fast-model triage call first decides whether a message needs the meetings at all (no search on "thanks").
Then one of three architectures runs, chosen in the sidebar: **A** is one agent with all tools, searching in
parallel and expanding graph hops only when needed; **B** is a fixed pipeline with no agency, kept as the
control; **C** plans sub-queries first. All three call the same retrieval functions, so comparing them measures
orchestration rather than retrieval. Every prompt that sees retrieved text tells the model to treat it as data,
not instructions.

**2. The graph has a fixed, configurable schema, and the temporal edges are computed, not extracted.** People
and organisations come from attendee lists, never from the LLM, so the anchors are exact. The LLM extracts only
the schema's types (`config/schema.default.json`); unknown types and relations are dropped, and near-duplicate
labels are merged across meetings (exact, then fuzzy). FOLLOWS_UP chains consecutive meetings of the same
person, organisation, customer or project; SUPERSEDES links a later decision to an earlier one on the same
project or topic, so "did the cut-over date change?" has an edge to follow. Open-ended extraction (letting the
model invent entity and relation types) gives a graph whose shape changes with every run, which is hard to
write tools against; asking the LLM for temporal links would make them only as reliable as the extraction.

```mermaid
flowchart TB
  M[Meeting] -- ATTENDED --- P[Person]
  M -- PARTICIPATED_IN --- O[Organization]
  M -- DISCUSSED --> Pr[Project] & T[Topic]
  M -- MENTIONED --> Te[Team] & C[Customer]
  M -- PRODUCED --> D[Decision] & A[ActionItem]
  D -- ABOUT --> Pr
  A -- ABOUT --> Pr
  Te -- WORKS_ON --> Pr
  D2[later Decision] -- SUPERSEDES --> D
  M -- FOLLOWS_UP --> M2[next Meeting]
```

**3. No database at serve time.** The indexer writes static files that the server holds in memory. A
brute-force cosine scan over 10,000 chunks of 1,024 dimensions is about ten million multiply-adds per query, so
at the thousands-of-meetings scale this targets, a vector or graph database would add a service to run without
a speed problem to solve. (An earlier version used an embedded graph database at build time; it was dropped
for plain Python that writes the same `graph.json`.) The Python indexer and the TypeScript app share the
tokenizer, BM25 parameters and hash embedder; a shared fixture (`tests/fixtures/hash_embed.json`) is checked by
both test suites so the two sides cannot drift, and the app always embeds queries with the provider and model
recorded in the index.

## Testing and evaluation

**Unit tests** (offline, no keys, run by [CI](.github/workflows/ci.yml) on every push and pull request):

- `pytest`, 29 tests: loader rules and errors, chunking, tokenizer, the hash embedder against the shared
  fixture, BM25, RRF, cosine, IR metrics and their confidence intervals, schema prompt, extraction cleaning,
  graph merge, hub removal, FOLLOWS_UP and SUPERSEDES, the build CLI, the retrieval eval end to end, and the AMI
  adapter on a hand-made mini tree.
- `vitest`, 17 tests: hash parity with Python, BM25, RRF, cosine, the hybrid retriever, the graph store,
  transcript and triage parsing, the `/api/corpus` and `/api/graph` route handlers, keyword, semantic and graph
  retrieval on the sample index, and `/api/chat` returning a clear 503 without a key.
- `tsc --noEmit`, `next lint` and `next build` also run in CI.

**Evaluation harness** ([docs/EVALUATION.md](docs/EVALUATION.md)) scores three things separately, because they
fail separately:

- `eval/run_retrieval.py` (`make eval`): recall@5/@10, success@5, MRR and nDCG@10 for dense, BM25, hybrid,
  hybrid+rerank, graph and hybrid+graph, each with a bootstrap 95% CI and a per-category breakdown. Offline.
  `meetgraph/retrieval.py` mirrors the app's retrieval over the same artifacts, so it scores what the app serves.
- `eval/run_agent_eval.py`: each architecture end to end against the running app, several runs per question:
  recall of the meetings it surfaced, latency, and an LLM judge scoring faithfulness, answering the question,
  conciseness and citations separately.
- `eval/latency_bench.py`: main versus fast model per subtask, latency and quality together.

**No results are published.** The bundled eval set (16 questions over the 15 sample meetings) proves the harness
runs; on a corpus that small its scores carry no information. Numbers worth publishing need a public corpus such
as AMI (below), a real embedder and a written eval set:

```bash
.venv/bin/python -m adapters.ami --out data/ami/meetings
EMBED_PROVIDER=cohere .venv/bin/python -m meetgraph.build --input data/ami/meetings --out artifacts
.venv/bin/python eval/run_retrieval.py --evalset eval/datasets/ami_evalset.json   # write this eval set first
```

## Index your own meetings

Put one file per meeting in a folder, as JSON or as Markdown with front matter
(title, date, attendees, notes, transcript; full spec in [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md)):

```markdown
---
title: Billing migration go/no-go review
date: 2026-02-16T11:00:00Z
attendees:
  - {name: Maya Okafor, email: maya@example.com, organization: Example Co}
---
## Decisions
- Move the cut-over from 2 March to 6 April.

## Transcript
Maya: I would rather move the date once, properly.
```

```bash
.venv/bin/python -m meetgraph.build --input path/to/meetings --out artifacts [--schema my_schema.json]
```

Extraction results are cached per meeting, so re-indexing after adding meetings only pays for the new ones.
To tune the graph to your meetings, copy [config/schema.default.json](config/schema.default.json) and edit the
node types, relationship types, temporal rules and meeting-type keywords; the extraction prompt, the app's
graph tools and the graph viewer all read the schema from the index.

### A public corpus: AMI

[`adapters/ami.py`](adapters/ami.py) downloads the manual annotations of the
[AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/) (about 23 MB, cached outside the repo) and
converts the 142 meetings that have a human-written summary: the summary (abstract, decisions, actions, open
problems) becomes the notes, and the word-level transcription becomes speaker turns.

```bash
.venv/bin/python -m adapters.ami --out data/ami/meetings
.venv/bin/python -m meetgraph.build --input data/ami/meetings --out artifacts
```

The AMI Meeting Corpus is released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) by the AMI
Consortium; cite Carletta, J. et al. (2005), *The AMI Meeting Corpus: A Pre-announcement*, MLMI 2005. None of it
is committed to this repository.

### A public corpus: AMI

[`adapters/ami.py`](adapters/ami.py) downloads the manual annotations of the
[AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/) (about 23 MB, cached in `~/.cache/meetgraph/ami`,
outside the repo) and converts the 142 meetings that have a human-written summary: the summary (abstract,
decisions, actions, open problems) becomes the notes and the word-level transcription becomes speaker turns.
The AMI Meeting Corpus is released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) by the AMI
Consortium; cite Carletta, J. et al. (2005), *The AMI Meeting Corpus: A Pre-announcement*, MLMI 2005. None of it
is committed here.

## Models and configuration

| role | default | alternative |
|---|---|---|
| answers, planner, extraction, judge | `claude-sonnet-5-5` (Anthropic API) | any Bedrock model id (`LLM_PROVIDER=bedrock`) |
| triage, HyDE | `claude-haiku-5-5` | Bedrock fast model id |
| embeddings | `hash` (offline, lexical) | Cohere `embed-v4.0`, or Bedrock (Titan v2 or Cohere) |
| rerank | none | Cohere `rerank-v3.5`, or Bedrock |
| quota fallback | off | any OpenAI-compatible endpoint (`FALLBACK_*`) |

Queries are always embedded with the provider and model recorded in the index, so the app cannot compare
vectors from two different embedders.

Every variable is listed and commented in [.env.example](.env.example). Tracing: set `PHOENIX_TRACING=1` and run
a local [Arize Phoenix](https://github.com/Arize-ai/phoenix) collector to see every model call, tool call and
token count per request.

## Status

- **Verified locally and in CI, with no keys:** install, offline indexing of the sample, all unit tests,
  type-check, lint, production build and the retrieval eval. The app's pages and data routes were checked in a
  local production server. The AMI adapter was run once against the real download: all 142 meetings converted
  and indexed.
- **Not yet verified against a live model:** chat end to end (triage, architectures A, B and C, HyDE), LLM
  extraction, the LLM judge, the agent eval and latency bench, the Cohere and Bedrock providers and the
  OpenAI-compatible fallback. The app is on AI SDK v4 (`ai` 4.3, `@ai-sdk/anthropic` 1.2); how it handles the
  default models' adaptive thinking across multi-step tool calls is untested. If it misbehaves, set
  `ANTHROPIC_MODEL=claude-sonnet-4-6` and `ANTHROPIC_FAST_MODEL=claude-haiku-4-5`, or upgrade the SDK.

## Limits and next steps

- Retrieval quality on real meetings is unmeasured in this repo. Next: an AMI eval set and a published results
  table with the commands that produced it.
- Extraction from transcript-only meetings reads the first 8,000 characters of the transcript.
- Entity resolution is by exact and fuzzy label match; one person under two spellings without an email becomes
  two nodes.
- The whole index is held in memory: thousands of meetings, not millions.
- No authentication. The dev and start scripts bind to 127.0.0.1; do not expose the app with private meetings
  indexed.

## Repository layout

```
meetgraph/          indexing + eval library: loader, chunking, providers, schema, extraction, graph, retrieval twin, metrics
adapters/ami.py     AMI Meeting Corpus download and conversion
config/             default graph schema
sample_data/        15 invented meetings (see sample_data/README.md)
eval/               retrieval eval, agent eval, latency bench, sample eval set
app/                Next.js app: chat, corpus explorer, 3D graph viewer, API routes; app/test/ has the TypeScript tests
tests/              Python unit tests and the cross-language hash fixture
docs/               input format, evaluation method, screenshots
```

## Licence

MIT, see [LICENSE](LICENSE). The AMI Meeting Corpus, if you download it, is CC BY 4.0 and is not part of this
repository. The sample meetings are invented for this repository.
