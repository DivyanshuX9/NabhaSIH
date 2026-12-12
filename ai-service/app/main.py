"""FastAPI entrypoint for NabhaSIH AI Microservice."""

from __future__ import annotations

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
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


if __name__ == "__main__":
    import uvicorn

    cfg = get_settings()
    uvicorn.run("app.main:app", host="127.0.0.1", port=cfg.port, reload=False)
