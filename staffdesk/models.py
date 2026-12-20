"""Small local models: embeddings, reranker and the two linear classifiers on top of the embeddings."""
import json
import math
from functools import lru_cache

import numpy as np

from .config import ROOT, settings

EMBED, RERANK = "BAAI/bge-small-en-v1.5", "Xenova/ms-marco-MiniLM-L-6-v2"


@lru_cache
def _embedder():
    from fastembed import TextEmbedding
    return TextEmbedding(EMBED, cache_dir=settings().models_dir, threads=2)


@lru_cache
def _reranker():
    from fastembed.rerank.cross_encoder import TextCrossEncoder
    return TextCrossEncoder(RERANK, cache_dir=settings().models_dir, threads=2)


def embed(texts: list[str]) -> np.ndarray:
    return np.array(list(_embedder().embed(texts)))


def rerank(query: str, texts: list[str]) -> list[float]:
    return [float(s) for s in _reranker().rerank(query, texts)] if texts else []


@lru_cache
def _weights(name: str):
    w = json.loads((ROOT / "data" / "training" / f"{name}.json").read_text(encoding="utf-8"))
    return np.array(w["weights"]), np.array(w["bias"]), w.get("labels")


def injection_score(text: str) -> float:
    """Highest probability over the whole text and each sentence, so a buried instruction is not diluted."""
    import re
    parts = [text] + [s for s in re.split(r"(?<=[.!?\n])\s+", text) if len(s) > 12]
    w, b, _ = _weights("injection_model")
    return max(1 / (1 + math.exp(-float(z))) for z in embed(parts[:40]) @ w + b)


def classify_intent(text: str) -> tuple[str, float]:
    w, b, labels = _weights("intent_model")
    z = embed([text])[0] @ w + b
    p = np.exp(z - z.max()); p /= p.sum()
    return labels[int(p.argmax())], float(p.max())
