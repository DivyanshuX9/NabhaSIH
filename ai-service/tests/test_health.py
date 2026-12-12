"""Tests for /health and environment key-loading configuration."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings


def test_health_endpoint_local_fallback(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["service"] == "nabha-ai-service"
    assert data["mode"] == "local_fallback"
    assert data["kb_documents"] >= 18
    assert data["mongo_connected"] is True


def test_config_supports_uppercase_and_lowercase_groq_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    # Lowercase groq_api_key (as in backend/.env)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.setenv("groq_api_key", "gsk_test_lowercase_secret")
    monkeypatch.setenv("AI_PROVIDER", "auto")
    cfg = get_settings()
    assert cfg.resolved_mode() == "groq"
    assert "gsk_test_lowercase_secret" not in str(cfg.safe_summary())

    # Uppercase GROQ_API_KEY takes precedence
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test_uppercase_secret")
    cfg2 = get_settings()
    assert cfg2.resolved_mode() == "groq"

    # Gemini fallback when groq keys absent
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("groq_api_key", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "AIza_test_secret")
    cfg3 = get_settings()
    assert cfg3.resolved_mode() == "gemini"
    assert "AIza_test_secret" not in str(cfg3.safe_summary())

    # Explicit local overrides even when keys exist
    monkeypatch.setenv("AI_PROVIDER", "local")
    cfg4 = get_settings()
    assert cfg4.resolved_mode() == "local_fallback"
