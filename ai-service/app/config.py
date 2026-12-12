"""Configuration loader for NabhaSIH AI Microservice.

Loads `ai-service/.env` first and falls back to `../backend/.env` without
overriding explicit process environment variables. Supports both uppercase
`GROQ_API_KEY` and lowercase `groq_api_key`. Never logs or exposes secrets.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv

AI_SERVICE_ROOT = Path(__file__).resolve().parent.parent
APP_DIR = Path(__file__).resolve().parent
DATA_DIR = APP_DIR / "data"


def load_env_files(*, override: bool = False) -> None:
    """Load app/.env, local .env, and fallback ../backend/.env without overriding process env."""
    app_env = APP_DIR / ".env"
    local_env = AI_SERVICE_ROOT / ".env"
    backend_env = AI_SERVICE_ROOT.parent / "backend" / ".env"
    if app_env.is_file():
        load_dotenv(dotenv_path=app_env, override=override)
    if local_env.is_file():
        load_dotenv(dotenv_path=local_env, override=override)
    if backend_env.is_file():
        load_dotenv(dotenv_path=backend_env, override=override)


# Initial load at import time (respects explicit process env vars).
load_env_files(override=False)

ProviderMode = Literal["groq", "gemini", "local_fallback"]


@dataclass(frozen=True)
class Settings:
    port: int
    mongodb_uri: str
    ai_provider: str
    groq_api_key: str
    groq_model: str
    gemini_api_key: str
    gemini_model: str
    gemini_embedding_model: str
    ai_offline_fallback: bool
    ai_log_level: str
    request_timeout_s: float
    cloudflare_account_id: str = ""
    cloudflare_api_token: str = ""
    cloudflare_vectorize_index: str = "nabha-clinical-kb"
    cloudflare_embedding_model: str = "@cf/baai/bge-m3"

    @property
    def cloudflare_configured(self) -> bool:
        return bool(self.cloudflare_account_id and self.cloudflare_api_token)

    def resolved_vector_store(self) -> str:
        if self.resolved_mode() != "local_fallback" and self.cloudflare_configured:
            return "cloudflare_vectorize"
        return "local_hybrid"

    def resolved_mode(self, override_provider: str | None = None) -> ProviderMode:
        provider = (override_provider or self.ai_provider or "auto").strip().lower()
        if provider in ("local", "local_fallback", "mock"):
            return "local_fallback"
        if provider == "groq":
            if self.groq_api_key:
                return "groq"
            return "local_fallback" if self.ai_offline_fallback else "groq"
        if provider == "gemini":
            if self.gemini_api_key:
                return "gemini"
            return "local_fallback" if self.ai_offline_fallback else "gemini"
        # "auto"
        if self.groq_api_key:
            return "groq"
        if self.gemini_api_key:
            return "gemini"
        return "local_fallback"

    def safe_summary(self) -> dict:
        """Non-secret configuration summary safe for logs/diagnostics."""
        return {
            "port": self.port,
            "ai_provider": self.ai_provider,
            "resolved_mode": self.resolved_mode(),
            "groq_configured": bool(self.groq_api_key),
            "gemini_configured": bool(self.gemini_api_key),
            "groq_model": self.groq_model,
            "gemini_model": self.gemini_model,
            "ai_offline_fallback": self.ai_offline_fallback,
            "cloudflare_configured": self.cloudflare_configured,
            "vector_store": self.resolved_vector_store(),
            "cloudflare_vectorize_index": self.cloudflare_vectorize_index,
        }


def get_settings() -> Settings:
    """Build Settings dynamically from current process env (and .env if missing)."""
    groq_key = (
        os.environ.get("GROQ_API_KEY")
        or os.environ.get("groq_api_key")
        or ""
    ).strip()
    gemini_key = (
        os.environ.get("GEMINI_API_KEY")
        or os.environ.get("GOOGLE_API_KEY")
        or ""
    ).strip()

    provider = os.environ.get("AI_PROVIDER", "auto").strip().lower()
    fallback_raw = os.environ.get("AI_OFFLINE_FALLBACK", "true").strip().lower()
    ai_offline_fallback = fallback_raw not in ("0", "false", "no", "off")

    try:
        port = int(os.environ.get("PORT", "8001"))
    except ValueError:
        port = 8001

    try:
        timeout_s = float(os.environ.get("AI_REQUEST_TIMEOUT_S", "18.0"))
    except ValueError:
        timeout_s = 18.0

    return Settings(
        port=port,
        mongodb_uri=os.environ.get(
            "MONGODB_URI", "mongodb://127.0.0.1:27017/nabha-health"
        ).strip(),
        ai_provider=provider,
        groq_api_key=groq_key,
        groq_model=os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b").strip(),
        gemini_api_key=gemini_key,
        gemini_model=os.environ.get("GEMINI_MODEL", "gemini-2.0-flash").strip(),
        gemini_embedding_model=os.environ.get(
            "GEMINI_EMBEDDING_MODEL", "models/text-embedding-004"
        ).strip(),
        ai_offline_fallback=ai_offline_fallback,
        ai_log_level=os.environ.get("AI_LOG_LEVEL", "INFO").strip().upper(),
        request_timeout_s=timeout_s,
        cloudflare_account_id=(
            os.environ.get("CLOUDFLARE_ACCOUNT_ID")
            or os.environ.get("Account_ID")
            or ""
        ).strip(),
        cloudflare_api_token=(
            os.environ.get("CLOUDFLARE_API_TOKEN")
            or os.environ.get("cloudflare")
            or ""
        ).strip(),
        cloudflare_vectorize_index=os.environ.get(
            "CLOUDFLARE_VECTORIZE_INDEX", "nabha-clinical-kb"
        ).strip(),
        cloudflare_embedding_model=os.environ.get(
            "CLOUDFLARE_EMBEDDING_MODEL", "@cf/baai/bge-m3"
        ).strip(),
    )
