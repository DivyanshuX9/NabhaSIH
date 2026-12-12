"""FastAPI entrypoint for NabhaSIH AI Microservice."""

from __future__ import annotations

import json
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

from app.config import AI_SERVICE_ROOT, get_settings
from app.db import check_mongo_connected
from app.models import (
    ExtractMatchRequest,
    ExtractMatchResponse,
    HealthResponse,
    SoapBriefRequest,
    SoapBriefResponse,
    TriageRequest,
    TriageResponse,
)
from app.observability import get_recent_traces
from app.prescription_agent import run_extract_and_match
from app.rag_store import get_kb_retriever
from app.soap_brief import run_soap_brief
from app.triage_graph import run_triage

app = FastAPI(
    title="NabhaSIH Clinical AI Service",
    version="1.0.0",
    description="LangChain/LangGraph Clinical Triage RAG, Prescription Stock Agent, and SOAP Brief Service",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5000", "http://127.0.0.1:5000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    settings = get_settings()
    retriever = get_kb_retriever()
    return HealthResponse(
        status="ok",
        service="nabha-ai-service",
        mode=settings.resolved_mode(),
        vector_store=settings.resolved_vector_store(),
        kb_documents=len(retriever.docs),
        mongo_connected=check_mongo_connected(),
    )


@app.post("/triage", response_model=TriageResponse)
def triage_endpoint(payload: TriageRequest) -> TriageResponse:
    return run_triage(payload)


@app.post("/prescription/extract-and-match", response_model=ExtractMatchResponse)
def prescription_extract_and_match_endpoint(payload: ExtractMatchRequest) -> ExtractMatchResponse:
    return run_extract_and_match(payload)


@app.post("/soap-brief", response_model=SoapBriefResponse)
def soap_brief_endpoint(payload: SoapBriefRequest) -> SoapBriefResponse:
    return run_soap_brief(payload)


@app.get("/observability/traces")
def observability_traces_endpoint(limit: int = Query(default=20, ge=1, le=100)) -> dict:
    traces = get_recent_traces(limit=limit)
    return {"count": len(traces), "traces": traces}


@app.get("/eval/summary")
def eval_summary_endpoint() -> dict:
    settings = get_settings()
    retriever = get_kb_retriever()
    curated_count = sum(1 for d in retriever.docs if d.source == "curated_icmr_who")
    medquad_count = sum(1 for d in retriever.docs if d.source == "medquad_nih")
    report_path = AI_SERVICE_ROOT / "eval" / "last_eval_report.json"
    report = None
    if report_path.is_file():
        try:
            with report_path.open("r", encoding="utf-8") as f:
                report = json.load(f)
        except Exception:
            report = None
    return {
        "mode": settings.resolved_mode(),
        "vector_store": settings.resolved_vector_store(),
        "cloudflare_vectorize_index": settings.cloudflare_vectorize_index if settings.cloudflare_configured else None,
        "knowledge_base": {
            "total_documents": len(retriever.docs),
            "curated_icmr_who": curated_count,
            "medquad_nih": medquad_count,
        },
        "eval_report": report,
        "recent_traces_count": len(get_recent_traces(limit=50)),
    }


if __name__ == "__main__":
    import uvicorn

    cfg = get_settings()
    uvicorn.run("app.main:app", host="127.0.0.1", port=cfg.port, reload=False)
