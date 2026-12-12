"""Observability instrumentation for NabhaSIH AI workflows.

Provides:
- TraceContext with child span timing and single-line JSON structured logging
- NabhaTraceCallbackHandler (LangChain BaseCallbackHandler) for LLM & tool latencies
- Thread-safe ring buffer of the latest 100 traces exposed via GET /observability/traces
"""

from __future__ import annotations

import json
import logging
import sys
import threading
import time
import uuid
from collections import deque
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.outputs import LLMResult

from app.models import SpanSummary, TraceSummary


def _build_json_logger() -> logging.Logger:
    logger = logging.getLogger("nabha.ai.trace")
    if not logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(logging.Formatter("%(message)s"))
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False
    return logger


_TRACE_LOGGER = _build_json_logger()
_TRACE_BUFFER: deque[dict[str, Any]] = deque(maxlen=100)
_BUFFER_LOCK = threading.Lock()


def get_recent_traces(limit: int = 20) -> list[dict[str, Any]]:
    """Return up to `limit` most recent traces (newest first)."""
    bounded = max(1, min(limit, 100))
    with _BUFFER_LOCK:
        items = list(_TRACE_BUFFER)
    items.reverse()
    return items[:bounded]


def clear_trace_buffer() -> None:
    """Clear in-memory ring buffer (intended for isolated test runs)."""
    with _BUFFER_LOCK:
        _TRACE_BUFFER.clear()


class NabhaTraceCallbackHandler(BaseCallbackHandler):
    """LangChain BaseCallbackHandler capturing LLM and tool span timings."""

    def __init__(self, trace_ctx: "TraceContext") -> None:
        super().__init__()
        self.trace_ctx = trace_ctx
        self._active_llm_starts: dict[str, float] = {}
        self._active_tool_starts: dict[str, tuple[str, float]] = {}

    def on_llm_start(
        self,
        serialized: dict[str, Any],
        prompts: list[str],
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        self._active_llm_starts[str(run_id)] = time.perf_counter()

    def on_chat_model_start(
        self,
        serialized: dict[str, Any],
        messages: list[list[Any]],
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        self._active_llm_starts[str(run_id)] = time.perf_counter()

    def on_llm_end(
        self,
        response: LLMResult,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        start = self._active_llm_starts.pop(str(run_id), None)
        duration_ms = round((time.perf_counter() - start) * 1000.0, 2) if start else 0.0
        token_usage: dict[str, Any] = {}
        if response.llm_output and isinstance(response.llm_output, dict):
            usage = response.llm_output.get("token_usage") or response.llm_output.get("usage_metadata")
            if isinstance(usage, dict):
                token_usage = {
                    k: usage[k]
                    for k in ("prompt_tokens", "completion_tokens", "total_tokens", "input_tokens", "output_tokens")
                    if k in usage
                }
        self.trace_ctx.llm_calls += 1
        self.trace_ctx.record_span(
            "langchain_llm_call",
            duration_ms,
            status="ok",
            metadata={"token_usage": token_usage} if token_usage else {},
        )

    def on_llm_error(
        self,
        error: BaseException,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        start = self._active_llm_starts.pop(str(run_id), None)
        duration_ms = round((time.perf_counter() - start) * 1000.0, 2) if start else 0.0
        self.trace_ctx.llm_calls += 1
        self.trace_ctx.record_span(
            "langchain_llm_call",
            duration_ms,
            status="error",
            metadata={"error_type": type(error).__name__},
        )

    def on_tool_start(
        self,
        serialized: dict[str, Any],
        input_str: str,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        tool_name = serialized.get("name", "unknown_tool") if isinstance(serialized, dict) else "unknown_tool"
        self._active_tool_starts[str(run_id)] = (tool_name, time.perf_counter())

    def on_tool_end(
        self,
        output: Any,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        tool_name, start = self._active_tool_starts.pop(str(run_id), ("unknown_tool", None))
        duration_ms = round((time.perf_counter() - start) * 1000.0, 2) if start else 0.0
        self.trace_ctx.tool_calls += 1
        self.trace_ctx.record_span(
            f"stock_tool_call:{tool_name}",
            duration_ms,
            status="ok",
            metadata={"tool": tool_name},
        )

    def on_tool_error(
        self,
        error: BaseException,
        *,
        run_id: uuid.UUID,
        **kwargs: Any,
    ) -> None:
        tool_name, start = self._active_tool_starts.pop(str(run_id), ("unknown_tool", None))
        duration_ms = round((time.perf_counter() - start) * 1000.0, 2) if start else 0.0
        self.trace_ctx.tool_calls += 1
        self.trace_ctx.record_span(
            f"stock_tool_call:{tool_name}",
            duration_ms,
            status="error",
            metadata={"tool": tool_name, "error_type": type(error).__name__},
        )


class TraceContext:
    """Collects spans for a single AI workflow invocation and emits JSON trace logs."""

    def __init__(self, workflow: str, mode: str) -> None:
        self.trace_id: str = str(uuid.uuid4())
        self.workflow: str = workflow
        self.mode: str = mode
        self.started_at: str = datetime.now(timezone.utc).isoformat()
        self._t0: float = time.perf_counter()
        self.spans: list[SpanSummary] = []
        self.llm_calls: int = 0
        self.tool_calls: int = 0
        self.red_flag: bool | None = None
        self._finalized: bool = False
        self._lock = threading.Lock()

    def make_callback_handler(self) -> NabhaTraceCallbackHandler:
        return NabhaTraceCallbackHandler(self)

    def record_span(
        self,
        name: str,
        duration_ms: float,
        *,
        status: str = "ok",
        metadata: dict[str, Any] | None = None,
    ) -> None:
        with self._lock:
            self.spans.append(
                SpanSummary(
                    name=name,
                    duration_ms=round(max(duration_ms, 0.0), 2),
                    status=status,
                    metadata=metadata or {},
                )
            )

    @contextmanager
    def span(self, name: str, metadata: dict[str, Any] | None = None) -> Iterator[dict[str, Any]]:
        meta = dict(metadata or {})
        start = time.perf_counter()
        status = "ok"
        try:
            yield meta
        except Exception as exc:
            status = "error"
            meta["error_type"] = type(exc).__name__
            raise
        finally:
            elapsed = (time.perf_counter() - start) * 1000.0
            self.record_span(name, elapsed, status=status, metadata=meta)

    def finish(self, *, red_flag: bool | None = None, mode: str | None = None) -> TraceSummary:
        if mode is not None:
            self.mode = mode
        if red_flag is not None:
            self.red_flag = red_flag
        latency_ms = round((time.perf_counter() - self._t0) * 1000.0, 2)
        summary = TraceSummary(
            trace_id=self.trace_id,
            workflow=self.workflow,
            mode=self.mode,
            latency_ms=latency_ms,
            spans=list(self.spans),
            llm_calls=self.llm_calls,
            tool_calls=self.tool_calls,
            red_flag=self.red_flag,
        )
        if not self._finalized:
            self._finalized = True
            log_record = {
                "event": "ai_trace",
                "timestamp": self.started_at,
                "trace_id": summary.trace_id,
                "workflow": summary.workflow,
                "mode": summary.mode,
                "latency_ms": summary.latency_ms,
                "red_flag": summary.red_flag,
                "llm_calls": summary.llm_calls,
                "tool_calls": summary.tool_calls,
                "spans": [s.model_dump() for s in summary.spans],
            }
            _TRACE_LOGGER.info(json.dumps(log_record, ensure_ascii=False))
            with _BUFFER_LOCK:
                _TRACE_BUFFER.append(log_record)
        return summary
