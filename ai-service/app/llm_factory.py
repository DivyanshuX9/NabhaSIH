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
        from langchain_groq import ChatGroq

        model = ChatGroq(
            api_key=cfg.groq_api_key,
            model=cfg.groq_model,
            temperature=temperature,
            timeout=cfg.request_timeout_s,
            max_retries=1,
            callbacks=callbacks,
        )
        return model, "groq"

    if mode == "gemini" and cfg.gemini_api_key:
        from langchain_google_genai import ChatGoogleGenerativeAI

        model = ChatGoogleGenerativeAI(
            google_api_key=cfg.gemini_api_key,
            model=cfg.gemini_model,
            temperature=temperature,
            timeout=cfg.request_timeout_s,
            max_retries=1,
            callbacks=callbacks,
        )
        return model, "gemini"

    return None, "local_fallback"


def invoke_with_callbacks(
    model: BaseChatModel,
    messages: Any,
    callbacks: list[BaseCallbackHandler] | None = None,
) -> Any:
    config = {"callbacks": callbacks} if callbacks else {}
    return model.invoke(messages, config=config)
