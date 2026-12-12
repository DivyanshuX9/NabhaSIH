"""Cloudflare Vectorize v2 & Workers AI (@cf/baai/bge-m3) client for NabhaSIH.

Provides cloud-hosted vector search and multilingual (EN/HI/PA) embeddings with
zero local RAM overhead and graceful offline fallback.
"""

from __future__ import annotations

import json
from typing import Any

import httpx

from app.config import Settings, get_settings

_CF_BASE = "https://api.cloudflare.com/client/v4"


def _headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }


def embed_texts(
    texts: list[str],
    *,
    settings: Settings | None = None,
    timeout_s: float = 12.0,
) -> list[list[float]]:
    """Generate multilingual embeddings using Cloudflare Workers AI (`@cf/baai/bge-m3`)."""
    cfg = settings or get_settings()
    if not cfg.cloudflare_configured:
        raise RuntimeError("Cloudflare credentials are not configured")
    if not texts:
        return []

    url = f"{_CF_BASE}/accounts/{cfg.cloudflare_account_id}/ai/run/{cfg.cloudflare_embedding_model}"
    resp = httpx.post(
        url,
        headers=_headers(cfg.cloudflare_api_token),
        json={"text": texts},
        timeout=timeout_s,
    )
    resp.raise_for_status()
    payload = resp.json()
    if not payload.get("success"):
        raise RuntimeError(f"Cloudflare Workers AI error: {payload.get('errors')}")
    data = (payload.get("result") or {}).get("data") or []
    return [list(map(float, vec)) for vec in data]


def ensure_vectorize_index(
    *,
    dimensions: int = 1024,
    metric: str = "cosine",
    description: str = "NabhaSIH multilingual clinical triage + MedQuAD knowledge base",
    settings: Settings | None = None,
    timeout_s: float = 12.0,
) -> dict[str, Any]:
    """Ensure the Cloudflare Vectorize v2 index exists, creating it if needed."""
    cfg = settings or get_settings()
    if not cfg.cloudflare_configured:
        raise RuntimeError("Cloudflare credentials are not configured")

    base_url = f"{_CF_BASE}/accounts/{cfg.cloudflare_account_id}/vectorize/v2/indexes"
    check = httpx.get(
        f"{base_url}/{cfg.cloudflare_vectorize_index}",
        headers=_headers(cfg.cloudflare_api_token),
        timeout=timeout_s,
    )
    if check.status_code == 200 and check.json().get("success"):
        return check.json().get("result") or {}

    create = httpx.post(
        base_url,
        headers=_headers(cfg.cloudflare_api_token),
        json={
            "name": cfg.cloudflare_vectorize_index,
            "description": description,
            "config": {
                "dimensions": dimensions,
                "metric": metric,
            },
        },
        timeout=timeout_s,
    )
    create.raise_for_status()
    data = create.json()
    if not data.get("success"):
        raise RuntimeError(f"Cloudflare Vectorize create error: {data.get('errors')}")
    return data.get("result") or {}


def upsert_vectors(
    records: list[dict[str, Any]],
    *,
    settings: Settings | None = None,
    timeout_s: float = 20.0,
) -> dict[str, Any]:
    """Upsert vector records (`{id, values, metadata}`) into Cloudflare Vectorize v2 via NDJSON."""
    cfg = settings or get_settings()
    if not cfg.cloudflare_configured:
        raise RuntimeError("Cloudflare credentials are not configured")
    if not records:
        return {"count": 0}

    ndjson = "\n".join(json.dumps(rec, ensure_ascii=False) for rec in records)
    url = f"{_CF_BASE}/accounts/{cfg.cloudflare_account_id}/vectorize/v2/indexes/{cfg.cloudflare_vectorize_index}/upsert"
    resp = httpx.post(
        url,
        headers={
            "Authorization": f"Bearer {cfg.cloudflare_api_token}",
            "Content-Type": "application/x-ndjson",
        },
        content=ndjson.encode("utf-8"),
        timeout=timeout_s,
    )
    resp.raise_for_status()
    data = resp.json()
    if not data.get("success"):
        raise RuntimeError(f"Cloudflare Vectorize upsert error: {data.get('errors')}")
    return data.get("result") or {}


def query_vectorize(
    query_text: str,
    *,
    top_k: int = 6,
    filter_meta: dict[str, Any] | None = None,
    settings: Settings | None = None,
    timeout_s: float = 6.0,
) -> list[dict[str, Any]]:
    """Embed `query_text` via Workers AI and query Cloudflare Vectorize v2."""
    cfg = settings or get_settings()
    if not cfg.cloudflare_configured:
        return []

    vectors = embed_texts([query_text], settings=cfg, timeout_s=timeout_s)
    if not vectors:
        return []

    body: dict[str, Any] = {
        "vector": vectors[0],
        "topK": top_k,
        "returnValues": False,
        "returnMetadata": "all",
    }
    if filter_meta:
        body["filter"] = filter_meta

    url = f"{_CF_BASE}/accounts/{cfg.cloudflare_account_id}/vectorize/v2/indexes/{cfg.cloudflare_vectorize_index}/query"
    resp = httpx.post(
        url,
        headers=_headers(cfg.cloudflare_api_token),
        json=body,
        timeout=timeout_s,
    )
    resp.raise_for_status()
    data = resp.json()
    if not data.get("success"):
        return []
    return list((data.get("result") or {}).get("matches") or [])
