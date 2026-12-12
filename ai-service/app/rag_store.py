"""Lightweight hybrid clinical knowledge base retriever.

Combines:
1. BM25 (`rank_bm25`) lexical scoring over curated KB fields + multilingual keywords
2. Pure-Python hashed word + character n-gram TF-IDF vectors indexed in `faiss-cpu`
   (zero local ML models, zero PyTorch/ONNX/HuggingFace downloads)
3. Optional cloud Gemini embedding FAISS index when `GEMINI_API_KEY` is active
   and `use_cloud_embeddings=True` (with graceful fallback to local hybrid index).
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

try:
    import faiss as _faiss  # type: ignore
    _FAISS_AVAILABLE = True
except (ImportError, OSError):
    _faiss = None  # type: ignore
    _FAISS_AVAILABLE = False

import numpy as np
from rank_bm25 import BM25Okapi

from app.config import DATA_DIR, get_settings


class _NumpyFlatIPIndex:
    """Exact inner-product fallback when faiss DLL cannot initialize under tight Windows commit."""

    def __init__(self, dim: int) -> None:
        self.dim = dim
        self._vectors = np.zeros((0, dim), dtype="float32")

    def add(self, vectors: np.ndarray) -> None:
        if vectors.size == 0:
            return
        self._vectors = (
            vectors.astype("float32")
            if self._vectors.shape[0] == 0
            else np.vstack([self._vectors, vectors.astype("float32")])
        )

    def search(self, query_vecs: np.ndarray, k: int) -> tuple[np.ndarray, np.ndarray]:
        n = self._vectors.shape[0]
        if n == 0:
            return np.zeros((query_vecs.shape[0], k), dtype="float32"), -np.ones((query_vecs.shape[0], k), dtype="int64")
        sims = query_vecs.astype("float32") @ self._vectors.T
        top_k = min(k, n)
        indices = np.argsort(-sims, axis=1)[:, :top_k]
        scores = np.take_along_axis(sims, indices, axis=1)
        return scores, indices


def _make_flat_ip_index(dim: int) -> Any:
    if _FAISS_AVAILABLE and _faiss is not None:
        try:
            return _faiss.IndexFlatIP(dim)
        except Exception:
            pass
    return _NumpyFlatIPIndex(dim)

VECTOR_DIM = 512
_TOKEN_RE = re.compile(r"[\w\u0900-\u097F\u0A00-\u0A7F]+", re.UNICODE)


def _tokenize(text: str) -> list[str]:
    return [t.lower() for t in _TOKEN_RE.findall(text or "") if len(t) >= 2]


def _char_ngrams(tokens: list[str], n: int = 3) -> list[str]:
    grams: list[str] = []
    for tok in tokens:
        if len(tok) <= n:
            grams.append(tok)
        else:
            for i in range(len(tok) - n + 1):
                grams.append(tok[i : i + n])
    return grams


def _hash_feature(feature: str) -> tuple[int, float]:
    digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
    val = int.from_bytes(digest, "little")
    idx = val % VECTOR_DIM
    sign = 1.0 if ((val >> 16) & 1) == 0 else -1.0
    return idx, sign


@dataclass
class KBDocument:
    id: str
    title: str
    category: str
    urgency_level: str
    keywords: list[str]
    red_flags: list[str]
    summary: str
    clinical_guidance: str
    home_care_advice: str
    escalation_criteria: str
    multilingual_notes: dict[str, str]
    search_text: str


class HybridClinicalRetriever:
    """In-memory BM25 + FAISS hybrid retriever over `clinical_triage_kb.json`."""

    def __init__(self, docs: list[KBDocument]) -> None:
        self.docs = docs
        self._tokenized_corpus = [_tokenize(d.search_text) for d in docs]
        self._bm25 = BM25Okapi(self._tokenized_corpus)

        # Compute IDF weights over word + 3-gram features
        doc_freq: dict[str, int] = {}
        doc_features: list[list[str]] = []
        for tokens in self._tokenized_corpus:
            feats = tokens + _char_ngrams(tokens, 3)
            doc_features.append(feats)
            for f in set(feats):
                doc_freq[f] = doc_freq.get(f, 0) + 1

        n_docs = max(len(docs), 1)
        self._idf: dict[str, float] = {
            f: math.log((1.0 + n_docs) / (1.0 + df)) + 1.0
            for f, df in doc_freq.items()
        }

        matrix = np.zeros((len(docs), VECTOR_DIM), dtype="float32")
        for row_idx, feats in enumerate(doc_features):
            matrix[row_idx] = self._vectorize_features(feats)

        self._faiss_index = _make_flat_ip_index(VECTOR_DIM)
        if len(docs) > 0:
            self._faiss_index.add(matrix)

        self._gemini_index: Any = None
        self._gemini_embedder: Any = None

    def _vectorize_features(self, features: list[str]) -> np.ndarray:
        vec = np.zeros(VECTOR_DIM, dtype="float32")
        if not features:
            return vec
        tf: dict[str, int] = {}
        for feat in features:
            tf[feat] = tf.get(feat, 0) + 1
        for feat, count in tf.items():
            idf = self._idf.get(feat, 1.0)
            weight = (1.0 + math.log(count)) * idf
            idx, sign = _hash_feature(feat)
            vec[idx] += sign * weight
        norm = float(np.linalg.norm(vec))
        if norm > 0.0:
            vec /= norm
        return vec

    def _embed_query(self, query: str) -> np.ndarray:
        tokens = _tokenize(query)
        feats = tokens + _char_ngrams(tokens, 3)
        return self._vectorize_features(feats).reshape(1, -1)

    def _maybe_gemini_search(self, query: str, k: int) -> dict[int, float] | None:
        settings = get_settings()
        if settings.resolved_mode() != "gemini" or not settings.gemini_api_key:
            return None
        try:
            from langchain_google_genai import GoogleGenerativeAIEmbeddings

            if self._gemini_embedder is None:
                self._gemini_embedder = GoogleGenerativeAIEmbeddings(
                    model=settings.gemini_embedding_model,
                    google_api_key=settings.gemini_api_key,
                )
            if self._gemini_index is None:
                doc_texts = [f"{d.title}. {d.summary} {d.clinical_guidance}" for d in self.docs]
                vecs = np.array(self._gemini_embedder.embed_documents(doc_texts), dtype="float32")
                norms = np.linalg.norm(vecs, axis=1, keepdims=True)
                norms[norms == 0] = 1.0
                vecs = vecs / norms
                idx = _make_flat_ip_index(vecs.shape[1])
                idx.add(vecs)
                self._gemini_index = idx

            q_vec = np.array([self._gemini_embedder.embed_query(query)], dtype="float32")
            q_norm = np.linalg.norm(q_vec, axis=1, keepdims=True)
            q_norm[q_norm == 0] = 1.0
            q_vec = q_vec / q_norm
            scores, indices = self._gemini_index.search(q_vec, min(k * 2, len(self.docs)))
            return {int(i): float(s) for i, s in zip(indices[0], scores[0]) if i >= 0}
        except Exception:
            return None

    def retrieve(
        self,
        query: str,
        *,
        k: int = 4,
        use_cloud_embeddings: bool = False,
    ) -> list[tuple[KBDocument, float]]:
        if not self.docs:
            return []

        q_tokens = _tokenize(query)
        bm25_raw = self._bm25.get_scores(q_tokens) if q_tokens else np.zeros(len(self.docs))
        bm25_max = float(np.max(bm25_raw)) if len(bm25_raw) > 0 else 0.0
        bm25_norm = (bm25_raw / bm25_max) if bm25_max > 0 else np.zeros(len(self.docs))

        q_vec = self._embed_query(query)
        faiss_scores, faiss_indices = self._faiss_index.search(q_vec, len(self.docs))
        dense_map: dict[int, float] = {}
        for idx, sc in zip(faiss_indices[0], faiss_scores[0]):
            if idx >= 0:
                dense_map[int(idx)] = max(0.0, float(sc))

        gemini_map = self._maybe_gemini_search(query, k) if use_cloud_embeddings else None

        # Exact keyword boost for crisp clinical/multilingual matching
        q_lower = (query or "").lower()
        results: list[tuple[KBDocument, float]] = []
        for idx, doc in enumerate(self.docs):
            kw_hits = sum(1 for kw in doc.keywords if kw.lower() in q_lower)
            kw_boost = min(0.35, kw_hits * 0.12)
            base_score = 0.50 * float(bm25_norm[idx]) + 0.35 * dense_map.get(idx, 0.0) + kw_boost
            if gemini_map and idx in gemini_map:
                base_score = 0.65 * base_score + 0.35 * max(0.0, gemini_map[idx])
            results.append((doc, round(min(base_score, 1.0), 4)))

        results.sort(key=lambda pair: pair[1], reverse=True)
        return results[:k]


@lru_cache(maxsize=1)
def get_kb_retriever() -> HybridClinicalRetriever:
    kb_path = DATA_DIR / "clinical_triage_kb.json"
    with kb_path.open("r", encoding="utf-8") as f:
        raw_docs = json.load(f)

    docs: list[KBDocument] = []
    for item in raw_docs:
        notes_text = " ".join(item.get("multilingual_notes", {}).values())
        search_text = " ".join(
            [
                item.get("id", ""),
                item.get("title", ""),
                item.get("category", ""),
                " ".join(item.get("keywords", [])),
                " ".join(item.get("red_flags", [])),
                item.get("summary", ""),
                item.get("clinical_guidance", ""),
                item.get("home_care_advice", ""),
                notes_text,
            ]
        )
        docs.append(
            KBDocument(
                id=item["id"],
                title=item["title"],
                category=item["category"],
                urgency_level=item.get("urgency_level", "routine"),
                keywords=item.get("keywords", []),
                red_flags=item.get("red_flags", []),
                summary=item.get("summary", ""),
                clinical_guidance=item.get("clinical_guidance", ""),
                home_care_advice=item.get("home_care_advice", ""),
                escalation_criteria=item.get("escalation_criteria", ""),
                multilingual_notes=item.get("multilingual_notes", {}),
                search_text=search_text,
            )
        )
    return HybridClinicalRetriever(docs)
