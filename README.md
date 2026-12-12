# Meeting notes GraphRAG agent

A multi-turn chat agent that answers questions over a folder of meeting notes and transcripts. It combines a
hybrid retriever (dense vectors plus BM25, fused with Reciprocal Rank Fusion, optional cross-encoder rerank)
with a typed knowledge graph that an LLM extracts from the notes against a configurable schema. The model picks
the right retrieval per question: similarity search for facts, the graph for "how has X developed" and "did that
decision change" questions that similarity search answers badly because the evidence is spread across many
meetings. It ships with an evaluation harness (IR metrics with bootstrap confidence intervals, an LLM judge,
a model latency bench) and three agent architectures that can be compared on the same retrieval code.

Started as an exercise on a private meeting corpus; this version is corpus-agnostic and ships with synthetic sample data.

## Run it locally

Requirements: Python 3.11+, Node 20+, and [uv](https://docs.astral.sh/uv/) (or plain `pip`).

```bash
make setup          # Python venv + npm install
make sample         # index the 15 synthetic sample meetings (offline: no LLM extraction, hash embeddings)
make test           # Python and TypeScript unit tests, offline

cp .env.example app/.env.local    # then set ANTHROPIC_API_KEY
make dev                          # http://localhost:3000
```

The index, the corpus explorer (`/corpus`), the graph viewer (`/graph`), the tests and the retrieval eval all run
without any API key. Chatting needs a model: an Anthropic API key by default, or Amazon Bedrock through your
own AWS credentials (`LLM_PROVIDER=bedrock`, see `.env.example`).

The offline sample uses a deterministic hash embedder, which is lexical rather than semantic, and skips the
LLM extraction, so its graph holds only people, organisations and their meeting links. For the full pipeline:

```bash
export ANTHROPIC_API_KEY=...                 # LLM extraction of projects, decisions, action items, ...
export EMBED_PROVIDER=cohere COHERE_API_KEY=...   # or EMBED_PROVIDER=bedrock with AWS credentials
.venv/bin/python -m meetgraph.build --input sample_data/meetings --out artifacts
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

## How it works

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

Three decisions shape it:

**1. Retrieval is a set of tools the model chooses between, not one fixed pipeline.** Fact questions go to
hybrid search: dense similarity (each meeting scored by the mean of its top three chunk similarities, so one
lucky chunk cannot dominate) plus BM25 for exact names and jargon, fused with Reciprocal Rank Fusion (k = 60),
optionally re-ranked by a cross-encoder. Vague questions can turn on HyDE, which embeds a hypothetical answering
note instead of the short query. Relationship and history questions go to the graph, which returns every
meeting linked to an entity in date order: similarity search ranks a long tail of related meetings poorly,
while graph membership is complete by construction.

**2. The graph has a fixed, configurable schema, and the temporal edges are computed rather than extracted.**
People and organisations come from attendee lists, never from the LLM, so the anchors are exact. The LLM
extracts only the schema's types from each meeting's notes; unknown types and relations are dropped, and
near-duplicate labels are merged across meetings (exact, then fuzzy match). FOLLOWS_UP edges chain consecutive
meetings of the same person, organisation, customer or project, and SUPERSEDES links a later decision to the
earlier one about the same project or topic, so "did the cut-over date change?" has an edge to follow.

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

**3. No database at serve time.** The indexer writes static files that the server loads into memory. A
brute-force cosine scan over tens of thousands of chunks takes milliseconds, so a vector database would add
operations without adding speed at this scale. The Python indexer and the TypeScript app share the
tokenizer, BM25 parameters and the hash embedder; a shared fixture (`tests/fixtures/hash_embed.json`) is checked
by both test suites so the two sides cannot drift.

### Routing and the three architectures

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

A cheap triage call first decides whether the message needs the meetings at all, which stops the agent from
searching on "thanks" or "how does your search work?". Questions that do need them run through the architecture
chosen in the sidebar: **A** is one agent with all tools, issuing searches in parallel and expanding graph hops
only when one hop was not enough; **B** has no agency and is the control; **C** decomposes the question into
sub-queries first. All three call the same retrieval functions, so comparing them measures orchestration, not
retrieval. Every prompt that sees retrieved text tells the model to treat it as data, not instructions.

### Models

| role | default | alternative |
|---|---|---|
| answers, planner, extraction, judge | `claude-sonnet-5-5` (Anthropic API) | any Bedrock model id (`LLM_PROVIDER=bedrock`) |
| triage, HyDE | `claude-haiku-5-5` | Bedrock fast model id |
| embeddings | `hash` (offline, lexical) | Cohere `embed-v4.0`, or Bedrock (Titan v2 or Cohere) |
| rerank | none | Cohere `rerank-v3.5`, or Bedrock |
| quota fallback | off | any OpenAI-compatible endpoint (`FALLBACK_*`) |

Queries are always embedded with the provider and model recorded in the index, so the app cannot compare
vectors from two different embedders.

## Evaluation

The harness is described in [docs/EVALUATION.md](docs/EVALUATION.md):

- `eval/run_retrieval.py`: recall@5/@10, success@5, MRR and nDCG@10 for dense, BM25, hybrid, hybrid+rerank,
  graph and hybrid+graph, each with a bootstrap 95% confidence interval and a per-category breakdown. Runs offline.
- `eval/run_agent_eval.py`: each architecture end to end against the running app, several runs per question;
  recall of the meetings it surfaced, latency, and an LLM judge scoring faithfulness, answering the question,
  conciseness and citations separately.
- `eval/latency_bench.py`: main versus fast model on each subtask, latency and quality together.

**Results.** None are published yet. The bundled eval set (16 questions over the 15 synthetic meetings) exists
to prove the harness runs end to end; on a corpus that small its scores carry no information. Published results
should come from running the harness on a public corpus such as AMI, with the command recorded next to them:

| corpus | embeddings | strategy | R@10 [95% CI] | MRR [95% CI] | nDCG@10 [95% CI] |
|---|---|---|---|---|---|
| AMI (n = ?) | | hybrid | | | |
| | | graph | | | |
| | | hybrid+graph | | | |

```bash
python -m adapters.ami --out data/ami/meetings
EMBED_PROVIDER=cohere python -m meetgraph.build --input data/ami/meetings --out artifacts
python eval/run_retrieval.py --evalset eval/datasets/ami_evalset.json   # write this eval set first
```

## Repository layout

```
meetgraph/          indexing + eval library (loader, chunking, providers, schema, extraction, graph, retrieval twin, metrics)
adapters/ami.py     AMI Meeting Corpus download and conversion
config/             default graph schema
sample_data/        15 synthetic meetings (invented; see sample_data/README.md)
eval/               retrieval eval, agent eval, latency bench, sample eval set
app/                Next.js app: chat, corpus explorer, 3D graph viewer, API routes
tests/              Python unit tests (+ the cross-language hash fixture); app/test/ has the TypeScript tests
docs/               input format, evaluation method
```

Tracing: set `PHOENIX_TRACING=1` and run a local [Arize Phoenix](https://github.com/Arize-ai/phoenix) collector
to see every model call, tool call and token count per request.

## Known limits

- The bundled sample is tiny and synthetic. Retrieval quality on real meetings is unmeasured in this repo.
- The default hash embedder matches words, not meaning. Use Cohere or Bedrock embeddings for real use.
- Extraction quality depends on the notes: meetings with only a transcript are extracted from the first
  8,000 characters of the transcript.
- Entity resolution is by exact and fuzzy label match; the same person under two spellings without an email
  becomes two nodes.
- The whole index is held in memory, which suits thousands of meetings, not millions.
- The chat path has been type-checked, built and unit-tested without a model key; the live model calls
  (triage, the three architectures, HyDE, extraction, the judge) still need a run with a real key.
- The app has no authentication. Run it locally; do not expose it on a network with private meetings indexed.

## Licence

MIT, see [LICENSE](LICENSE). The AMI Meeting Corpus, if you download it, is CC BY 4.0 and is not part of this
repository. The sample meetings are invented for this repository.
