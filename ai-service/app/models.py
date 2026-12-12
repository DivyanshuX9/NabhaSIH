"""Pydantic request and response schemas for NabhaSIH AI Microservice."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator


# ---------------------------------------------------------------------------
# Shared Observability / Trace Schemas
# ---------------------------------------------------------------------------

class SpanSummary(BaseModel):
    name: str
    duration_ms: float
    status: str = "ok"
    metadata: dict[str, Any] = Field(default_factory=dict)


class TraceSummary(BaseModel):
    trace_id: str
    workflow: str
    mode: str
    latency_ms: float
    spans: list[SpanSummary] = Field(default_factory=list)
    llm_calls: int = 0
    tool_calls: int = 0
    red_flag: bool | None = None


# ---------------------------------------------------------------------------
# /health
# ---------------------------------------------------------------------------

class HealthResponse(BaseModel):
    status: str = "ok"
    service: str = "nabha-ai-service"
    mode: Literal["groq", "gemini", "local_fallback"]
    vector_store: str = "local_hybrid"
    kb_documents: int
    mongo_connected: bool


# ---------------------------------------------------------------------------
# /triage
# ---------------------------------------------------------------------------

class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class TriageRequest(BaseModel):
    patient_id: str | None = None
    query: str = Field(..., min_length=1)
    language: Literal["auto", "en", "hi", "pa"] = "auto"
    history: list[ChatTurn] = Field(default_factory=list)

    @field_validator("query")
    @classmethod
    def query_must_not_be_blank(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("query must not be blank")
        return cleaned


class EscalationInfo(BaseModel):
    required: bool
    action: str
    emergency_number: str = "108"


class CitationItem(BaseModel):
    id: str
    title: str
    category: str
    score: float = 0.0


class PatientContextUsed(BaseModel):
    has_vitals: bool = False
    latest_vitals: dict[str, Any] | None = None
    active_medications: list[str] = Field(default_factory=list)
    recent_consultations_count: int = 0


class ClinicalChecksSummary(BaseModel):
    triage_stage: Literal["clarifying", "concluding"] = "concluding"
    detected_language_style: str = "en"
    normalized_symptoms: list[str] = Field(default_factory=list)
    duration_days: int | None = None
    reported_vitals: dict[str, Any] = Field(default_factory=dict)
    vitals_trend: list[str] = Field(default_factory=list)
    medication_alerts: list[str] = Field(default_factory=list)
    demographic_filters: list[str] = Field(default_factory=list)
    checks_performed: list[str] = Field(default_factory=list)
    follow_up_questions: list[str] = Field(default_factory=list)


class TriageResponse(BaseModel):
    response: str
    language: Literal["en", "hi", "pa"]
    urgency: Literal["routine", "urgent", "emergency"]
    red_flag: bool
    red_flag_reasons: list[str] = Field(default_factory=list)
    escalation: EscalationInfo
    citations: list[CitationItem] = Field(default_factory=list)
    patient_context_used: PatientContextUsed
    clinical_checks: ClinicalChecksSummary | None = None
    mode: Literal["groq", "gemini", "local_fallback"]
    trace: TraceSummary


# ---------------------------------------------------------------------------
# /prescription/extract-and-match
# ---------------------------------------------------------------------------

class ExtractedMedicineLLM(BaseModel):
    """Schema used with LLM `.with_structured_output(...)`."""
    name: str = Field(..., description="Medicine brand or generic name with strength if stated")
    strength: str | None = Field(default=None, description="Strength such as 500mg or 250mg")
    dosage_form: str | None = Field(default=None, description="tablet, capsule, syrup, injection, etc.")
    frequency: str | None = Field(default=None, description="e.g., Twice daily, OD, BD, TDS")
    duration: str | None = Field(default=None, description="e.g., 5 days")
    quantity: int = Field(default=1, ge=1, description="Total units prescribed")
    instructions: str | None = Field(default=None, description="Additional administration notes")
    extracted_raw: str | None = Field(default=None, description="Original OCR line")


class ExtractedPrescriptionLLM(BaseModel):
    medicines: list[ExtractedMedicineLLM] = Field(default_factory=list)


class ExtractMatchRequest(BaseModel):
    ocr_text: str = Field(..., min_length=1)
    patient_id: str | None = None
    pharmacy_id: str | None = None

    @field_validator("ocr_text")
    @classmethod
    def ocr_text_not_blank(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("ocr_text must not be blank")
        return cleaned


class SubstituteOption(BaseModel):
    medicine_name: str
    unit_price: float
    price_display: str
    quantity: int
    pharmacy_id: str
    pharmacy_name: str
    reason: str


class MatchedMedicine(BaseModel):
    name: str
    extracted_raw: str
    dosage: str | None = None
    frequency: str | None = None
    duration: str | None = None
    quantity: int = 1
    availability: Literal["In Stock", "Limited Stock", "Out of Stock", "Not Available"]
    unit_price: float | None = None
    price_display: str
    pharmacy_id: str | None = None
    pharmacy_name: str | None = None
    stock_quantity: int = 0
    substitutes: list[SubstituteOption] = Field(default_factory=list)


class PrescriptionSummary(BaseModel):
    total_extracted: int
    in_stock_count: int
    out_of_stock_count: int
    estimated_total_inr: float


class ExtractMatchResponse(BaseModel):
    medicines: list[MatchedMedicine]
    summary: PrescriptionSummary
    mode: Literal["groq", "gemini", "local_fallback"]
    trace: TraceSummary


# ---------------------------------------------------------------------------
# /soap-brief
# ---------------------------------------------------------------------------

class SoapBriefRequest(BaseModel):
    patient_id: str = Field(..., min_length=1)
    appointment_id: str | None = None
    doctor_id: str | None = None


class SoapPatientInfo(BaseModel):
    id: str
    name: str
    age: int | None = None
    gender: str | None = None
    village: str | None = None


class SoapObjective(BaseModel):
    summary: str
    latest_vitals: dict[str, Any] | None = None
    abnormal_flags: list[str] = Field(default_factory=list)
    active_medications: list[str] = Field(default_factory=list)


class SoapContent(BaseModel):
    subjective: str
    objective: SoapObjective
    assessment: str
    plan: list[str] = Field(default_factory=list)


class SoapBriefLLM(BaseModel):
    """Structured output schema for cloud LLM SOAP synthesis."""
    subjective: str
    objective_summary: str
    assessment: str
    plan: list[str]


class SoapRecordsSummary(BaseModel):
    health_data_count: int = 0
    prescriptions_count: int = 0
    consultations_count: int = 0
    online_prescriptions_count: int = 0
    appointments_count: int = 0


class SoapBriefResponse(BaseModel):
    patient: SoapPatientInfo
    soap: SoapContent
    urgency: Literal["routine", "urgent", "emergency"]
    citations: list[CitationItem] = Field(default_factory=list)
    records_summary: SoapRecordsSummary
    mode: Literal["groq", "gemini", "local_fallback"]
    trace: TraceSummary
