"""Cloud LLM factory for NabhaSIH AI Microservice.

Supports Groq (`langchain-groq`) and Gemini (`langchain-google-genai`),
with deterministic `local_fallback` when `AI_PROVIDER=local` or keys are absent.
Never logs or prints API keys.
"""

from __future__ import annotations

from typing import Any

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.language_models.chat_models import BaseChatModel

from app.config import ProviderMode, Settings, get_settings

_GROQ_CANDIDATE_MODELS: tuple[str, ...] = (
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b",
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
)
_RESOLVED_GROQ_MODEL_CACHE: dict[str, str] = {}


def _build_groq_model(
    cfg: Settings,
    model_name: str,
    temperature: float,
    callbacks: list[BaseCallbackHandler] | None,
) -> BaseChatModel:
    from langchain_groq import ChatGroq

    return ChatGroq(
        api_key=cfg.groq_api_key,
        model=model_name,
        temperature=temperature,
        timeout=cfg.request_timeout_s,
        max_retries=1,
        callbacks=callbacks,
    )


def _build_gemini_model(
    cfg: Settings,
    temperature: float,
    callbacks: list[BaseCallbackHandler] | None,
) -> BaseChatModel:
    from langchain_google_genai import ChatGoogleGenerativeAI

    return ChatGoogleGenerativeAI(
        google_api_key=cfg.gemini_api_key,
        model=cfg.gemini_model,
        temperature=temperature,
        timeout=cfg.request_timeout_s,
        max_retries=1,
        callbacks=callbacks,
    )


def build_chat_model(
    *,
    mode_override: str | None = None,
    temperature: float = 0.2,
    callbacks: list[BaseCallbackHandler] | None = None,
    settings: Settings | None = None,
) -> tuple[BaseChatModel | None, ProviderMode]:
    """Return `(chat_model, resolved_mode)`.

    Returns `(None, 'local_fallback')` when running offline or without keys.
    """
    cfg = settings or get_settings()
    mode = cfg.resolved_mode(mode_override)

    if mode == "groq" and cfg.groq_api_key:
        cached = _RESOLVED_GROQ_MODEL_CACHE.get(cfg.groq_api_key[:8], cfg.groq_model)
        return _build_groq_model(cfg, cached, temperature, callbacks), "groq"

    if mode == "gemini" and cfg.gemini_api_key:
        return _build_gemini_model(cfg, temperature, callbacks), "gemini"

    return None, "local_fallback"


def invoke_with_callbacks(
    model: BaseChatModel,
    messages: Any,
    callbacks: list[BaseCallbackHandler] | None = None,
    *,
    temperature: float = 0.2,
    settings: Settings | None = None,
) -> Any:
    config = {"callbacks": callbacks} if callbacks else {}
    try:
        return model.invoke(messages, config=config)
    except Exception as primary_exc:
        cfg = settings or get_settings()
        # If the configured Groq model returned NotFound/unavailable, cascade candidate models
        if cfg.groq_api_key and type(primary_exc).__name__ in ("NotFoundError", "BadRequestError"):
            current_name = getattr(model, "model_name", None) or getattr(model, "model", "")
            for candidate in _GROQ_CANDIDATE_MODELS:
                if candidate == current_name:
                    continue
                try:
                    alt = _build_groq_model(cfg, candidate, temperature, callbacks)
                    res = alt.invoke(messages, config=config)
                    _RESOLVED_GROQ_MODEL_CACHE[cfg.groq_api_key[:8]] = candidate
                    return res
                except Exception:
                    continue
        # Last-resort cloud failover: try Gemini only when cloud mode is active
        if cfg.resolved_mode() != "local_fallback" and cfg.gemini_api_key and "Google" not in type(model).__name__:
            try:
                gem = _build_gemini_model(cfg, temperature, callbacks)
                return gem.invoke(messages, config=config)
            except Exception:
                pass
        raise primary_exc
