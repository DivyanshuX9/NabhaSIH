"""LangGraph clinical triage RAG pipeline for NabhaSIH.

Graph nodes:
1. detect_language -> 'en' | 'hi' | 'pa'
2. fetch_patient_context -> MongoDB users/healthdatas/prescriptions/consultations/onlineprescriptions
3. retrieve_kb -> HybridClinicalRetriever top-4 entries
4. evaluate_red_flags -> Deterministic vital thresholds + EN/HI/PA symptom rules
5. synthesize_response -> Cloud LLM (Groq/Gemini) or deterministic multilingual synthesis
"""

from __future__ import annotations

import re
from typing import Any, Literal, TypedDict

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import END, StateGraph

from app.config import get_settings
from app.db import fetch_patient_bundle
from app.llm_factory import build_chat_model, invoke_with_callbacks
from app.models import (
    CitationItem,
    EscalationInfo,
    PatientContextUsed,
    TriageRequest,
    TriageResponse,
)
from app.observability import TraceContext
from app.rag_store import KBDocument, get_kb_retriever

_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_GURMUKHI_RE = re.compile(r"[\u0A00-\u0A7F]")

# Emergency symptom patterns across EN / HI / PA (native scripts + Romanized Hinglish/Punjabi)
_EMERGENCY_SYMPTOM_RULES: list[tuple[str, tuple[str, ...]]] = [
    (
        "Chest pain or cardiac discomfort reported",
        (
            "chest pain", "chest tightness", "heart attack", "angina", "crushing chest",
            "seene me dard", "seene mein dard", "sine me dard", "sine mein dard",
            "chhati me dard", "chhati mein dard", "chhati vich dard", "dil da dard", "dil me dard",
            "सीने में दर्द", "दिल का दौरा", "छाती में दर्द",
            "ਛਾਤੀ ਵਿੱਚ ਦਰਦ", "ਦਿਲ ਦਾ ਦਰਦ", "ਛਾਤੀ ਦਰਦ",
        ),
    ),
    (
        "Shortness of breath / respiratory distress reported",
        (
            "shortness of breath", "difficulty breathing", "can't breathe", "cannot breathe",
            "breathless", "gasping", "severe wheezing",
            "saans lene me takleef", "saans lene mein takleef", "saans phoolna", "dum ghutna",
            "saah lain ch takleef", "saah lain vich takleef", "saah phulna",
            "सांस लेने में तकलीफ", "सांस फूलना", "दम घुट",
            "ਸਾਹ ਲੈਣ ਵਿੱਚ ਤਕਲੀਫ਼", "ਸਾਹ ਫੁੱਲਣਾ", "ਦਮ ਘੁੱਟ",
        ),
    ),
    (
        "Severe bleeding / hemorrhage reported",
        (
            "severe bleeding", "heavy bleeding", "uncontrolled bleeding", "coughing blood",
            "vomiting blood", "tez khoon", "zyada khoon", "khoon behna", "khoon ki ulti", "khoon di ulti",
            "तेज खून", "खून बहना", "ज्यादा खून",
            "ਜ਼ਿਆਦਾ ਖੂਨ", "ਖੂਨ ਵਗਣਾ", "ਖੂਨ ਦੀ ਉਲਟੀ",
        ),
    ),
    (
        "Loss of consciousness or active seizure reported",
        (
            "unconscious", "unresponsive", "fainted", "seizure", "convulsion", "fits",
            "behosh", "behoshi", "daura", "mirgi",
            "बेहोश", "बेहोशी", "दौरा", "मिर्गी",
            "ਬੇਹੋਸ਼", "ਬੇਹੋਸ਼ੀ", "ਦੌਰਾ", "ਮਿਰਗੀ",
        ),
    ),
    (
        "Acute stroke signs reported",
        (
            "stroke", "face drooping", "slurred speech", "one sided weakness", "paralysis",
            "lakwa", "lakva", "chehra teda", "muh teda",
            "लकवा", "चेहरा टेढ़ा", "बोलने में दिक्कत",
            "ਲਕਵਾ", "ਮੂੰਹ ਟੇਢਾ", "ਬੋਲਣ ਵਿੱਚ ਦਿੱਕਤ",
        ),
    ),
    (
        "Self-harm or suicidal ideation reported",
        (
            "suicide", "suicidal", "kill myself", "end my life", "self harm", "self-harm",
            "aatmahatya", "khudkushi", "khud ko nuksan",
            "आत्महत्या", "खुद को नुकसान", "मरना चाहता", "मरना चाहती",
            "ਖੁਦਕੁਸ਼ੀ", "ਆਤਮਹੱਤਿਆ", "ਮਰਨਾ ਚਾਹੁੰਦਾ",
        ),
    ),
    (
        "Snakebite or acute poisoning reported",
        (
            "snakebite", "snake bite", "pesticide", "poisoning", "swallowed poison",
            "saamp ne kata", "saamp ka katna", "sapp ne dang", "zeher", "zahar",
            "सांप ने काटा", "सांप का काटना", "जहर पी", "कीटनाशक",
            "ਸੱਪ ਨੇ ਡੰਗ", "ਸੱਪ ਦਾ ਡੰਗ", "ਜ਼ਹਿਰ",
        ),
    ),
    (
        "Severe dehydration signs reported",
        (
            "severe dehydration", "cannot keep fluids", "unable to drink", "no urine", "sunken eyes",
            "पानी की गंभीर कमी", "पेशाब बंद", "पाणी की कमी",
            "ਪਾਣੀ ਦੀ ਗੰਭੀਰ ਕਮੀ", "ਪਿਸ਼ਾਬ ਬੰਦ",
        ),
    ),
]


class TriageState(TypedDict, total=False):
    request: TriageRequest
    trace: TraceContext
    language: Literal["en", "hi", "pa"]
    patient_bundle: dict[str, Any]
    patient_context_used: PatientContextUsed
    retrieved_docs: list[tuple[KBDocument, float]]
    citations: list[CitationItem]
    red_flag: bool
    urgency: Literal["routine", "urgent", "emergency"]
    red_flag_reasons: list[str]
    response_text: str
    mode: Literal["groq", "gemini", "local_fallback"]


def detect_language_text(query: str, requested_language: str = "auto") -> Literal["en", "hi", "pa"]:
    if requested_language in ("en", "hi", "pa"):
        return requested_language  # type: ignore[return-value]
    if _GURMUKHI_RE.search(query):
        return "pa"
    if _DEVANAGARI_RE.search(query):
        return "hi"
    return "en"


def evaluate_vitals_and_symptoms(
    query: str,
    latest_vitals: dict[str, Any] | None,
) -> tuple[bool, Literal["routine", "urgent", "emergency"], list[str]]:
    reasons: list[str] = []
    critical = False
    urgent = False

    q_lower = (query or "").lower()
    for reason, keywords in _EMERGENCY_SYMPTOM_RULES:
        if any(kw in q_lower for kw in keywords):
            reasons.append(reason)
            critical = True

    if latest_vitals:
        spo2 = latest_vitals.get("oxygenSaturation")
        if isinstance(spo2, (int, float)) and spo2 < 90:
            reasons.append(f"Oxygen saturation {spo2}% (< 90%)")
            critical = True

        temp = latest_vitals.get("temperature")
        if isinstance(temp, (int, float)):
            if temp >= 102:
                reasons.append(f"Critical fever {temp}°F (>= 102°F)")
                critical = True
            elif temp > 100.4:
                reasons.append(f"Elevated temperature {temp}°F (> 100.4°F)")
                urgent = True

        hr = latest_vitals.get("heartRate")
        if isinstance(hr, (int, float)):
            if hr > 140 or hr < 45:
                reasons.append(f"Critical heart rate {hr} bpm")
                critical = True
            elif hr > 120:
                reasons.append(f"Elevated heart rate {hr} bpm (> 120 bpm)")
                urgent = True

        bp = latest_vitals.get("bloodPressure") or {}
        sys_bp = bp.get("systolic")
        dia_bp = bp.get("diastolic")
        if isinstance(sys_bp, (int, float)):
            if sys_bp >= 180 or sys_bp < 85:
                reasons.append(f"Critical systolic BP {sys_bp} mmHg")
                critical = True
            elif sys_bp > 140:
                reasons.append(f"Elevated systolic BP {sys_bp} mmHg (> 140)")
                urgent = True
        if isinstance(dia_bp, (int, float)):
            if dia_bp >= 120:
                reasons.append(f"Critical diastolic BP {dia_bp} mmHg (>= 120)")
                critical = True
            elif dia_bp > 90:
                reasons.append(f"Elevated diastolic BP {dia_bp} mmHg (> 90)")
                urgent = True

    if critical:
        return True, "emergency", reasons
    if urgent:
        return True, "urgent", reasons
    return False, "routine", reasons


def _extract_patient_context_summary(bundle: dict[str, Any]) -> PatientContextUsed:
    health_data = bundle.get("health_data") or []
    prescriptions = bundle.get("prescriptions") or []
    consultations = bundle.get("consultations") or []
    online_rx = bundle.get("online_prescriptions") or []

    latest_vitals = None
    if health_data:
        raw = health_data[0]
        latest_vitals = {
            "heartRate": raw.get("heartRate"),
            "temperature": raw.get("temperature"),
            "oxygenSaturation": raw.get("oxygenSaturation"),
            "bloodPressure": raw.get("bloodPressure"),
            "timestamp": raw.get("timestamp") or raw.get("createdAt"),
        }

    meds: list[str] = []
    seen: set[str] = set()
    for rx in prescriptions:
        for m in rx.get("medicines") or []:
            name = (m.get("name") or "").strip()
            dosage = (m.get("dosage") or "").strip()
            label = f"{name} {dosage}".strip() if dosage and dosage.lower() not in name.lower() else name
            if label and label.lower() not in seen:
                seen.add(label.lower())
                meds.append(label)
    for orx in online_rx:
        title = (orx.get("title") or "").strip()
        if title and title.lower() not in seen:
            seen.add(title.lower())
            meds.append(title)

    return PatientContextUsed(
        has_vitals=latest_vitals is not None,
        latest_vitals=latest_vitals,
        active_medications=meds[:10],
        recent_consultations_count=len(consultations) + len(online_rx),
    )


def _node_detect_language(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    with trace.span("language_detection") as meta:
        lang = detect_language_text(req.query, req.language)
        meta["language"] = lang
    return {"language": lang}


def _node_fetch_patient_context(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    with trace.span("mongodb_context_retrieval") as meta:
        bundle = fetch_patient_bundle(req.patient_id)
        ctx = _extract_patient_context_summary(bundle)
        meta["has_patient"] = bundle.get("patient") is not None
        meta["has_vitals"] = ctx.has_vitals
        meta["meds_count"] = len(ctx.active_medications)
    return {"patient_bundle": bundle, "patient_context_used": ctx}


def _node_retrieve_kb(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    ctx: PatientContextUsed = state["patient_context_used"]

    # Enrich retrieval query with abnormal vital terms or active diagnoses
    enriched_parts = [req.query]
    if ctx.latest_vitals:
        v = ctx.latest_vitals
        if isinstance(v.get("oxygenSaturation"), (int, float)) and v["oxygenSaturation"] < 90:
            enriched_parts.append("low oxygen hypoxia spo2")
        if isinstance(v.get("temperature"), (int, float)) and v["temperature"] > 100.4:
            enriched_parts.append("high fever temperature")
        bp = v.get("bloodPressure") or {}
        if isinstance(bp.get("systolic"), (int, float)) and bp["systolic"] > 140:
            enriched_parts.append("high blood pressure hypertension")

    with trace.span("kb_rag_retrieval") as meta:
        retriever = get_kb_retriever()
        settings = get_settings()
        use_cloud = settings.resolved_mode() == "gemini"
        hits = retriever.retrieve(" ".join(enriched_parts), k=4, use_cloud_embeddings=use_cloud)
        citations = [
            CitationItem(
                id=doc.id,
                title=doc.title,
                category=doc.category,
                score=score,
            )
            for doc, score in hits
        ]
        meta["citations_count"] = len(citations)
    return {"retrieved_docs": hits, "citations": citations}


def _node_evaluate_red_flags(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    ctx: PatientContextUsed = state["patient_context_used"]
    with trace.span("red_flag_check") as meta:
        red_flag, urgency, reasons = evaluate_vitals_and_symptoms(
            req.query, ctx.latest_vitals
        )
        meta["red_flag"] = red_flag
        meta["urgency"] = urgency
    return {"red_flag": red_flag, "urgency": urgency, "red_flag_reasons": reasons}


def _build_local_fallback_response(
    *,
    language: Literal["en", "hi", "pa"],
    query: str,
    urgency: Literal["routine", "urgent", "emergency"],
    red_flag: bool,
    red_flag_reasons: list[str],
    ctx: PatientContextUsed,
    docs: list[tuple[KBDocument, float]],
    bundle: dict[str, Any],
) -> str:
    top_doc = docs[0][0] if docs else None
    citation_tags = " ".join(f"[{d.id}]" for d, _ in docs[:2])

    patient = bundle.get("patient") or {}
    patient_name = f"{patient.get('firstName', '')} {patient.get('lastName', '')}".strip()

    vitals_bits: list[str] = []
    if ctx.has_vitals and ctx.latest_vitals:
        v = ctx.latest_vitals
        bp = v.get("bloodPressure") or {}
        if v.get("temperature") is not None:
            vitals_bits.append(f"Temp {v['temperature']}°F")
        if v.get("oxygenSaturation") is not None:
            vitals_bits.append(f"SpO2 {v['oxygenSaturation']}%")
        if v.get("heartRate") is not None:
            vitals_bits.append(f"HR {v['heartRate']} bpm")
        if bp.get("systolic") is not None:
            vitals_bits.append(f"BP {bp.get('systolic')}/{bp.get('diastolic', '--')} mmHg")

    vitals_str = ", ".join(vitals_bits)
    meds_str = ", ".join(ctx.active_medications[:4])
    consults = bundle.get("consultations") or []
    consult_note = consults[0].get("description", "")[:100] if consults else ""

    if language == "hi":
        lines: list[str] = []
        if red_flag and urgency == "emergency":
            lines.append(
                f"आपातकालीन चेतावनी: आपके लक्षणों या स्वास्थ्य रिकॉर्ड में गंभीर संकेत पाए गए हैं ({'; '.join(red_flag_reasons)})। कृपया तुरंत 108 पर कॉल करें या नाभा सिविल अस्पताल इमरजेंसी में जाएं। {citation_tags}"
            )
        elif red_flag:
            lines.append(
                f"त्वरित चिकित्सा सलाह: असामान्य संकेत पाए गए हैं ({'; '.join(red_flag_reasons)})। आज ही डॉक्टर से परामर्श लें; लक्षण बिगड़ने पर 108 पर कॉल करें। {citation_tags}"
            )
        else:
            lines.append(
                f"प्राथमिक स्वास्थ्य मार्गदर्शन ({query[:80]}): आपके लक्षण अभी सामान्य देखभाल श्रेणी में प्रतीत होते हैं। {citation_tags}"
            )

        if patient_name or vitals_str or meds_str:
            ctx_parts = []
            if patient_name:
                ctx_parts.append(f"रोगी: {patient_name}")
            if vitals_str:
                ctx_parts.append(f"नवीनतम वाइटल्स: {vitals_str}")
            if meds_str:
                ctx_parts.append(f"सक्रिय दवाइयां: {meds_str}")
            lines.append("आपका रिकॉर्ड — " + " | ".join(ctx_parts) + ".")

        if top_doc:
            note = top_doc.multilingual_notes.get("hi") or top_doc.summary
            lines.append(f"सलाह [{top_doc.id}]: {note}")
        lines.append("सुरक्षा सूचना: यह AI मार्गदर्शन डॉक्टर की जांच का विकल्प नहीं है।")
        return "\n\n".join(lines)

    if language == "pa":
        lines = []
        if red_flag and urgency == "emergency":
            lines.append(
                f"ਐਮਰਜੈਂਸੀ ਚੇਤਾਵਨੀ: ਤੁਹਾਡੇ ਲੱਛਣਾਂ ਜਾਂ ਸਿਹਤ ਰਿਕਾਰਡ ਵਿੱਚ ਗੰਭੀਰ ਸੰਕੇਤ ਮਿਲੇ ਹਨ ({'; '.join(red_flag_reasons)})। ਕਿਰਪਾ ਕਰਕੇ ਤੁਰੰਤ 108 'ਤੇ ਕਾਲ ਕਰੋ ਜਾਂ ਨਾਭਾ ਸਿਵਲ ਹਸਪਤਾਲ ਐਮਰਜੈਂਸੀ ਵਿੱਚ ਜਾਓ। {citation_tags}"
            )
        elif red_flag:
            lines.append(
                f"ਤੁਰੰਤ ਡਾਕਟਰੀ ਸਲਾਹ: ਅਸਧਾਰਨ ਸੰਕੇਤ ਮਿਲੇ ਹਨ ({'; '.join(red_flag_reasons)})। ਅੱਜ ਹੀ ਡਾਕਟਰ ਨਾਲ ਸਲਾਹ ਕਰੋ; ਤਕਲੀਫ਼ ਵਧਣ 'ਤੇ 108 'ਤੇ ਕਾਲ ਕਰੋ। {citation_tags}"
            )
        else:
            lines.append(
                f"ਮੁੱਢਲੀ ਸਿਹਤ ਸਲਾਹ ({query[:80]}): ਤੁਹਾਡੇ ਲੱਛਣ ਫਿਲਹਾਲ ਆਮ ਦੇਖਭਾਲ ਸ਼੍ਰੇਣੀ ਵਿੱਚ ਹਨ। {citation_tags}"
            )

        if patient_name or vitals_str or meds_str:
            ctx_parts = []
            if patient_name:
                ctx_parts.append(f"ਮਰੀਜ਼: {patient_name}")
            if vitals_str:
                ctx_parts.append(f"ਤਾਜ਼ਾ ਵਾਈਟਲਸ: {vitals_str}")
            if meds_str:
                ctx_parts.append(f"ਚੱਲ ਰਹੀਆਂ ਦਵਾਈਆਂ: {meds_str}")
            lines.append("ਤੁਹਾਡਾ ਰਿਕਾਰਡ — " + " | ".join(ctx_parts) + ".")

        if top_doc:
            note = top_doc.multilingual_notes.get("pa") or top_doc.summary
            lines.append(f"ਮਾਰਗਦਰਸ਼ਨ [{top_doc.id}]: {note}")
        lines.append("ਸੁਰੱਖਿਆ ਨੋਟ: ਇਹ AI ਸਲਾਹ ਡਾਕਟਰੀ ਜਾਂਚ ਦਾ ਬਦਲ ਨਹੀਂ ਹੈ।")
        return "\n\n".join(lines)

    # English
    lines = []
    if red_flag and urgency == "emergency":
        lines.append(
            f"EMERGENCY ALERT: Urgent clinical warning indicators were detected ({'; '.join(red_flag_reasons)}). "
            f"Call 108 immediately or go to Nabha Civil Hospital Emergency. {citation_tags}"
        )
    elif red_flag:
        lines.append(
            f"URGENT CARE ADVISED: Abnormal clinical indicators noted ({'; '.join(red_flag_reasons)}). "
            f"Please consult a doctor promptly today; call 108 if symptoms worsen. {citation_tags}"
        )
    else:
        lines.append(
            f"Clinical Triage Guidance: Based on your message, no immediate emergency red flags were detected. {citation_tags}"
        )

    if patient_name or vitals_str or meds_str or consult_note:
        ctx_parts = []
        if patient_name:
            ctx_parts.append(f"Patient: {patient_name}")
        if vitals_str:
            ctx_parts.append(f"Latest vitals: {vitals_str}")
        if meds_str:
            ctx_parts.append(f"Active medications: {meds_str}")
        if consult_note:
            ctx_parts.append(f"Recent consultation note: {consult_note}")
        lines.append("Patient Context Considered — " + " | ".join(ctx_parts) + ".")

    if top_doc:
        lines.append(f"Guidance [{top_doc.id} — {top_doc.title}]: {top_doc.clinical_guidance}")
        if top_doc.home_care_advice:
            lines.append(f"Supportive Care: {top_doc.home_care_advice}")
    lines.append("Disclaimer: This guidance supports primary-care triage and does not replace an in-person medical exam.")
    return "\n\n".join(lines)


def _node_synthesize_response(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    lang = state["language"]
    ctx: PatientContextUsed = state["patient_context_used"]
    docs = state["retrieved_docs"]
    red_flag = state["red_flag"]
    urgency = state["urgency"]
    reasons = state["red_flag_reasons"]
    bundle = state["patient_bundle"]

    settings = get_settings()
    with trace.span("llm_or_fallback_synthesis") as meta:
        model, resolved_mode = build_chat_model(
            temperature=0.2,
            callbacks=[trace.make_callback_handler()],
            settings=settings,
        )
        if model is not None:
            lang_label = {"en": "English", "hi": "Hindi (Devanagari)", "pa": "Punjabi (Gurmukhi)"}[lang]
            kb_block = "\n".join(
                f"- [{d.id}] {d.title} ({d.urgency_level}): {d.summary} | Guidance: {d.clinical_guidance} | Escalation: {d.escalation_criteria}"
                for d, _ in docs
            )
            patient_block = (
                f"Latest vitals: {ctx.latest_vitals}\n"
                f"Active medications: {ctx.active_medications}\n"
                f"Recent consultations count: {ctx.recent_consultations_count}\n"
                f"Red flags detected: {red_flag} ({urgency}) — {reasons}"
            )
            history_block = "\n".join(f"{t.role}: {t.content}" for t in req.history[-4:])

            sys_prompt = (
                "You are NabhaSIH Rural Primary-Care Clinical Triage Assistant for Nabha, Punjab.\n"
                f"Reply strictly in {lang_label}.\n"
                "Ground your clinical advice ONLY in the provided KB entries and patient context.\n"
                "Include inline citation IDs like [KB-RES-01] for every clinical recommendation.\n"
                "If red_flag is True or urgency is emergency/urgent, prominently advise calling 108.\n"
                "Keep the response concise, compassionate, and readable on low-bandwidth mobile screens."
            )
            human_prompt = (
                f"Patient Query: {req.query}\n\n"
                f"Conversation History:\n{history_block or 'None'}\n\n"
                f"Patient Context:\n{patient_block}\n\n"
                f"Clinical Knowledge Base:\n{kb_block}"
            )
            try:
                ai_msg = invoke_with_callbacks(
                    model,
                    [SystemMessage(content=sys_prompt), HumanMessage(content=human_prompt)],
                    callbacks=[trace.make_callback_handler()],
                )
                content = getattr(ai_msg, "content", "")
                if isinstance(content, list):
                    content = " ".join(str(p.get("text", p) if isinstance(p, dict) else p) for p in content)
                text = str(content).strip()
                if text:
                    meta["provider"] = resolved_mode
                    return {"response_text": text, "mode": resolved_mode}
            except Exception as exc:
                meta["cloud_error"] = type(exc).__name__
                if not settings.ai_offline_fallback:
                    raise

        fallback_text = _build_local_fallback_response(
            language=lang,
            query=req.query,
            urgency=urgency,
            red_flag=red_flag,
            red_flag_reasons=reasons,
            ctx=ctx,
            docs=docs,
            bundle=bundle,
        )
        meta["provider"] = "local_fallback"
        return {"response_text": fallback_text, "mode": "local_fallback"}


def _build_triage_graph():
    graph = StateGraph(TriageState)
    graph.add_node("detect_language", _node_detect_language)
    graph.add_node("fetch_patient_context", _node_fetch_patient_context)
    graph.add_node("retrieve_kb", _node_retrieve_kb)
    graph.add_node("evaluate_red_flags", _node_evaluate_red_flags)
    graph.add_node("synthesize_response", _node_synthesize_response)

    graph.set_entry_point("detect_language")
    graph.add_edge("detect_language", "fetch_patient_context")
    graph.add_edge("fetch_patient_context", "retrieve_kb")
    graph.add_edge("retrieve_kb", "evaluate_red_flags")
    graph.add_edge("evaluate_red_flags", "synthesize_response")
    graph.add_edge("synthesize_response", END)
    return graph.compile()


_COMPILED_TRIAGE_GRAPH = _build_triage_graph()


def run_triage(request: TriageRequest) -> TriageResponse:
    settings = get_settings()
    trace = TraceContext(workflow="clinical_triage", mode=settings.resolved_mode())
    final_state = _COMPILED_TRIAGE_GRAPH.invoke({"request": request, "trace": trace})

    urgency = final_state["urgency"]
    red_flag = final_state["red_flag"]
    lang = final_state["language"]
    mode = final_state["mode"]

    if urgency == "emergency":
        action = {
            "en": "Call 108 immediately or visit Nabha Civil Hospital Emergency",
            "hi": "तुरंत 108 पर कॉल करें या नाभा सिविल अस्पताल इमरजेंसी जाएं",
            "pa": "ਤੁਰੰਤ 108 'ਤੇ ਕਾਲ ਕਰੋ ਜਾਂ ਨਾਭਾ ਸਿਵਲ ਹਸਪਤਾਲ ਐਮਰਜੈਂਸੀ ਜਾਓ",
        }[lang]
    elif urgency == "urgent":
        action = {
            "en": "Consult a doctor today; call 108 if symptoms worsen",
            "hi": "आज ही डॉक्टर से परामर्श लें; लक्षण बिगड़ने पर 108 पर कॉल करें",
            "pa": "ਅੱਜ ਹੀ ਡਾਕਟਰ ਨਾਲ ਸਲਾਹ ਕਰੋ; ਲੱਛਣ ਵਧਣ 'ਤੇ 108 'ਤੇ ਕਾਲ ਕਰੋ",
        }[lang]
    else:
        action = {
            "en": "Monitor symptoms and schedule a teleconsultation if persistent",
            "hi": "लक्षणों पर नजर रखें और आराम न मिलने पर डॉक्टर से परामर्श लें",
            "pa": "ਲੱਛਣਾਂ 'ਤੇ ਨਜ਼ਰ ਰੱਖੋ ਅਤੇ ਲੋੜ ਪੈਣ 'ਤੇ ਡਾਕਟਰ ਨਾਲ ਸਲਾਹ ਕਰੋ",
        }[lang]

    trace_summary = trace.finish(red_flag=red_flag, mode=mode)
    return TriageResponse(
        response=final_state["response_text"],
        language=lang,
        urgency=urgency,
        red_flag=red_flag,
        red_flag_reasons=final_state.get("red_flag_reasons", []),
        escalation=EscalationInfo(
            required=red_flag,
            action=action,
            emergency_number="108",
        ),
        citations=final_state.get("citations", []),
        patient_context_used=final_state["patient_context_used"],
        mode=mode,
        trace=trace_summary,
    )
