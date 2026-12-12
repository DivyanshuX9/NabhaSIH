"""Tests for observability tracing, callback handler, and RAGAS evaluation runner."""

from __future__ import annotations

import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from langchain_core.outputs import LLMResult

from app.observability import TraceContext
from eval.run_eval import THRESHOLDS, run_evaluation


def test_observability_traces_recorded_and_exposed(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    resp = client.post(
        "/triage",
        json={"patient_id": seeded_ids["patient_id"], "query": "Fever and cough", "language": "en"},
    )
    assert resp.status_code == 200
    trace_id = resp.json()["trace"]["trace_id"]

    traces_resp = client.get("/observability/traces?limit=20")
    assert traces_resp.status_code == 200
    payload = traces_resp.json()
    assert payload["count"] >= 1
    ids = [t["trace_id"] for t in payload["traces"]]
    assert trace_id in ids


def test_callback_handler_records_llm_and_tool_spans() -> None:
    ctx = TraceContext(workflow="unit_test", mode="local_fallback")
    cb = ctx.make_callback_handler()

    llm_run = uuid.uuid4()
    cb.on_llm_start({}, ["hello"], run_id=llm_run)
    cb.on_llm_end(
        LLMResult(generations=[], llm_output={"token_usage": {"total_tokens": 42}}),
        run_id=llm_run,
    )

    tool_run = uuid.uuid4()
    cb.on_tool_start({"name": "search_pharmacy_stock"}, "Paracetamol", run_id=tool_run)
    cb.on_tool_end("[]", run_id=tool_run)

    summary = ctx.finish(red_flag=False)
    assert summary.llm_calls == 1
    assert summary.tool_calls == 1
    span_names = [s.name for s in summary.spans]
    assert "langchain_llm_call" in span_names
    assert "stock_tool_call:search_pharmacy_stock" in span_names


def test_ragas_eval_runner_local_passes_all_thresholds() -> None:
    report = run_evaluation(mode="local")
    assert report["passed"] is True
    assert report["total_cases"] >= 12
    for metric, threshold in THRESHOLDS.items():
        assert report["metrics"][metric] >= threshold

    report_file = Path(__file__).resolve().parent.parent / "eval" / "last_eval_report.json"
    assert report_file.is_file()
