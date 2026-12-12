PY ?= .venv/bin/python

.PHONY: help setup sample index test lint build check eval dev

help:             ## List targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-8s %s\n", $$1, $$2}'

setup:            ## Python venv + app dependencies
	uv venv .venv && uv pip install -e '.[dev]'
	cd app && npm ci

sample:           ## Index the synthetic sample offline (no LLM extraction, hash embeddings)
	EMBED_PROVIDER=hash $(PY) -m meetgraph.build --input sample_data/meetings --out artifacts --no-extract

index:            ## Index MEETINGS=<folder> with the configured providers, including LLM extraction
	$(PY) -m meetgraph.build --input $(MEETINGS) --out artifacts

test: sample      ## All unit tests (Python + TypeScript), offline
	$(PY) -m pytest -q
	cd app && npm run typecheck && npm test

lint:             ## ESLint on the app
	cd app && npm run lint

build:            ## Production build of the app
	cd app && npm run build

check: test lint build eval  ## Everything CI runs

eval:             ## Retrieval eval with bootstrap CIs on the current artifacts
	$(PY) eval/run_retrieval.py --artifacts artifacts --evalset $(or $(EVALSET),eval/datasets/sample_evalset.json)

dev:              ## Run the app on http://127.0.0.1:3000
	cd app && npm run dev
