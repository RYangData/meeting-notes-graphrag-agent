"""Model access for indexing and evaluation, chosen by environment variables.

  LLM_PROVIDER     anthropic (default) | bedrock
  EMBED_PROVIDER   hash (default, offline) | cohere | bedrock
  RERANK_PROVIDER  none (default) | cohere | bedrock

Anthropic uses the official SDK with ANTHROPIC_API_KEY. Bedrock uses the standard AWS
credential chain (AWS_PROFILE / AWS_REGION / instance role); no profile name is assumed.
The TypeScript app mirrors these options in app/src/lib/providers/.
"""
from __future__ import annotations

import json
import os
import time
import urllib.request
from dataclasses import dataclass

from .text import HASH_DIM, hash_embed

ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5-5")
ANTHROPIC_FAST_MODEL = os.environ.get("ANTHROPIC_FAST_MODEL", "claude-haiku-5-5")


class ProviderError(RuntimeError):
    pass


def _env(name: str) -> str:
    v = os.environ.get(name, "").strip()
    if not v:
        raise ProviderError(f"{name} is not set (see .env.example)")
    return v


def _retry(fn, tries: int = 6):
    """Retry throttling / transient failures with exponential backoff."""
    for i in range(tries):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001 - provider SDKs raise many types
            msg = f"{type(e).__name__} {e}".lower()
            transient = any(t in msg for t in ("throttl", "rate", "timeout", "429", "500", "502", "503", "529", "overloaded"))
            if not transient or i == tries - 1:
                raise
            time.sleep(0.5 * 2**i)


def _bedrock_runtime():
    import boto3  # optional dependency: pip install '.[bedrock]'

    return boto3.Session(region_name=os.environ.get("AWS_REGION")).client("bedrock-runtime")


# ---------------------------------------------------------------- chat

def llm_provider() -> str:
    return os.environ.get("LLM_PROVIDER", "anthropic").strip().lower()


def chat(prompt: str, system: str | None = None, max_tokens: int = 4000, fast: bool = False) -> str:
    """One user turn in, text out. ``fast`` selects the smaller model (triage, HyDE, latency tests)."""
    provider = llm_provider()
    if provider == "anthropic":
        import anthropic

        client = anthropic.Anthropic()
        kwargs = dict(
            model=ANTHROPIC_FAST_MODEL if fast else ANTHROPIC_MODEL,
            max_tokens=max_tokens,
            messages=[{"role": "user", "content": prompt}],
        )
        if system:
            kwargs["system"] = system
        resp = client.messages.create(**kwargs)
        if resp.stop_reason == "refusal":
            raise ProviderError("model declined the request (stop_reason=refusal)")
        return "".join(b.text for b in resp.content if b.type == "text")
    if provider == "bedrock":
        model = _env("BEDROCK_FAST_MODEL" if fast else "BEDROCK_CHAT_MODEL")
        rt = _bedrock_runtime()
        kwargs = dict(modelId=model, messages=[{"role": "user", "content": [{"text": prompt}]}],
                      inferenceConfig={"maxTokens": max_tokens})
        if system:
            kwargs["system"] = [{"text": system}]

        def call():
            r = rt.converse(**kwargs)
            return "".join(b.get("text", "") for b in r["output"]["message"]["content"])

        return _retry(call)
    raise ProviderError(f"unknown LLM_PROVIDER: {provider}")


def model_name(fast: bool = False) -> str:
    if llm_provider() == "bedrock":
        return os.environ.get("BEDROCK_FAST_MODEL" if fast else "BEDROCK_CHAT_MODEL", "")
    return ANTHROPIC_FAST_MODEL if fast else ANTHROPIC_MODEL


# ---------------------------------------------------------------- embeddings

@dataclass(frozen=True)
class EmbedSpec:
    provider: str  # hash | cohere | bedrock
    model: str
    dim: int

    def as_dict(self) -> dict:
        return {"provider": self.provider, "model": self.model, "dim": self.dim}


def embed_spec_from_env() -> EmbedSpec:
    provider = os.environ.get("EMBED_PROVIDER", "hash").strip().lower()
    if provider == "hash":
        return EmbedSpec("hash", "fnv1a-unigram-bigram", HASH_DIM)
    if provider == "cohere":
        return EmbedSpec("cohere", os.environ.get("COHERE_EMBED_MODEL", "embed-v4.0"), int(os.environ.get("EMBED_DIM", "1024")))
    if provider == "bedrock":
        return EmbedSpec("bedrock", os.environ.get("BEDROCK_EMBED_MODEL", "amazon.titan-embed-text-v2:0"), int(os.environ.get("EMBED_DIM", "1024")))
    raise ProviderError(f"unknown EMBED_PROVIDER: {provider}")


def embed(spec: EmbedSpec, texts: list[str], purpose: str = "document") -> list[list[float]]:
    """Embed texts. ``purpose`` is "document" or "query" (Cohere embeds them into different sub-spaces)."""
    if not texts:
        return []
    if spec.provider == "hash":
        return [hash_embed(t, spec.dim) for t in texts]
    input_type = "search_query" if purpose == "query" else "search_document"
    out: list[list[float]] = []
    if spec.provider == "cohere":
        key = _env("COHERE_API_KEY")
        for i in range(0, len(texts), 96):
            body = json.dumps({"model": spec.model, "texts": [t[:40000] for t in texts[i:i + 96]], "input_type": input_type,
                               "embedding_types": ["float"], "output_dimension": spec.dim}).encode()

            def call(body=body):
                req = urllib.request.Request("https://api.cohere.com/v2/embed", data=body,
                                             headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=120) as r:
                    return json.loads(r.read())["embeddings"]["float"]

            out.extend(_retry(call))
        return out
    if spec.provider == "bedrock":
        rt = _bedrock_runtime()
        if "titan" in spec.model:
            for t in texts:
                body = json.dumps({"inputText": t[:30000], "dimensions": spec.dim, "normalize": True})
                r = _retry(lambda body=body: rt.invoke_model(modelId=spec.model, body=body))
                out.append(json.loads(r["body"].read())["embedding"])
            return out
        for i in range(0, len(texts), 96):  # Cohere on Bedrock
            body = json.dumps({"texts": [t[:40000] for t in texts[i:i + 96]], "input_type": input_type,
                               "embedding_types": ["float"], "output_dimension": spec.dim})
            r = _retry(lambda body=body: rt.invoke_model(modelId=spec.model, body=body))
            emb = json.loads(r["body"].read())["embeddings"]
            out.extend(emb["float"] if isinstance(emb, dict) else emb)
        return out
    raise ProviderError(f"unknown embedding provider: {spec.provider}")


# ---------------------------------------------------------------- rerank

def rerank_provider() -> str:
    return os.environ.get("RERANK_PROVIDER", "none").strip().lower()


def rerank(query: str, documents: list[str], top_n: int | None = None) -> list[tuple[int, float]]:
    """Cross-encoder rerank. Returns (index, score) best first; identity order when RERANK_PROVIDER=none."""
    provider = rerank_provider()
    if not documents:
        return []
    top_n = top_n or len(documents)
    if provider == "none":
        return [(i, 1.0 / (i + 1)) for i in range(min(top_n, len(documents)))]
    if provider == "cohere":
        key = _env("COHERE_API_KEY")
        body = json.dumps({"model": os.environ.get("COHERE_RERANK_MODEL", "rerank-v3.5"), "query": query,
                           "documents": documents, "top_n": top_n}).encode()

        def call():
            req = urllib.request.Request("https://api.cohere.com/v2/rerank", data=body,
                                         headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return [(x["index"], x["relevance_score"]) for x in json.loads(r.read())["results"]]

        return _retry(call)
    if provider == "bedrock":
        rt = _bedrock_runtime()
        body = json.dumps({"query": query, "documents": documents, "top_n": top_n, "api_version": 2})
        model = os.environ.get("BEDROCK_RERANK_MODEL", "cohere.rerank-v3-5:0")
        r = _retry(lambda: rt.invoke_model(modelId=model, body=body))
        return [(x["index"], x["relevance_score"]) for x in json.loads(r["body"].read())["results"]]
    raise ProviderError(f"unknown RERANK_PROVIDER: {provider}")
