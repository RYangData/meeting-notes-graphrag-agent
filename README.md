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
  subgraph Index["Indexing: python -m meetgraph.build"]
    direction TB
    files[("meeting files<br/>.json or .md")]
    ami["adapters/ami.py<br/>optional AMI download"]
    load["loader.py + text.py<br/>validate, chunk"]
    schema[("config/schema.default.json")]
    extract["extract.py<br/>LLM extraction, cached"]
    gbuild["graph.py<br/>anchors, merge, hubs,<br/>FOLLOWS_UP + SUPERSEDES"]
    embed["EmbedCache<br/>embed chunks + nodes"]
  end
  art[("artifacts/<br/>index.json, embeddings.bin,<br/>graph.json, entity_embeddings.bin")]
  subgraph Models["Model providers"]
    direction TB
    llm["LLM_PROVIDER<br/>Anthropic API or Bedrock"]
    emb["EMBED_PROVIDER<br/>hash, Cohere or Bedrock"]
    rr["RERANK_PROVIDER<br/>none, Cohere or Bedrock"]
  end
  subgraph App["App: Next.js, app/src"]
    direction TB
    mem[("in-memory stores<br/>retrieval/store.ts, graph/store.ts")]
    route["/api/chat<br/>triage + architecture A, B or C"]
    ui["chat, /corpus, /graph, /about"]
  end
  user["user"]
  subgraph Eval["eval/"]
    direction TB
    reval["run_retrieval.py<br/>via meetgraph/retrieval.py"]
    aeval["run_agent_eval.py<br/>+ judge.py"]
  end

  ami --> files
  files --> load
  load --> embed
  load --> extract
  schema --> extract
  extract --> gbuild
  load --> gbuild
  gbuild --> embed
  embed --> art
  gbuild --> art
  extract -.-> llm
  embed -.-> emb
  art --> mem
  mem --> route
  route -.-> llm
  route -.-> emb
  route -.-> rr
  route --> ui
  user --> ui
  art --> reval
  aeval -->|"HTTP"| route
  aeval -.-> llm

  classDef code fill:#e6f4f1,stroke:#0f766e,color:#15171c;
  classDef agent fill:#fdf1e3,stroke:#b45309,color:#15171c;
  classDef store fill:#eef1f5,stroke:#475569,color:#15171c;
  classDef human fill:#e8eefc,stroke:#1d4ed8,color:#15171c;
  class ami,load,gbuild,embed,ui,reval code
  class extract,llm,emb,rr,route,aeval agent
  class files,schema,art,mem store
  class user human
```

Two halves meet only at `artifacts/`: the Python indexer writes static files once, and the Next.js app loads them
into memory, so nothing at serve time needs a database. People and organisations come from attendee lists
(`graph.py`); only the schema's other types come from the LLM, and the temporal edges are computed after the
merge. The retrieval eval reads the same artifacts through a Python twin of the app's retriever, while the agent
eval calls the running app over HTTP.

## Agent workflow

```mermaid
flowchart TD
  req["POST /api/chat"] --> cfg{"chatConfigured()?"}
  cfg -- "no key" --> e503["503: says which variable to set"]
  cfg -- yes --> trim["trimHistory: drop oldest turns<br/>past about 12k tokens"]
  trim --> tri["triage() on the fast model"]
  tri --> intent{"intent?"}
  intent -- conversational --> direct["answer directly<br/>no tools, maxSteps 1"]
  intent -- system --> meta["answer from metaPrompt<br/>no tools"]
  intent -- "corpus, or unparsed reply" --> arch{"architecture<br/>from the sidebar"}
  arch -- "A, default" --> agentA["tool-calling agent<br/>parallel calls in one step"]
  agentA --> more{"needs more?<br/>under maxSteps 8"}
  more -- yes --> tools["semantic_search, hyde if vague<br/>keyword_search, graph_retrieve<br/>expand_graph, get_meeting"]
  tools -- "results, or an error object" --> agentA
  more -- no --> out
  arch -- B --> pipeB["semanticSearch limit 8<br/>with graphRetrieve limit 20<br/>+ full notes of top 3"]
  pipeB --> ansB["one grounded answer<br/>tools not offered"]
  arch -- C --> plan["planner: 1 to 4 sub-queries<br/>as a JSON array"]
  plan --> parsed{"JSON parsed?"}
  parsed -- no --> single["use the original question"]
  parsed -- yes --> workers["per sub-query: semanticSearch 6<br/>with graphRetrieve 15"]
  single --> workers
  workers --> synth["synthesizer answer"]
  ansB --> out
  synth --> out
  direct --> out
  meta --> out
  out{"quota error before any output<br/>and FALLBACK_* set?"}
  out -- yes --> fb["re-run the answer on the<br/>OpenAI-compatible fallback"]
  out -- no --> stream["stream answer with citations<br/>X-Retrieved-Meetings header"]
  fb --> stream

  classDef code fill:#e6f4f1,stroke:#0f766e,color:#15171c;
  classDef agent fill:#fdf1e3,stroke:#b45309,color:#15171c;
  classDef store fill:#eef1f5,stroke:#475569,color:#15171c;
  classDef human fill:#e8eefc,stroke:#1d4ed8,color:#15171c;
  class req,e503,trim,tools,pipeB,single,workers,stream,fb code
  class tri,direct,meta,agentA,ansB,plan,synth agent
```

A cheap triage call decides whether to search at all, and an unparseable triage reply counts as `corpus`, so
retrieval is the safe default. Only architecture A lets the model choose tools and loop (at most 8 steps, and a
failed tool returns an error object the model can work around); B and C retrieve in fixed code and make a single
answer call. The optional fallback model takes over only on a quota or throttle error, at triage or before the
answer has produced any output.

## Design decisions

**1. Retrieval is a set of tools the model chooses between, not one fixed pipeline.** Fact questions go to
hybrid search: each meeting is scored by the mean of its top three chunk similarities (so one lucky chunk cannot
dominate), BM25 catches exact names and jargon, Reciprocal Rank Fusion (k = 60) merges the two, and a
cross-encoder can re-rank. Vague questions can turn on HyDE, which embeds a hypothetical answering note instead
of the short query. Relationship and history questions go to the graph, which returns every meeting linked to
an entity in date order. A single similarity pipeline is simpler, but it ranks the long tail of a customer
history poorly, whereas graph membership is complete by construction.

As the agent workflow above shows, a fast-model triage call first decides whether a message needs the meetings at all (no search on "thanks").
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
[AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/) (about 23 MB, cached in `~/.cache/meetgraph/ami`,
outside the repo) and converts the 142 meetings that have a human-written summary: the summary (abstract,
decisions, actions, open problems) becomes the notes, and the word-level transcription becomes speaker turns.

```bash
.venv/bin/python -m adapters.ami --out data/ami/meetings
.venv/bin/python -m meetgraph.build --input data/ami/meetings --out artifacts
```

The AMI Meeting Corpus is released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) by the AMI
Consortium; cite Carletta, J. et al. (2005), *The AMI Meeting Corpus: A Pre-announcement*, MLMI 2005. None of it
is committed to this repository.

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
