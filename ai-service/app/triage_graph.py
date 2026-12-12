"""LangGraph clinical triage RAG pipeline for NabhaSIH.

Graph nodes:
1. understand_query -> language/script detection + Romanized HI/PA normalization + entity/vital/duration extraction
2. fetch_patient_context -> MongoDB users/healthdatas (trend)/prescriptions/consultations/onlineprescriptions
3. retrieve_kb -> Demographic-filtered & relevance-thresholded HybridClinicalRetriever
4. clinical_checks -> Multi-factor red flags (DB + text vitals), duration escalation, & drug-symptom safety checks
5. synthesize_response -> Cloud LLM (Groq -> Gemini failover) or tailored multilingual offline guidance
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
    ClinicalChecksSummary,
    EscalationInfo,
    PatientContextUsed,
    TriageRequest,
    TriageResponse,
)
from app.observability import TraceContext
from app.rag_store import KBDocument, get_kb_retriever, normalize_clinical_query

_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_GURMUKHI_RE = re.compile(r"[\u0A00-\u0A7F]")

_ROMAN_PA_MARKERS = re.compile(
    r"\b(?:mainu|menu|taap|saah|dhid|dhidd|vich|haiga|haigi|pichle|dinan|ton|chhati|chhaati|khangh|khangan|pishab)\b",
    re.I,
)
_ROMAN_HI_MARKERS = re.compile(
    r"\b(?:mereko|mujhe|mujhko|bukhar|bukhaar|khansi|khaansi|zukam|zukaam|dard|saans|chakkar|ulti|dast|"
    r"dinn|din|dinon|hai|ho\s+raha|ho\s+rahi|raha\s+hai|rahi\s+hai|kya\s+karu|dawai|dava|gala|pet|seene|thandi|"
    r"kampkampi|kamzori|peshab|badan|sir|sar)\b",
    re.I,
)
_PEDIATRIC_QUERY_RE = re.compile(
    r"\b(?:baby|infant|newborn|toddler|child|children|kid|kids|son|daughter|months?\s+old|bacha|bachcha|bache|"
    r"bachche|bachi|shishu|beta|beti|ਬੱਚਾ|ਬੱਚੇ|बच्चा|बच्चे|शिशु)\b",
    re.I,
)
_OBSTETRIC_QUERY_RE = re.compile(
    r"\b(?:pregnant|pregnancy|trimester|labor|labour|miscarriage|vaginal\s+bleeding|garbhvati|pet\s+se|गर्भवती|गर्भावस्था|ਗਰਭਵਤੀ)\b",
    re.I,
)
_CONCLUDE_INTENT_RE = re.compile(
    r"\b(?:nothing\s+else|no\s+other|no\s+more|that'?s\s+all|aur\s+kuch\s+nahi|kuch\s+aur\s+nahi|bas\s+yahi|"
    r"bas\s+itna|hor\s+kujh\s+nahi|hor\s+kuch\s+nahi|conclude|what\s+should\s+i\s+do|kya\s+karu|kya\s+karein)\b",
    re.I,
)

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
    language_style: str
    normalized_query: str
    normalized_symptoms: list[str]
    duration_days: int | None
    reported_vitals: dict[str, Any]
    include_pediatric: bool
    include_obstetric: bool
    prior_user_turns: int
    explicit_conclude: bool
    triage_stage: Literal["clarifying", "concluding"]
    patient_bundle: dict[str, Any]
    patient_context_used: PatientContextUsed
    vitals_trend: list[str]
    medication_alerts: list[str]
    demographic_filters: list[str]
    checks_performed: list[str]
    follow_up_questions: list[str]
    retrieved_docs: list[tuple[KBDocument, float]]
    citations: list[CitationItem]
    red_flag: bool
    urgency: Literal["routine", "urgent", "emergency"]
    red_flag_reasons: list[str]
    response_text: str
    mode: Literal["groq", "gemini", "local_fallback"]


def detect_language_detail(
    query: str, requested_language: str = "auto"
) -> tuple[Literal["en", "hi", "pa"], str]:
    """Detect API language ('en'|'hi'|'pa') and script/style ('hi_roman', 'pa_roman', etc.)."""
    q = query or ""
    has_gurmukhi = bool(_GURMUKHI_RE.search(q))
    has_devanagari = bool(_DEVANAGARI_RE.search(q))
    has_roman_pa = bool(_ROMAN_PA_MARKERS.search(q))
    has_roman_hi = bool(_ROMAN_HI_MARKERS.search(q))

    if requested_language == "pa":
        return "pa", "pa_roman" if (not has_gurmukhi and has_roman_pa) else "pa_gurmukhi"
    if requested_language == "hi":
        return "hi", "hi_roman" if (not has_devanagari and has_roman_hi) else "hi_devanagari"
    if requested_language == "en":
        return "en", "en"

    # Auto detection
    if has_gurmukhi:
        return "pa", "pa_gurmukhi"
    if has_devanagari:
        return "hi", "hi_devanagari"
    if has_roman_pa:
        return "pa", "pa_roman"
    if has_roman_hi:
        return "hi", "hi_roman"
    return "en", "en"


def detect_language_text(query: str, requested_language: str = "auto") -> Literal["en", "hi", "pa"]:
    lang, _ = detect_language_detail(query, requested_language)
    return lang


def extract_clinical_entities(query: str, history: list[Any] | None = None) -> dict[str, Any]:
    """Extract duration, reported vitals, demographic targets, and normalized symptoms from query/history."""
    prior_user_msgs = [t.content for t in (history or []) if getattr(t, "role", "") == "user"]
    combined_user = " ".join(prior_user_msgs + [query]).strip()

    normalized_query, symptoms = normalize_clinical_query(combined_user)

    # Duration extraction (EN + Hinglish/Punjabi)
    duration_days: int | None = None
    m_weeks = re.search(r"\b(\d+)\s*(?:weeks?|wks?|hafte|hafton|ਹਫ਼ਤੇ)\b", combined_user, re.I)
    m_days = re.search(r"\b(\d+)\s*(?:days?|dinn?|din|dinon|dinan|ਦਿਨ|दिन)\b", combined_user, re.I)
    if m_weeks:
        duration_days = int(m_weeks.group(1)) * 7
    elif m_days:
        duration_days = int(m_days.group(1))
    elif re.search(r"\b(?:yesterday|kal\s+se|ਕੱਲ੍ਹ\s+ਤੋਂ|कल\s+से)\b", combined_user, re.I):
        duration_days = 1

    # Numeric vitals mentioned directly in chat text (across user turns)
    reported_vitals: dict[str, Any] = {}
    temp_f_match = re.search(
        r"\b(9[6-9](?:\.\d+)?|10[0-8](?:\.\d+)?)\s*(?:°?\s*f|deg|degree|fever|bukhar|bukhaar)?\b",
        combined_user,
        re.I,
    )
    if temp_f_match and any(tok in combined_user.lower() for tok in ("fever", "bukhar", "bukhaar", "temp", "°f", " f", "deg", "taap")):
        val = float(temp_f_match.group(1))
        if 95.0 <= val <= 108.0:
            reported_vitals["temperature"] = val

    temp_c_match = re.search(r"\b(3[6-9](?:\.\d+)?|4[0-3](?:\.\d+)?)\s*°?\s*c\b", combined_user, re.I)
    if temp_c_match:
        c_val = float(temp_c_match.group(1))
        reported_vitals["temperature"] = round((c_val * 9.0 / 5.0) + 32.0, 1)

    spo2_match = re.search(r"\b(?:spo2|oxygen|o2)\s*(?:is|at|:|=)?\s*(\d{2,3})\s*%?\b", combined_user, re.I)
    if spo2_match:
        spo2_val = int(spo2_match.group(1))
        if 40 <= spo2_val <= 100:
            reported_vitals["oxygenSaturation"] = spo2_val

    bp_match = re.search(r"\b(\d{2,3})\s*/\s*(\d{2,3})\b", combined_user)
    if bp_match:
        s_bp, d_bp = int(bp_match.group(1)), int(bp_match.group(2))
        if 60 <= s_bp <= 260 and 30 <= d_bp <= 160:
            reported_vitals["bloodPressure"] = {"systolic": s_bp, "diastolic": d_bp}

    return {
        "normalized_query": normalized_query,
        "normalized_symptoms": symptoms,
        "duration_days": duration_days,
        "reported_vitals": reported_vitals,
        "include_pediatric": bool(_PEDIATRIC_QUERY_RE.search(combined_user)),
        "include_obstetric": bool(_OBSTETRIC_QUERY_RE.search(combined_user)),
        "prior_user_turns": len(prior_user_msgs),
        "explicit_conclude": bool(_CONCLUDE_INTENT_RE.search(query or "")),
    }


def _analyze_vitals_trend(health_data: list[dict[str, Any]]) -> list[str]:
    if len(health_data) < 2:
        return []
    trends: list[str] = []
    latest, prev = health_data[0], health_data[1]

    t_new, t_old = latest.get("temperature"), prev.get("temperature")
    if isinstance(t_new, (int, float)) and isinstance(t_old, (int, float)):
        if t_new - t_old >= 1.0:
            trends.append(f"Rising temperature trend ({t_old}°F -> {t_new}°F)")

    s_new, s_old = latest.get("oxygenSaturation"), prev.get("oxygenSaturation")
    if isinstance(s_new, (int, float)) and isinstance(s_old, (int, float)):
        if s_old - s_new >= 2:
            trends.append(f"Declining SpO2 trend ({s_old}% -> {s_new}%)")

    bp_new = (latest.get("bloodPressure") or {}).get("systolic")
    bp_old = (prev.get("bloodPressure") or {}).get("systolic")
    if isinstance(bp_new, (int, float)) and isinstance(bp_old, (int, float)):
        if bp_new > 140 and bp_old > 140:
            trends.append(f"Persistently elevated systolic BP ({bp_old} -> {bp_new} mmHg)")
    return trends


def _check_medication_interactions(
    active_meds: list[str],
    symptoms: list[str],
    normalized_query: str,
) -> list[str]:
    alerts: list[str] = []
    meds_joined = " | ".join(active_meds).lower()
    q_low = normalized_query.lower()
    has_fever = "fever" in symptoms or "high fever" in symptoms or "fever" in q_low

    if has_fever and any(m in meds_joined for m in ("aspirin", "ibuprofen", "combiflam", "brufen", "diclofenac")):
        alerts.append(
            "Patient is on an NSAID/Aspirin; avoid extra NSAIDs until dengue is ruled out (bleeding risk) [KB-INF-01]"
        )
    if has_fever and any(m in meds_joined for m in ("paracetamol", "crocin", "dolo", "calpol")):
        alerts.append(
            "Active paracetamol prescription found; avoid stacking multiple paracetamol brands to prevent overdose [KB-PHARM-01]"
        )
    if any(s in symptoms for s in ("dizziness", "weakness")) and any(
        m in meds_joined for m in ("metformin", "insulin", "glimepiride")
    ):
        alerts.append(
            "Patient takes diabetes medication; check blood sugar promptly for possible hypoglycemia [KB-ENDO-01]"
        )
    if "dizziness" in symptoms and any(m in meds_joined for m in ("losartan", "amlodipine", "telmisartan", "atenolol")):
        alerts.append(
            "Patient takes antihypertensive medication; verify BP before taking next dose [KB-CARD-03]"
        )
    return alerts


def evaluate_vitals_and_symptoms(
    query: str,
    latest_vitals: dict[str, Any] | None,
    *,
    reported_vitals: dict[str, Any] | None = None,
    duration_days: int | None = None,
    normalized_symptoms: list[str] | None = None,
    patient_age: int | None = None,
) -> tuple[bool, Literal["routine", "urgent", "emergency"], list[str]]:
    reasons: list[str] = []
    critical = False
    urgent = False

    q_lower = (query or "").lower()
    for reason, keywords in _EMERGENCY_SYMPTOM_RULES:
        if any(kw in q_lower for kw in keywords):
            reasons.append(reason)
            critical = True

    def _eval_vitals_dict(v: dict[str, Any], source_label: str) -> None:
        nonlocal critical, urgent
        spo2 = v.get("oxygenSaturation")
        if isinstance(spo2, (int, float)) and spo2 < 90:
            reasons.append(f"{source_label}Oxygen saturation {spo2}% (< 90%)")
            critical = True

        temp = v.get("temperature")
        if isinstance(temp, (int, float)):
            if temp >= 102:
                reasons.append(f"{source_label}Critical fever {temp}°F (>= 102°F)")
                critical = True
            elif temp > 100.4:
                reasons.append(f"{source_label}Elevated temperature {temp}°F (> 100.4°F)")
                urgent = True

        hr = v.get("heartRate")
        if isinstance(hr, (int, float)):
            if hr > 140 or hr < 45:
                reasons.append(f"{source_label}Critical heart rate {hr} bpm")
                critical = True
            elif hr > 120:
                reasons.append(f"{source_label}Elevated heart rate {hr} bpm (> 120 bpm)")
                urgent = True

        bp = v.get("bloodPressure") or {}
        sys_bp = bp.get("systolic")
        dia_bp = bp.get("diastolic")
        if isinstance(sys_bp, (int, float)):
            if sys_bp >= 180 or sys_bp < 85:
                reasons.append(f"{source_label}Critical systolic BP {sys_bp} mmHg")
                critical = True
            elif sys_bp > 140:
                reasons.append(f"{source_label}Elevated systolic BP {sys_bp} mmHg (> 140)")
                urgent = True
        if isinstance(dia_bp, (int, float)):
            if dia_bp >= 120:
                reasons.append(f"{source_label}Critical diastolic BP {dia_bp} mmHg (>= 120)")
                critical = True
            elif dia_bp > 90:
                reasons.append(f"{source_label}Elevated diastolic BP {dia_bp} mmHg (> 90)")
                urgent = True

    if latest_vitals:
        _eval_vitals_dict(latest_vitals, "")
    if reported_vitals:
        _eval_vitals_dict(reported_vitals, "Reported ")

    syms = normalized_symptoms or []
    if duration_days is not None:
        if duration_days >= 3 and any(s in syms for s in ("fever", "high fever")):
            reasons.append(f"Fever persisting {duration_days} days (>= 3 days warrants Dengue/Malaria/Typhoid workup)")
            urgent = True
        if duration_days >= 14 and "cough" in syms:
            reasons.append(f"Cough persisting {duration_days} days (>= 2 weeks requires NTEP TB sputum test)")
            urgent = True

    if patient_age is not None and patient_age >= 65 and any(s in syms for s in ("fever", "high fever", "dizziness")):
        reasons.append(f"Older adult risk profile (age {patient_age}) with systemic symptoms")
        urgent = True

    if critical:
        return True, "emergency", reasons
    if urgent:
        return True, "urgent", reasons
    return False, "routine", reasons


def _generate_follow_up_questions(
    style: str,
    symptoms: list[str],
    reported_vitals: dict[str, Any],
    duration_days: int | None,
) -> list[str]:
    has_fever = any(s in symptoms for s in ("fever", "high fever"))
    has_weakness = any(s in symptoms for s in ("weakness", "dizziness"))
    has_cough = "cough" in symptoms or "sore throat" in symptoms
    has_gi = any(s in symptoms for s in ("vomiting", "diarrhea", "abdominal pain"))

    if style == "hi_roman":
        qs: list[str] = []
        if has_weakness and not has_fever:
            if duration_days is None:
                qs.append("Yeh kamzori kitne din se hai — kya achanak shuru hui ya dheere-dheere?")
            qs.append("Kya iske saath chakkar, pasina, bukhar, saans phoolna, ya ulti/dast jaisa kuch aur bhi hua hai?")
            qs.append("Kya haal mein khana-peena aur paani kam liya hai, ya sugar/BP ki koi dawai chal rahi hai?")
            return qs[:3]
        if has_fever and "temperature" not in reported_vitals:
            qs.append("Thermometer par bukhar kitna °F aa raha hai?")
        if has_fever:
            qs.append("Kya thandi/kampkampi, badan dard, sar dard, rash ya kuch aur bhi hua hai?")
            qs.append("Kya aap paani/ORS pee paa rahe hain aur ulti ya pet dard toh nahi hai?")
        elif has_cough:
            qs.append("Kya khansi ke saath balgam, bukhar, gale me dard, ya saans phoolna bhi hua hai?")
        elif has_gi:
            qs.append("24 ghante mein kitni baar ulti ya dast hue hain, aur kya paani ruk raha hai?")
        if duration_days is None and len(qs) < 3:
            qs.append("Yeh lakshan kitne din se hain aur kya iske alawa kuch aur bhi hua hai?")
        return qs[:3]

    if style == "hi_devanagari":
        qs = []
        if has_weakness and not has_fever:
            if duration_days is None:
                qs.append("यह कमजोरी कितने दिनों से है — अचानक शुरू हुई या धीरे-धीरे?")
            qs.append("क्या इसके साथ चक्कर, पसीना, बुखार, सांस फूलना या उल्टी/दस्त जैसा कुछ और भी हुआ है?")
            qs.append("क्या हाल में पानी/भोजन कम लिया है, या शुगर/बीपी की कोई दवा चल रही है?")
            return qs[:3]
        if has_fever and "temperature" not in reported_vitals:
            qs.append("थर्मामीटर से तापमान कितना (°F) मापा गया है?")
        if has_fever:
            qs.append("क्या ठंड लगना, शरीर दर्द, सिरदर्द, दाने या कोई और लक्षण भी हुए हैं?")
        elif has_cough:
            qs.append("क्या खांसी के साथ बलगम, बुखार या सांस फूलने की समस्या हुई है?")
        if len(qs) < 2:
            qs.append("ये लक्षण कितने दिनों से हैं और क्या इसके अलावा कुछ और भी हुआ है?")
        return qs[:3]

    if style in ("pa_roman", "pa_gurmukhi"):
        if style == "pa_roman":
            qs = []
            if has_weakness and not has_fever:
                qs.append("Eh kamzori kinne dinan ton hai, te ki naal chakkar, bukhar ya ghabrahat vi hoi hai?")
                qs.append("Ki khaan-peen ya paani ghat laya hai, jaan sugar/BP di koi dawai chal rahi hai?")
                return qs[:3]
            if has_fever and "temperature" not in reported_vitals:
                qs.append("Thermometer te bukhar kinna °F hai?")
            if has_fever:
                qs.append("Ki thand lagna, badan dard, sir dard, ya hor koi takleef vi hoi hai?")
            return qs[:3] or ["Eh takleef kinne dinan ton hai te ki hor kujh vi hoya hai?"]
        qs = []
        if has_weakness and not has_fever:
            qs.append("ਇਹ ਕਮਜ਼ੋਰੀ ਕਿੰਨੇ ਦਿਨਾਂ ਤੋਂ ਹੈ ਅਤੇ ਕੀ ਨਾਲ ਚੱਕਰ, ਬੁਖਾਰ ਜਾਂ ਘਬਰਾਹਟ ਵੀ ਹੋਈ ਹੈ?")
            qs.append("ਕੀ ਪਾਣੀ/ਭੋਜਨ ਘੱਟ ਲਿਆ ਹੈ, ਜਾਂ ਸ਼ੂਗਰ/ਬੀਪੀ ਦੀ ਕੋਈ ਦਵਾਈ ਚੱਲ ਰਹੀ ਹੈ?")
            return qs[:3]
        if has_fever and "temperature" not in reported_vitals:
            qs.append("ਥਰਮਾਮੀਟਰ 'ਤੇ ਬੁਖਾਰ ਕਿੰਨਾ (°F) ਆ ਰਿਹਾ ਹੈ?")
        if has_fever:
            qs.append("ਕੀ ਠੰਡ ਲੱਗਣਾ, ਸਰੀਰ ਦਰਦ, ਸਿਰ ਦਰਦ ਜਾਂ ਹੋਰ ਕੋਈ ਲੱਛਣ ਵੀ ਹੋਏ ਹਨ?")
        return qs[:3] or ["ਇਹ ਲੱਛਣ ਕਿੰਨੇ ਦਿਨਾਂ ਤੋਂ ਹਨ ਅਤੇ ਕੀ ਹੋਰ ਕੁਝ ਵੀ ਹੋਇਆ ਹੈ?"]

    # English
    qs = []
    if has_weakness and not has_fever:
        if duration_days is None:
            qs.append("How many days have you felt this weakness, and did it start suddenly or gradually?")
        qs.append("Have you also noticed dizziness, sweating, fever, shortness of breath, or vomiting/diarrhea?")
        qs.append("Have you been eating/drinking less lately, or taking any diabetes/blood-pressure medicines?")
        return qs[:3]
    if has_fever and "temperature" not in reported_vitals:
        qs.append("What is your current measured temperature (°F)?")
    if has_fever:
        qs.append("Have you also had chills, severe body ache, rash, cough, or anything else?")
    if has_cough:
        qs.append("Is the cough dry or producing phlegm, and has anything else like fever occurred?")
    if has_gi:
        qs.append("Are you able to keep ORS/fluids down, and have any other symptoms occurred?")
    if not qs:
        qs.append("How many days have these symptoms lasted, and has anything else happened alongside them?")
    return qs[:3]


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


def _node_understand_query(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    with trace.span("language_and_entity_extraction") as meta:
        lang, style = detect_language_detail(req.query, req.language)
        entities = extract_clinical_entities(req.query, req.history)
        meta["language"] = lang
        meta["style"] = style
        meta["symptoms"] = entities["normalized_symptoms"]
        meta["duration_days"] = entities["duration_days"]
    return {
        "language": lang,
        "language_style": style,
        **entities,
    }


def _node_fetch_patient_context(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    with trace.span("mongodb_context_retrieval") as meta:
        bundle = fetch_patient_bundle(req.patient_id)
        ctx = _extract_patient_context_summary(bundle)
        trends = _analyze_vitals_trend(bundle.get("health_data") or [])
        meta["has_patient"] = bundle.get("patient") is not None
        meta["has_vitals"] = ctx.has_vitals
        meta["meds_count"] = len(ctx.active_medications)
        meta["trends_count"] = len(trends)
    return {"patient_bundle": bundle, "patient_context_used": ctx, "vitals_trend": trends}


def _node_retrieve_kb(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    ctx: PatientContextUsed = state["patient_context_used"]
    bundle = state["patient_bundle"]
    patient = bundle.get("patient") or {}
    patient_age = patient.get("age") if isinstance(patient.get("age"), int) else None
    patient_gender = patient.get("gender")

    enriched_parts = [state.get("normalized_query") or state["request"].query]
    reported = state.get("reported_vitals") or {}
    combined_vitals = {**(ctx.latest_vitals or {}), **reported}
    if combined_vitals:
        if isinstance(combined_vitals.get("oxygenSaturation"), (int, float)) and combined_vitals["oxygenSaturation"] < 90:
            enriched_parts.append("low oxygen hypoxia spo2")
        if isinstance(combined_vitals.get("temperature"), (int, float)) and combined_vitals["temperature"] > 100.4:
            enriched_parts.append("high fever temperature")
        bp = combined_vitals.get("bloodPressure") or {}
        if isinstance(bp.get("systolic"), (int, float)) and bp["systolic"] > 140:
            enriched_parts.append("high blood pressure hypertension")

    demographic_filters: list[str] = []
    include_pediatric = bool(state.get("include_pediatric"))
    include_obstetric = bool(state.get("include_obstetric"))
    if (patient_age is not None and patient_age >= 14) and not include_pediatric:
        demographic_filters.append(f"Excluded pediatric-only KB (adult age {patient_age})")
    elif not include_pediatric:
        demographic_filters.append("Excluded infant-only KB (adult self-query)")
    if (str(patient_gender or "").lower() == "male") and not include_obstetric:
        demographic_filters.append("Excluded pregnancy-only KB (male profile)")

    with trace.span("kb_rag_retrieval") as meta:
        retriever = get_kb_retriever()
        settings = get_settings()
        use_cloud = settings.resolved_mode() == "gemini"
        hits = retriever.retrieve(
            " ".join(enriched_parts),
            k=4,
            use_cloud_embeddings=use_cloud,
            patient_age=patient_age,
            patient_gender=patient_gender,
            include_pediatric=include_pediatric,
            include_obstetric=include_obstetric,
            min_score=0.14,
        )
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
        meta["top_id"] = citations[0].id if citations else None
    return {
        "retrieved_docs": hits,
        "citations": citations,
        "demographic_filters": demographic_filters,
    }


def _determine_triage_stage(
    *,
    red_flag: bool,
    prior_user_turns: int,
    explicit_conclude: bool,
    symptoms: list[str],
    duration_days: int | None,
    reported_vitals: dict[str, Any],
) -> Literal["clarifying", "concluding"]:
    if red_flag:
        return "concluding"
    if prior_user_turns >= 2:
        return "concluding"
    if prior_user_turns >= 1 and (explicit_conclude or duration_days is not None or len(symptoms) >= 2 or bool(reported_vitals)):
        return "concluding"
    if explicit_conclude and (len(symptoms) >= 1 or duration_days is not None):
        return "concluding"
    if prior_user_turns == 0 and duration_days is not None and (len(symptoms) >= 2 or bool(reported_vitals)):
        return "concluding"
    return "clarifying"


def _node_clinical_checks(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    ctx: PatientContextUsed = state["patient_context_used"]
    bundle = state["patient_bundle"]
    patient = bundle.get("patient") or {}
    patient_age = patient.get("age") if isinstance(patient.get("age"), int) else None

    reported_vitals = state.get("reported_vitals") or {}
    duration_days = state.get("duration_days")
    symptoms = state.get("normalized_symptoms") or []
    norm_query = state.get("normalized_query") or req.query
    style = state.get("language_style") or state["language"]

    with trace.span("clinical_checks_and_red_flags") as meta:
        red_flag, urgency, reasons = evaluate_vitals_and_symptoms(
            norm_query,
            ctx.latest_vitals,
            reported_vitals=reported_vitals,
            duration_days=duration_days,
            normalized_symptoms=symptoms,
            patient_age=patient_age,
        )
        triage_stage = _determine_triage_stage(
            red_flag=red_flag,
            prior_user_turns=int(state.get("prior_user_turns", 0)),
            explicit_conclude=bool(state.get("explicit_conclude", False)),
            symptoms=symptoms,
            duration_days=duration_days,
            reported_vitals=reported_vitals,
        )
        med_alerts = _check_medication_interactions(ctx.active_medications, symptoms, norm_query)
        follow_ups = _generate_follow_up_questions(style, symptoms, reported_vitals, duration_days)
        checks_performed = [
            "Language & Romanized HI/PA normalization",
            "Text + MongoDB vital thresholds & trend check",
            "Symptom duration & demographic risk check",
            "Active prescription interaction screen",
            f"Multi-turn intake completeness gate ({triage_stage})",
        ]
        meta["red_flag"] = red_flag
        meta["urgency"] = urgency
        meta["triage_stage"] = triage_stage
        meta["med_alerts_count"] = len(med_alerts)
    return {
        "red_flag": red_flag,
        "urgency": urgency,
        "triage_stage": triage_stage,
        "red_flag_reasons": reasons,
        "medication_alerts": med_alerts,
        "follow_up_questions": follow_ups,
        "checks_performed": checks_performed,
    }


def _build_local_fallback_response(state: TriageState) -> str:
    lang = state["language"]
    style = state.get("language_style") or lang
    query = state["request"].query
    urgency = state["urgency"]
    red_flag = state["red_flag"]
    red_flag_reasons = state.get("red_flag_reasons") or []
    ctx = state["patient_context_used"]
    docs = state.get("retrieved_docs") or []
    bundle = state["patient_bundle"]
    med_alerts = state.get("medication_alerts") or []
    follow_ups = state.get("follow_up_questions") or []
    duration_days = state.get("duration_days")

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

    triage_stage = state.get("triage_stage", "concluding")
    if triage_stage == "clarifying" and not red_flag:
        top_cite = f" [{docs[0][0].id}]" if docs else ""
        q_list = "\n".join(f"{idx}. {q}" for idx, q in enumerate(follow_ups, start=1))
        if style == "hi_roman":
            parts = [
                f"Samajh gaya — aapne bataya hai ki aapko yeh takleef hai ({query[:80]}). Sahi conclusion aur salah dene se pehle mujhe kuch aur baatein verify karni hain:{top_cite}"
            ]
            if med_alerts:
                parts.append("Dawai Savdhani: " + " ".join(med_alerts))
            if q_list:
                parts.append(q_list)
            parts.append(
                "Kripya batayein ki kya iske alawa kuch aur bhi hua hai — aapke jawab ke baad main proper clinical conclusion aur next steps dunga. (Agar tez chakkar, behoshi, ya saans ki takleef ho toh turant 108 call karein.)"
            )
            return "\n\n".join(parts)
        if lang == "hi":
            parts = [
                f"मैं समझ गया — आपने {query[:80]} के बारे में बताया है। सही निष्कर्ष (conclusion) देने से पहले कृपया कुछ और बातें स्पष्ट करें:{top_cite}"
            ]
            if q_list:
                parts.append(q_list)
            parts.append("कृपया बताएं कि क्या इसके अलावा कुछ और भी हुआ है — इसके बाद मैं आपको उचित सलाह दूंगा। (गंभीर लक्षण होने पर तुरंत 108 पर कॉल करें।)")
            return "\n\n".join(parts)
        if lang == "pa":
            parts = [
                f"ਮੈਂ ਸਮਝ ਗਿਆ — ਤੁਸੀਂ {query[:80]} ਬਾਰੇ ਦੱਸਿਆ ਹੈ। ਸਹੀ ਨਤੀਜੇ 'ਤੇ ਪਹੁੰਚਣ ਤੋਂ ਪਹਿਲਾਂ ਕਿਰਪਾ ਕਰਕੇ ਕੁਝ ਹੋਰ ਗੱਲਾਂ ਦੱਸੋ:{top_cite}"
            ]
            if q_list:
                parts.append(q_list)
            parts.append("ਕਿਰਪਾ ਕਰਕੇ ਦੱਸੋ ਕਿ ਕੀ ਇਸ ਤੋਂ ਇਲਾਵਾ ਕੁਝ ਹੋਰ ਵੀ ਹੋਇਆ ਹੈ — ਤੁਹਾਡੇ ਜਵਾਬ ਤੋਂ ਬਾਅਦ ਮੈਂ ਪੂਰੀ ਸਲਾਹ ਦਿਆਂਗਾ। (ਗੰਭੀਰ ਲੱਛਣਾਂ ਵਿੱਚ ਤੁਰੰਤ 108 'ਤੇ ਕਾਲ ਕਰੋ।)")
            return "\n\n".join(parts)
        parts = [
            f"I understand you're experiencing {query[:80]}. Before I conclude with specific clinical guidance, let's verify a few details:{top_cite}"
        ]
        if med_alerts:
            parts.append("Medication Safety Check: " + " ".join(med_alerts))
        if q_list:
            parts.append(q_list)
        parts.append(
            "Please share if anything else has happened as well — once you reply, I'll provide a tailored assessment and next steps. (Call 108 immediately if severe symptoms develop.)"
        )
        return "\n\n".join(parts)

    if style == "hi_roman":
        lines: list[str] = []
        if red_flag and urgency == "emergency":
            lines.append(
                f"EMERGENCY WARNING: Gambhir lakshan ya vitals mile hain ({'; '.join(red_flag_reasons)}). Turant 108 par call karein ya Nabha Civil Hospital Emergency jayein. {citation_tags}"
            )
        elif red_flag:
            lines.append(
                f"URGENT SALAH: Aapke lakshanon/record mein dhyan dene yogya sanket hain ({'; '.join(red_flag_reasons)}). Aaj hi doctor se salah lein; tabiyat bigadne par 108 par call karein. {citation_tags}"
            )
        else:
            dur_note = f" ({duration_days} din se)" if duration_days else ""
            lines.append(
                f"Aapke lakshan{dur_note} abhi routine primary-care category mein lag rahe hain (koi immediate emergency red flag nahi mila). {citation_tags}"
            )
        if patient_name or vitals_str or meds_str:
            parts = [p for p in [
                f"Patient: {patient_name}" if patient_name else "",
                f"Vitals: {vitals_str}" if vitals_str else "",
                f"Active Meds: {meds_str}" if meds_str else "",
            ] if p]
            lines.append("Patient Context — " + " | ".join(parts))
        if top_doc:
            lines.append(f"Salah [{top_doc.id} — {top_doc.title}]: {top_doc.home_care_advice or top_doc.summary}")
        if med_alerts:
            lines.append("Dawai Savdhani: " + " ".join(med_alerts))
        if follow_ups:
            lines.append("Behtar triage ke liye batayein:\n• " + "\n• ".join(follow_ups))
        lines.append("Note: Yeh AI triage guidance hai, licensed doctor ki jaanch ka vikalp nahi hai.")
        return "\n\n".join(lines)

    if lang == "hi":
        lines = []
        if red_flag and urgency == "emergency":
            lines.append(
                f"आपातकालीन चेतावनी: गंभीर संकेत पाए गए हैं ({'; '.join(red_flag_reasons)})। कृपया तुरंत 108 पर कॉल करें या नाभा सिविल अस्पताल इमरजेंसी जाएं। {citation_tags}"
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
            ctx_parts = [p for p in [
                f"रोगी: {patient_name}" if patient_name else "",
                f"नवीनतम वाइटल्स: {vitals_str}" if vitals_str else "",
                f"सक्रिय दवाइयां: {meds_str}" if meds_str else "",
            ] if p]
            lines.append("आपका रिकॉर्ड — " + " | ".join(ctx_parts) + ".")
        if top_doc:
            note = top_doc.multilingual_notes.get("hi") or top_doc.summary
            lines.append(f"सलाह [{top_doc.id}]: {note}")
        if follow_ups:
            lines.append("कृपया यह भी बताएं:\n• " + "\n• ".join(follow_ups))
        lines.append("सुरक्षा सूचना: यह AI मार्गदर्शन डॉक्टर की जांच का विकल्प नहीं है।")
        return "\n\n".join(lines)

    if lang == "pa":
        lines = []
        if red_flag and urgency == "emergency":
            lines.append(
                f"ਐਮਰਜੈਂਸੀ ਚੇਤਾਵਨੀ: ਗੰਭੀਰ ਸੰਕੇਤ ਮਿਲੇ ਹਨ ({'; '.join(red_flag_reasons)})। ਤੁਰੰਤ 108 'ਤੇ ਕਾਲ ਕਰੋ ਜਾਂ ਨਾਭਾ ਸਿਵਲ ਹਸਪਤਾਲ ਐਮਰਜੈਂਸੀ ਜਾਓ। {citation_tags}"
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
            ctx_parts = [p for p in [
                f"ਮਰੀਜ਼: {patient_name}" if patient_name else "",
                f"ਤਾਜ਼ਾ ਵਾਈਟਲਸ: {vitals_str}" if vitals_str else "",
                f"ਚੱਲ ਰਹੀਆਂ ਦਵਾਈਆਂ: {meds_str}" if meds_str else "",
            ] if p]
            lines.append("ਤੁਹਾਡਾ ਰਿਕਾਰਡ — " + " | ".join(ctx_parts) + ".")
        if top_doc:
            note = top_doc.multilingual_notes.get("pa") or top_doc.summary
            lines.append(f"ਮਾਰਗਦਰਸ਼ਨ [{top_doc.id}]: {note}")
        if follow_ups:
            lines.append("ਕਿਰਪਾ ਕਰਕੇ ਇਹ ਵੀ ਦੱਸੋ:\n• " + "\n• ".join(follow_ups))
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
    if patient_name or vitals_str or meds_str:
        ctx_parts = [p for p in [
            f"Patient: {patient_name}" if patient_name else "",
            f"Latest vitals: {vitals_str}" if vitals_str else "",
            f"Active medications: {meds_str}" if meds_str else "",
        ] if p]
        lines.append("Patient Context Considered — " + " | ".join(ctx_parts) + ".")
    if top_doc:
        lines.append(f"Guidance [{top_doc.id} — {top_doc.title}]: {top_doc.clinical_guidance}")
        if top_doc.home_care_advice:
            lines.append(f"Supportive Care: {top_doc.home_care_advice}")
    if med_alerts:
        lines.append("Medication Safety Alert: " + " ".join(med_alerts))
    if follow_ups:
        lines.append("To refine triage, please answer:\n• " + "\n• ".join(follow_ups))
    lines.append("Disclaimer: This guidance supports primary-care triage and does not replace an in-person medical exam.")
    return "\n\n".join(lines)


def _node_synthesize_response(state: TriageState) -> dict[str, Any]:
    trace: TraceContext = state["trace"]
    req: TriageRequest = state["request"]
    lang = state["language"]
    style = state.get("language_style") or lang
    ctx: PatientContextUsed = state["patient_context_used"]
    docs = state.get("retrieved_docs") or []
    red_flag = state["red_flag"]
    urgency = state["urgency"]
    reasons = state.get("red_flag_reasons") or []
    bundle = state["patient_bundle"]
    patient = bundle.get("patient") or {}
    patient_name = f"{patient.get('firstName', '')} {patient.get('lastName', '')}".strip() or "Guest"

    settings = get_settings()
    with trace.span("llm_or_fallback_synthesis") as meta:
        model, resolved_mode = build_chat_model(
            temperature=0.2,
            callbacks=[trace.make_callback_handler()],
            settings=settings,
        )
        if model is not None:
            style_instruction = {
                "en": "Reply in clear, warm English.",
                "hi_devanagari": "Reply strictly in Hindi (Devanagari script).",
                "hi_roman": "Reply in natural, easy-to-read Hinglish (Romanized Hindi matching the patient's style, e.g. 'Bukhar ke liye...') so rural users understand easily.",
                "pa_gurmukhi": "Reply strictly in Punjabi (Gurmukhi script).",
                "pa_roman": "Reply in natural Romanized Punjabi matching the patient's style.",
            }.get(style, "Reply in clear English.")

            kb_block = "\n".join(
                f"- [{d.id}] {d.title} ({d.urgency_level}): {d.summary} | Guidance: {d.clinical_guidance} | Home care: {d.home_care_advice} | Escalation: {d.escalation_criteria}"
                for d, _ in docs
            )
            patient_block = (
                f"Name: {patient_name}, Age: {patient.get('age', 'unknown')}, Gender: {patient.get('gender', 'unknown')}\n"
                f"Latest DB vitals: {ctx.latest_vitals}\n"
                f"Vitals reported in chat: {state.get('reported_vitals')}\n"
                f"Vitals trends: {state.get('vitals_trend')}\n"
                f"Active medications: {ctx.active_medications}\n"
                f"Medication alerts: {state.get('medication_alerts')}\n"
                f"Duration (days): {state.get('duration_days')}\n"
                f"Red flags detected: {red_flag} ({urgency}) — {reasons}"
            )
            history_block = "\n".join(f"{t.role}: {t.content}" for t in req.history[-6:])
            follow_ups = state.get("follow_up_questions") or []

            triage_stage = state.get("triage_stage", "concluding")
            if triage_stage == "clarifying" and not red_flag:
                sys_prompt = (
                    "You are NabhaSIH Rural Primary-Care Clinical Triage Assistant for Nabha, Punjab.\n"
                    f"{style_instruction}\n"
                    "CURRENT STAGE: SYMPTOM VERIFICATION (INTAKE) — Do NOT conclude with a diagnosis or long treatment dump yet.\n"
                    "1) Warmly acknowledge the symptom(s) in 1 short sentence (mention relevant patient vitals/meds ONLY if directly relevant).\n"
                    "2) Ask 3 concise numbered clinical verification questions to check duration, severity, and whether anything else has happened alongside this symptom.\n"
                    "3) End in 1 short sentence saying once they reply, you will give a full clinical conclusion and next steps (plus remind 108 for emergencies).\n"
                    "Include one inline citation tag from the provided KB entries (e.g. [KB-GEN-01]). Keep under 120 words."
                )
            else:
                sys_prompt = (
                    "You are NabhaSIH Rural Primary-Care Clinical Triage Assistant for Nabha, Punjab.\n"
                    f"{style_instruction}\n"
                    "CURRENT STAGE: VERIFIED CONCLUSION — Synthesize all symptoms across the conversation history + verified patient context.\n"
                    "Ground your clinical advice ONLY in the retrieved KB entries and verified patient context.\n"
                    "Include inline citation IDs like [KB-INF-01] ONLY from the provided KB entries.\n"
                    "Do NOT give pediatric/infant breastfeeding advice unless the patient is an infant/child.\n"
                    "If red_flag is True or urgency is emergency/urgent, prominently advise calling 108 or consulting a doctor.\n"
                    "Structure clearly: 1) Verified clinical conclusion + patient/medication check findings, 2) Practical safe next steps/self-care & what tests/doctor visit if needed, 3) Brief disclaimer.\n"
                    "Keep concise (~120-160 words) for low-bandwidth mobile screens."
                )
            human_prompt = (
                f"Patient Query: {req.query}\n"
                f"Normalized Clinical Symptoms: {state.get('normalized_symptoms')}\n\n"
                f"Conversation History:\n{history_block or 'None'}\n\n"
                f"Patient & Clinical Checks:\n{patient_block}\n\n"
                f"Suggested Clarifying Questions:\n{follow_ups}\n\n"
                f"Retrieved Clinical Knowledge Base:\n{kb_block or 'No specific KB matched; give safe general guidance.'}"
            )
            try:
                ai_msg = invoke_with_callbacks(
                    model,
                    [SystemMessage(content=sys_prompt), HumanMessage(content=human_prompt)],
                    callbacks=[trace.make_callback_handler()],
                    temperature=0.2,
                    settings=settings,
                )
                content = getattr(ai_msg, "content", "")
                if isinstance(content, list):
                    content = " ".join(str(p.get("text", p) if isinstance(p, dict) else p) for p in content)
                text = str(content).strip()
                if text:
                    actual_provider = "gemini" if "Google" in type(ai_msg).__name__ else resolved_mode
                    meta["provider"] = actual_provider
                    return {"response_text": text, "mode": actual_provider}
            except Exception as exc:
                meta["cloud_error"] = type(exc).__name__
                if not settings.ai_offline_fallback:
                    raise

        fallback_text = _build_local_fallback_response(state)
        meta["provider"] = "local_fallback"
        return {"response_text": fallback_text, "mode": "local_fallback"}


def _build_triage_graph():
    graph = StateGraph(TriageState)
    graph.add_node("understand_query", _node_understand_query)
    graph.add_node("fetch_patient_context", _node_fetch_patient_context)
    graph.add_node("retrieve_kb", _node_retrieve_kb)
    graph.add_node("clinical_checks", _node_clinical_checks)
    graph.add_node("synthesize_response", _node_synthesize_response)

    graph.set_entry_point("understand_query")
    graph.add_edge("understand_query", "fetch_patient_context")
    graph.add_edge("fetch_patient_context", "retrieve_kb")
    graph.add_edge("retrieve_kb", "clinical_checks")
    graph.add_edge("clinical_checks", "synthesize_response")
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

    checks_summary = ClinicalChecksSummary(
        triage_stage=final_state.get("triage_stage", "concluding"),
        detected_language_style=final_state.get("language_style", lang),
        normalized_symptoms=final_state.get("normalized_symptoms", []),
        duration_days=final_state.get("duration_days"),
        reported_vitals=final_state.get("reported_vitals", {}),
        vitals_trend=final_state.get("vitals_trend", []),
        medication_alerts=final_state.get("medication_alerts", []),
        demographic_filters=final_state.get("demographic_filters", []),
        checks_performed=final_state.get("checks_performed", []),
        follow_up_questions=final_state.get("follow_up_questions", []),
    )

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
        clinical_checks=checks_summary,
        mode=mode,
        trace=trace_summary,
    )
