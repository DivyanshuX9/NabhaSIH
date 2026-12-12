"""Doctor Pre-Consultation SOAP Brief generator for NabhaSIH."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import HTTPException
from langchain_core.messages import HumanMessage, SystemMessage

from app.config import get_settings
from app.db import fetch_patient_bundle, is_valid_object_id
from app.llm_factory import build_chat_model
from app.models import (
    CitationItem,
    SoapBriefLLM,
    SoapBriefRequest,
    SoapBriefResponse,
    SoapContent,
    SoapObjective,
    SoapPatientInfo,
    SoapRecordsSummary,
)
from app.observability import TraceContext
from app.rag_store import get_kb_retriever
from app.triage_graph import evaluate_vitals_and_symptoms


def _compute_abnormal_flags(latest_vitals: dict[str, Any] | None) -> list[str]:
    if not latest_vitals:
        return []
    flags: list[str] = []
    temp = latest_vitals.get("temperature")
    if isinstance(temp, (int, float)) and temp > 100.4:
        flags.append(f"HIGH_TEMPERATURE ({temp}°F)")

    spo2 = latest_vitals.get("oxygenSaturation")
    if isinstance(spo2, (int, float)) and spo2 < 90:
        flags.append(f"LOW_OXYGEN ({spo2}%)")

    hr = latest_vitals.get("heartRate")
    if isinstance(hr, (int, float)):
        if hr > 120:
            flags.append(f"HIGH_HEART_RATE ({hr} bpm)")
        elif hr < 45:
            flags.append(f"LOW_HEART_RATE ({hr} bpm)")

    bp = latest_vitals.get("bloodPressure") or {}
    sys_bp = bp.get("systolic")
    dia_bp = bp.get("diastolic")
    if isinstance(sys_bp, (int, float)) or isinstance(dia_bp, (int, float)):
        if (isinstance(sys_bp, (int, float)) and sys_bp > 140) or (
            isinstance(dia_bp, (int, float)) and dia_bp > 90
        ):
            flags.append(f"HIGH_BLOOD_PRESSURE ({sys_bp or '--'}/{dia_bp or '--'} mmHg)")
        elif isinstance(sys_bp, (int, float)) and sys_bp < 85:
            flags.append(f"LOW_BLOOD_PRESSURE ({sys_bp}/{dia_bp or '--'} mmHg)")

    return flags


def _collect_active_medications(bundle: dict[str, Any]) -> list[str]:
    meds: list[str] = []
    seen: set[str] = set()
    for rx in bundle.get("prescriptions") or []:
        for m in rx.get("medicines") or []:
            name = (m.get("name") or "").strip()
            dosage = (m.get("dosage") or "").strip()
            label = f"{name} {dosage}".strip() if dosage and dosage.lower() not in name.lower() else name
            if label and label.lower() not in seen:
                seen.add(label.lower())
                meds.append(label)
    for orx in bundle.get("online_prescriptions") or []:
        title = (orx.get("title") or "").strip()
        if title and title.lower() not in seen:
            seen.add(title.lower())
            meds.append(title)
    return meds


def _build_local_soap(
    *,
    patient_info: SoapPatientInfo,
    bundle: dict[str, Any],
    latest_vitals: dict[str, Any] | None,
    abnormal_flags: list[str],
    active_meds: list[str],
    urgency: Literal["routine", "urgent", "emergency"],
    citations: list[CitationItem],
) -> SoapContent:
    consults = bundle.get("consultations") or []
    online_rx = bundle.get("online_prescriptions") or []
    prescriptions = bundle.get("prescriptions") or []
    appointments = bundle.get("appointments") or []
    target_appt = bundle.get("target_appointment")

    total_records = (
        len(bundle.get("health_data") or [])
        + len(prescriptions)
        + len(consults)
        + len(online_rx)
        + len(appointments)
    )

    if total_records == 0:
        return SoapContent(
            subjective="No records on file for prior consultations, symptoms, or appointments.",
            objective=SoapObjective(
                summary="No records on file for vitals or active prescriptions.",
                latest_vitals=None,
                abnormal_flags=[],
                active_medications=[],
            ),
            assessment=(
                f"New or unrecorded baseline profile for {patient_info.name}. "
                "Obtain baseline vital signs, chief complaint, and allergy/medication history during consultation."
            ),
            plan=[
                "Record baseline vitals (BP, HR, Temp, SpO2) at start of visit.",
                "Elicit current chief complaints, duration, and prior outside medications.",
                "Update patient chart and schedule routine follow-up as clinically indicated.",
            ],
        )

    # Subjective synthesis
    subj_parts: list[str] = []
    if target_appt and target_appt.get("symptoms"):
        subj_parts.append(f"Scheduled appointment symptoms: {target_appt['symptoms']}")
    elif appointments and appointments[0].get("symptoms"):
        subj_parts.append(f"Recent appointment symptoms: {appointments[0]['symptoms']}")

    for c in consults[:3]:
        desc = (c.get("description") or "").strip()
        if desc:
            subj_parts.append(f"Consultation complaint: {desc}")
    for orx in online_rx[:2]:
        desc = (orx.get("description") or "").strip()
        title = (orx.get("title") or "").strip()
        if desc or title:
            subj_parts.append(f"Online query ({title}): {desc}".strip())
    for rx in prescriptions[:2]:
        diag = (rx.get("diagnosis") or "").strip()
        if diag:
            subj_parts.append(f"Prior documented diagnosis: {diag}")

    subjective = " | ".join(subj_parts) if subj_parts else "No subjective complaints documented on file."

    # Objective summary
    if latest_vitals:
        bp = latest_vitals.get("bloodPressure") or {}
        vitals_desc = (
            f"HR {latest_vitals.get('heartRate', '--')} bpm, "
            f"Temp {latest_vitals.get('temperature', '--')}°F, "
            f"SpO2 {latest_vitals.get('oxygenSaturation', '--')}%, "
            f"BP {bp.get('systolic', '--')}/{bp.get('diastolic', '--')} mmHg"
        )
        obj_summary = f"Latest recorded vitals: {vitals_desc}."
        if abnormal_flags:
            obj_summary += f" Abnormalities flagged: {', '.join(abnormal_flags)}."
        if active_meds:
            obj_summary += f" Active medications: {', '.join(active_meds)}."
    else:
        obj_summary = "No vital signs recorded on file."
        if active_meds:
            obj_summary += f" Documented medications: {', '.join(active_meds)}."

    # Assessment
    cite_refs = ", ".join(f"[{c.id}]" for c in citations[:2])
    if urgency == "emergency":
        assessment = (
            f"HIGH-RISK / EMERGENCY presentation ({', '.join(abnormal_flags) or 'critical clinical symptoms'}). "
            f"Immediate clinical stabilization and emergency escalation evaluation required {cite_refs}."
        ).strip()
    elif urgency == "urgent":
        assessment = (
            f"URGENT primary-care review required due to abnormal clinical findings ({', '.join(abnormal_flags)}) "
            f"and documented history {cite_refs}."
        ).strip()
    else:
        assessment = (
            f"Routine pre-consultation synthesis for {patient_info.name}: vitals within acceptable parameters; "
            f"review ongoing medications ({', '.join(active_meds) or 'none'}) and symptom progression {cite_refs}."
        ).strip()

    # Plan
    plan: list[str] = []
    if urgency == "emergency":
        plan.append("Immediate triage assessment: verify airway, breathing, circulation, and repeat SpO2/BP.")
        plan.append("Initiate emergency stabilization or 108 transfer to Nabha Civil Hospital Emergency if unstable.")
    elif urgency == "urgent":
        plan.append("Repeat vital signs and perform focused physical exam for flagged anomalies.")
        plan.append("Order targeted primary-care diagnostics (CBC, blood glucose, malaria/dengue panel as indicated).")
    else:
        plan.append("Verify current symptoms, medication adherence, and vital trends during consultation.")

    if active_meds:
        plan.append(f"Reconcile active prescriptions ({', '.join(active_meds[:4])}) and check for side effects.")
    else:
        plan.append("Document any over-the-counter or outside medications before prescribing.")
    plan.append("Provide clear follow-up instructions and red-flag return precautions (108).")

    return SoapContent(
        subjective=subjective,
        objective=SoapObjective(
            summary=obj_summary,
            latest_vitals=latest_vitals,
            abnormal_flags=abnormal_flags,
            active_medications=active_meds,
        ),
        assessment=assessment,
        plan=plan,
    )


def run_soap_brief(request: SoapBriefRequest) -> SoapBriefResponse:
    if not is_valid_object_id(request.patient_id):
        raise HTTPException(status_code=400, detail="Invalid patient_id format; expected MongoDB ObjectId")

    settings = get_settings()
    trace = TraceContext(workflow="doctor_soap_brief", mode=settings.resolved_mode())

    with trace.span("mongodb_context_retrieval") as meta:
        bundle = fetch_patient_bundle(
            request.patient_id,
            health_limit=10,
            rx_limit=10,
            consult_limit=10,
            appointment_id=request.appointment_id,
        )
        patient_doc = bundle.get("patient")
        if patient_doc is None:
            trace.finish(red_flag=False, mode="local_fallback")
            raise HTTPException(status_code=404, detail="Patient not found")
        meta["health_count"] = len(bundle.get("health_data") or [])
        meta["rx_count"] = len(bundle.get("prescriptions") or [])
        meta["consult_count"] = len(bundle.get("consultations") or [])

    patient_info = SoapPatientInfo(
        id=str(patient_doc.get("_id") or request.patient_id),
        name=f"{patient_doc.get('firstName', '')} {patient_doc.get('lastName', '')}".strip() or "Unknown Patient",
        age=patient_doc.get("age"),
        gender=patient_doc.get("gender"),
        village=patient_doc.get("village"),
    )

    health_data = bundle.get("health_data") or []
    latest_vitals = None
    if health_data:
        raw_v = health_data[0]
        latest_vitals = {
            "heartRate": raw_v.get("heartRate"),
            "temperature": raw_v.get("temperature"),
            "oxygenSaturation": raw_v.get("oxygenSaturation"),
            "bloodPressure": raw_v.get("bloodPressure"),
            "timestamp": raw_v.get("timestamp") or raw_v.get("createdAt"),
        }

    with trace.span("red_flag_check") as meta:
        abnormal_flags = _compute_abnormal_flags(latest_vitals)
        active_meds = _collect_active_medications(bundle)
        symptom_text_parts: list[str] = []
        if bundle.get("target_appointment") and bundle["target_appointment"].get("symptoms"):
            symptom_text_parts.append(str(bundle["target_appointment"]["symptoms"]))
        for c in bundle.get("consultations") or []:
            if c.get("description"):
                symptom_text_parts.append(str(c["description"]))
        for orx in bundle.get("online_prescriptions") or []:
            if orx.get("description"):
                symptom_text_parts.append(str(orx["description"]))
        combined_symptoms = " ".join(symptom_text_parts)
        red_flag, urgency, _ = evaluate_vitals_and_symptoms(combined_symptoms, latest_vitals)
        meta["urgency"] = urgency
        meta["abnormal_flags"] = len(abnormal_flags)

    with trace.span("kb_rag_retrieval") as meta:
        kb_query = " ".join(symptom_text_parts + abnormal_flags + active_meds) or "primary care consultation"
        retriever = get_kb_retriever()
        hits = retriever.retrieve(kb_query, k=3, use_cloud_embeddings=(settings.resolved_mode() == "gemini"))
        citations = [
            CitationItem(id=d.id, title=d.title, category=d.category, score=score)
            for d, score in hits
        ]
        meta["citations_count"] = len(citations)

    records_summary = SoapRecordsSummary(
        health_data_count=len(health_data),
        prescriptions_count=len(bundle.get("prescriptions") or []),
        consultations_count=len(bundle.get("consultations") or []),
        online_prescriptions_count=len(bundle.get("online_prescriptions") or []),
        appointments_count=len(bundle.get("appointments") or []),
    )

    total_records = (
        records_summary.health_data_count
        + records_summary.prescriptions_count
        + records_summary.consultations_count
        + records_summary.online_prescriptions_count
        + records_summary.appointments_count
    )

    with trace.span("llm_or_fallback_synthesis") as meta:
        model, resolved_mode = build_chat_model(
            temperature=0.1,
            callbacks=[trace.make_callback_handler()],
            settings=settings,
        )
        soap_content: SoapContent | None = None
        if model is not None and total_records > 0:
            try:
                structured_llm = model.with_structured_output(SoapBriefLLM)
                kb_ctx = "\n".join(f"[{d.id}] {d.title}: {d.clinical_guidance}" for d, _ in hits)
                prompt = (
                    f"Patient: {patient_info.name}, Age: {patient_info.age}, Gender: {patient_info.gender}, Village: {patient_info.village}\n"
                    f"Latest Vitals: {latest_vitals}\n"
                    f"Abnormal Flags: {abnormal_flags}\n"
                    f"Active Medications: {active_meds}\n"
                    f"Consultations: {bundle.get('consultations')[:3]}\n"
                    f"Online Prescriptions: {bundle.get('online_prescriptions')[:3]}\n"
                    f"Appointments: {bundle.get('appointments')[:2]}\n"
                    f"Clinical KB:\n{kb_ctx}"
                )
                llm_out = structured_llm.invoke(
                    [
                        SystemMessage(
                            content=(
                                "Synthesize a concise, factual Doctor Pre-Consultation SOAP Brief grounded ONLY in "
                                "the patient's records and Clinical KB citations. Cite KB IDs like [KB-RES-01]."
                            )
                        ),
                        HumanMessage(content=prompt),
                    ],
                    config={"callbacks": [trace.make_callback_handler()]},
                )
                if isinstance(llm_out, SoapBriefLLM):
                    soap_content = SoapContent(
                        subjective=llm_out.subjective,
                        objective=SoapObjective(
                            summary=llm_out.objective_summary,
                            latest_vitals=latest_vitals,
                            abnormal_flags=abnormal_flags,
                            active_medications=active_meds,
                        ),
                        assessment=llm_out.assessment,
                        plan=llm_out.plan,
                    )
                    mode: Literal["groq", "gemini", "local_fallback"] = resolved_mode
                    meta["provider"] = resolved_mode
            except Exception as exc:
                meta["cloud_error"] = type(exc).__name__
                if not settings.ai_offline_fallback:
                    raise

        if soap_content is None:
            soap_content = _build_local_soap(
                patient_info=patient_info,
                bundle=bundle,
                latest_vitals=latest_vitals,
                abnormal_flags=abnormal_flags,
                active_meds=active_meds,
                urgency=urgency,
                citations=citations,
            )
            mode = "local_fallback"
            meta["provider"] = "local_fallback"

    trace_summary = trace.finish(red_flag=red_flag, mode=mode)
    return SoapBriefResponse(
        patient=patient_info,
        soap=soap_content,
        urgency=urgency,
        citations=citations,
        records_summary=records_summary,
        mode=mode,
        trace=trace_summary,
    )
