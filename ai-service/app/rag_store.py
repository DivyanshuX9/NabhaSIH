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

from app.cloudflare_vectorize import query_vectorize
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

# Romanized Hindi / Punjabi -> Canonical Clinical English synonym expansion
_ROMANIZED_CLINICAL_MAP: list[tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"\b(?:tez\s+bukh?aar|tez\s+bukhar|high\s+bukhar)\b", re.I), "high fever temperature chills", "high fever"),
    (re.compile(r"\b(?:bukh?aar|bukhar|taap|tap)\b", re.I), "fever temperature viral fever", "fever"),
    (re.compile(r"\b(?:thandi|thand\s+lag|kampkampi|kambni|kaanp)\b", re.I), "chills rigors shivering", "chills"),
    (re.compile(r"\b(?:khaansi|khansi|khangan|khangh)\b", re.I), "cough respiratory", "cough"),
    (re.compile(r"\b(?:zukam|zukaam|sardi|naak\s+behna)\b", re.I), "cold runny nose coryza", "common cold"),
    (re.compile(r"\b(?:gala\s+kharab|gale\s+me\s+dard|gale\s+vich\s+dard|gal\s+kharab)\b", re.I), "sore throat", "sore throat"),
    (re.compile(r"\b(?:sir\s+dard|sar\s+dard|sardard)\b", re.I), "headache", "headache"),
    (re.compile(r"\b(?:badan\s+dard|jism\s+dard|pinday\s+dard|hath\s+pair\s+dard)\b", re.I), "body ache myalgia", "body ache"),
    (re.compile(r"\b(?:pet\s+dard|pet\s+me\s+dard|dhid\s+dard|dhidd\s+vich\s+dard)\b", re.I), "abdominal pain stomach pain", "abdominal pain"),
    (re.compile(r"\b(?:ulti|ultiyan|qay|vomiting)\b", re.I), "vomiting nausea", "vomiting"),
    (re.compile(r"\b(?:dast|julab|loose\s+motion)\b", re.I), "diarrhea loose motions dehydration", "diarrhea"),
    (re.compile(r"\b(?:chakkar|chakar|ghabrahat)\b", re.I), "dizziness vertigo dehydration", "dizziness"),
    (re.compile(r"\b(?:kamzori|kamjori|thakan|susti)\b", re.I), "fatigue weakness lethargy anemia hydration", "weakness"),
    (re.compile(r"\b(?:saans|saah|dum\s+ghut)\b", re.I), "shortness of breath dyspnea breathing", "breathing difficulty"),
    (re.compile(r"\b(?:seene|sine|chhati|chhaati)\b", re.I), "chest cardiac", "chest symptom"),
    (re.compile(r"\b(?:peshab|pishab|moot)\b", re.I), "urination uti urinary", "urinary symptom"),
    (re.compile(r"\b(?:jalan|sujan|khujli|daane|dane)\b", re.I), "burning itching rash", "rash/burning"),
    (re.compile(r"\b(?:khoon|khun|lahu)\b", re.I), "bleeding hemorrhage", "bleeding"),
    (re.compile(r"\b(?:behosh|behoshi|behoshi|daura)\b", re.I), "unconscious fainted seizure", "unconsciousness/seizure"),
    (re.compile(r"\b(?:sugar|shugar|madhumeh)\b", re.I), "diabetes blood sugar", "blood sugar"),
    (re.compile(r"\b(?:bp|blood\s+pressure)\b", re.I), "blood pressure hypertension", "blood pressure"),
]


def normalize_clinical_query(query: str) -> tuple[str, list[str]]:
    """Expand Romanized Hindi/Punjabi terms to clinical English for accurate RAG retrieval."""
    raw = (query or "").strip()
    expansions: list[str] = []
    symptoms: list[str] = []
    for pattern, eng_terms, symptom_label in _ROMANIZED_CLINICAL_MAP:
        if pattern.search(raw):
            expansions.append(eng_terms)
            if symptom_label not in symptoms:
                symptoms.append(symptom_label)
    expanded = f"{raw} {' '.join(expansions)}".strip() if expansions else raw
    return expanded, symptoms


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
    age_group: str = "all"
    sex_specific: str = "all"
    source: str = "curated_icmr_who"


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

    def _maybe_cloudflare_search(self, query: str, top_k: int = 6) -> dict[str, float] | None:
        settings = get_settings()
        if settings.resolved_vector_store() != "cloudflare_vectorize":
            return None
        try:
            matches = query_vectorize(query, top_k=top_k, settings=settings, timeout_s=5.0)
            out: dict[str, float] = {}
            for m in matches:
                doc_id = str(m.get("id") or (m.get("metadata") or {}).get("id") or "")
                if doc_id:
                    out[doc_id] = max(0.0, float(m.get("score") or 0.0))
            return out or None
        except Exception:
            return None

    def retrieve(
        self,
        query: str,
        *,
        k: int = 4,
        use_cloud_embeddings: bool = False,
        patient_age: int | None = None,
        patient_gender: str | None = None,
        include_pediatric: bool = False,
        include_obstetric: bool = False,
        min_score: float = 0.14,
    ) -> list[tuple[KBDocument, float]]:
        if not self.docs:
            return []

        normalized_query, _ = normalize_clinical_query(query)
        q_tokens = _tokenize(normalized_query)
        bm25_raw = self._bm25.get_scores(q_tokens) if q_tokens else np.zeros(len(self.docs))
        bm25_max = float(np.max(bm25_raw)) if len(bm25_raw) > 0 else 0.0
        bm25_norm = (bm25_raw / bm25_max) if bm25_max > 0 else np.zeros(len(self.docs))

        q_vec = self._embed_query(normalized_query)
        faiss_scores, faiss_indices = self._faiss_index.search(q_vec, len(self.docs))
        dense_map: dict[int, float] = {}
        for idx, sc in zip(faiss_indices[0], faiss_scores[0]):
            if idx >= 0:
                dense_map[int(idx)] = max(0.0, float(sc))

        gemini_map = self._maybe_gemini_search(normalized_query, k) if use_cloud_embeddings else None
        cf_map = self._maybe_cloudflare_search(normalized_query, top_k=max(k * 2, 6))

        # Exact keyword boost over normalized clinical query
        q_lower = normalized_query.lower()
        is_adult_known = patient_age is not None and patient_age >= 14
        is_male_known = (patient_gender or "").strip().lower() == "male"
        self_markers = ("mereko", "mujhe", "mainu", "menu", "i have", "my ", "i am", "i feel")
        looks_like_adult_self = any(m in q_lower for m in self_markers) and not include_pediatric

        results: list[tuple[KBDocument, float]] = []
        fallback_candidates: list[tuple[KBDocument, float]] = []

        for idx, doc in enumerate(self.docs):
            # Demographic safety filters: do not surface pediatric breastfeeding for adults or pregnancy for males
            if doc.age_group == "pediatric" and not include_pediatric:
                if is_adult_known or looks_like_adult_self:
                    continue
            if doc.sex_specific == "female" and is_male_known and not include_obstetric:
                continue

            kw_hits = sum(1 for kw in doc.keywords if kw.lower() in q_lower)
            kw_boost = min(0.35, kw_hits * 0.12)
            base_score = 0.50 * float(bm25_norm[idx]) + 0.35 * dense_map.get(idx, 0.0) + kw_boost
            if doc.source == "curated_icmr_who":
                base_score += 0.03
            if cf_map and doc.id in cf_map:
                base_score = 0.55 * base_score + 0.45 * max(0.0, cf_map[doc.id])
            elif gemini_map and idx in gemini_map:
                base_score = 0.65 * base_score + 0.35 * max(0.0, gemini_map[idx])
            score = round(min(base_score, 1.0), 4)
            fallback_candidates.append((doc, score))
            if score >= min_score:
                results.append((doc, score))

        if results:
            results.sort(key=lambda pair: pair[1], reverse=True)
            return results[:k]

        # If nothing crossed min_score, return at most top general primary care doc (never irrelevant toxicology/peds)
        fallback_candidates.sort(key=lambda pair: pair[1], reverse=True)
        general = [pair for pair in fallback_candidates if pair[0].age_group == "all" and pair[0].category in ("primary_care", "infectious_disease", "pharmacology")]
        return general[:1] if general else fallback_candidates[:1]


@lru_cache(maxsize=1)
def get_kb_retriever() -> HybridClinicalRetriever:
    raw_docs: list[dict[str, Any]] = []
    kb_path = DATA_DIR / "clinical_triage_kb.json"
    with kb_path.open("r", encoding="utf-8") as f:
        for item in json.load(f):
            item.setdefault("source", "curated_icmr_who")
            raw_docs.append(item)

    medquad_path = DATA_DIR / "medquad_primary_care.json"
    if medquad_path.is_file():
        with medquad_path.open("r", encoding="utf-8") as f:
            for item in json.load(f):
                item.setdefault("source", "medquad_nih")
                raw_docs.append(item)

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
                age_group=item.get("age_group", "all"),
                sex_specific=item.get("sex_specific", "all"),
                source=item.get("source", "curated_icmr_who"),
            )
        )
    return HybridClinicalRetriever(docs)
