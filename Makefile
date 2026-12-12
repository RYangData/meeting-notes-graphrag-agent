PY ?= .venv/bin/python

.PHONY: setup sample index test eval dev

setup:            ## Python venv + app dependencies
	uv venv .venv && uv pip install -e '.[dev]'
	cd app && npm ci

sample:           ## Index the synthetic sample offline (no LLM extraction, hash embeddings)
	EMBED_PROVIDER=hash $(PY) -m meetgraph.build --input sample_data/meetings --out artifacts --no-extract

index:            ## Index MEETINGS=<folder> with the configured providers, including LLM extraction
	$(PY) -m meetgraph.build --input $(MEETINGS) --out artifacts

test: sample      ## All unit tests (Python + TypeScript), offline
	$(PY) -m pytest -q
	cd app && npx tsc --noEmit && npx vitest run

eval:             ## Retrieval eval with bootstrap CIs on the current artifacts
	$(PY) eval/run_retrieval.py --artifacts artifacts --evalset $(or $(EVALSET),eval/datasets/sample_evalset.json)

dev:              ## Run the app on http://localhost:3000
	cd app && npm run dev
