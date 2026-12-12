"""Unit tests for Cloudflare Vectorize + Workers AI integration and /eval/summary."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app.cloudflare_vectorize import embed_texts, ensure_vectorize_index, query_vectorize, upsert_vectors
from app.config import Settings
from app.rag_store import get_kb_retriever


def _cf_settings() -> Settings:
    return Settings(
        port=8001,
        mongodb_uri="mongodb://127.0.0.1:27017/nabha-health",
        ai_provider="groq",
        groq_api_key="dummy-groq",
        groq_model="openai/gpt-oss-120b",
        gemini_api_key="",
        gemini_model="gemini-2.0-flash",
        gemini_embedding_model="models/text-embedding-004",
        ai_offline_fallback=True,
        ai_log_level="INFO",
        request_timeout_s=10.0,
        cloudflare_account_id="acct-123",
        cloudflare_api_token="tok-456",
        cloudflare_vectorize_index="nabha-clinical-kb",
        cloudflare_embedding_model="@cf/baai/bge-m3",
    )


def test_cloudflare_embed_index_upsert_and_query(monkeypatch: pytest.MonkeyPatch) -> None:
    cfg = _cf_settings()

    def fake_post(url: str, **kwargs):
        resp = MagicMock()
        resp.raise_for_status = MagicMock()
        if "/ai/run/" in url:
            resp.json.return_value = {"success": True, "result": {"data": [[0.1] * 1024]}}
        elif "/vectorize/v2/indexes/" in url and url.endswith("/upsert"):
            assert kwargs.get("headers", {}).get("Content-Type") == "application/x-ndjson"
            resp.json.return_value = {"success": True, "result": {"mutationId": "m1"}}
        elif "/vectorize/v2/indexes/" in url and url.endswith("/query"):
            resp.json.return_value = {
                "success": True,
                "result": {"matches": [{"id": "KB-INF-01", "score": 0.91, "metadata": {"id": "KB-INF-01"}}]},
            }
        else:
            resp.json.return_value = {"success": True, "result": {"name": "nabha-clinical-kb"}}
        return resp

    def fake_get(url: str, **kwargs):
        resp = MagicMock()
        resp.status_code = 404
        return resp

    monkeypatch.setattr("app.cloudflare_vectorize.httpx.post", fake_post)
    monkeypatch.setattr("app.cloudflare_vectorize.httpx.get", fake_get)

    vecs = embed_texts(["mereko bukhar hai"], settings=cfg)
    assert len(vecs) == 1 and len(vecs[0]) == 1024

    created = ensure_vectorize_index(settings=cfg)
    assert created["name"] == "nabha-clinical-kb"

    upserted = upsert_vectors([{"id": "KB-INF-01", "values": vecs[0], "metadata": {"id": "KB-INF-01"}}], settings=cfg)
    assert upserted["mutationId"] == "m1"

    matches = query_vectorize("mereko bukhar hai", settings=cfg)
    assert matches and matches[0]["id"] == "KB-INF-01"


def test_retriever_cloudflare_fusion_and_offline_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    retriever = get_kb_retriever()
    monkeypatch.setattr(
        HybridClinicalRetriever := type(retriever),
        "_maybe_cloudflare_search",
        lambda self, q, top_k=6: {"KB-INF-01": 0.94},
    )
    hits = retriever.retrieve("bukhar", k=3)
    assert any(doc.id == "KB-INF-01" for doc, _ in hits)

    # Fallback when Cloudflare raises/returns None
    monkeypatch.setattr(
        HybridClinicalRetriever,
        "_maybe_cloudflare_search",
        lambda self, q, top_k=6: None,
    )
    fallback_hits = retriever.retrieve("chest pain", k=3)
    assert len(fallback_hits) >= 1


def test_eval_summary_endpoint(client: TestClient) -> None:
    resp = client.get("/eval/summary")
    assert resp.status_code == 200
    data = resp.json()
    assert "knowledge_base" in data
    assert data["knowledge_base"]["curated_icmr_who"] >= 20
    assert "vector_store" in data
