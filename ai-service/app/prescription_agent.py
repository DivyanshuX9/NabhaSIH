"""Prescription structured extraction & MongoDB pharmacy stock/substitute agent.

Uses LangChain `with_structured_output(ExtractedPrescriptionLLM)` and `@tool`
pharmacy-stock tools when a cloud LLM (Groq/Gemini) is configured, or a
deterministic pharmacopoeia parser + tool pipeline in `local_fallback` mode.

Strictly enforces:
- Live DB pricing and quantities only (NEVER returns hardcoded '₹50' or 'In Stock'
  for out-of-stock or missing medicines).
- `unit_price = None` and `price_display = "Unavailable"` for OOS / Not Available.
- Generic & therapeutic-class substitute lookup against live `Stock` records.
- Pharmacy metadata resolution via MongoDB `pharmacies` + `nabha_pharmacies.json`.
"""

from __future__ import annotations

import json
import re
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool

from app.config import get_settings
from app.db import fetch_all_stock, resolve_pharmacy_details
from app.llm_factory import build_chat_model
from app.models import (
    ExtractedMedicineLLM,
    ExtractedPrescriptionLLM,
    ExtractMatchRequest,
    ExtractMatchResponse,
    MatchedMedicine,
    PrescriptionSummary,
    SubstituteOption,
)
from app.observability import TraceContext

# Embedded generic-equivalence and therapeutic-class map for Indian/Nabha prescriptions
GENERIC_EQUIVALENCE_MAP: dict[str, tuple[str, str]] = {
    "crocin": ("paracetamol", "Same active ingredient (Paracetamol)"),
    "dolo": ("paracetamol", "Same active ingredient (Paracetamol)"),
    "dolo 650": ("paracetamol", "Same active ingredient (Paracetamol)"),
    "calpol": ("paracetamol", "Same active ingredient (Paracetamol)"),
    "pacimol": ("paracetamol", "Same active ingredient (Paracetamol)"),
    "augmentin": ("amoxicillin", "Contains Amoxicillin (beta-lactam antibiotic equivalent)"),
    "mox": ("amoxicillin", "Same active ingredient (Amoxicillin)"),
    "almox": ("amoxicillin", "Same active ingredient (Amoxicillin)"),
    "novamox": ("amoxicillin", "Same active ingredient (Amoxicillin)"),
    "disprin": ("aspirin", "Same active ingredient (Aspirin)"),
    "ecosprin": ("aspirin", "Same active ingredient (Aspirin)"),
    "combiflam": ("ibuprofen", "NSAID analgesic/antipyretic equivalent (Ibuprofen/Paracetamol)"),
    "brufen": ("ibuprofen", "Same active ingredient (Ibuprofen)"),
    "ibuprofen": ("paracetamol", "Alternative analgesic/antipyretic (Paracetamol)"),
    "paracetamol": ("ibuprofen", "Alternative analgesic/antipyretic (Ibuprofen)"),
    "azithral": ("azithromycin", "Same active ingredient (Azithromycin)"),
    "azee": ("azithromycin", "Same active ingredient (Azithromycin)"),
    "azithromycin": ("amoxicillin", "Alternative primary-care oral antibiotic (Amoxicillin)"),
    "pan-d": ("omeprazole", "Therapeutic PPI gastroprotective substitute (Omeprazole)"),
    "pan 40": ("omeprazole", "Therapeutic PPI gastroprotective substitute (Omeprazole)"),
    "pantocid": ("omeprazole", "Therapeutic PPI gastroprotective substitute (Omeprazole)"),
    "omez": ("omeprazole", "Same active ingredient (Omeprazole)"),
    "glycomet": ("metformin", "Same active ingredient (Metformin)"),
    "atorva": ("atorvastatin", "Same active ingredient (Atorvastatin)"),
    "losar": ("losartan", "Same active ingredient (Losartan)"),
    "benadryl": ("cough syrup", "Therapeutic antitussive/expectorant equivalent (Cough Syrup)"),
    "corex": ("cough syrup", "Therapeutic antitussive equivalent (Cough Syrup)"),
    "cholecalciferol": ("vitamin d", "Same active vitamin (Vitamin D)"),
    "shelcal": ("vitamin d", "Calcium/Vitamin D supplement equivalent"),
    "ferrous": ("iron tablets", "Same hematinic class (Iron Tablets)"),
    "fefol": ("iron tablets", "Same hematinic class (Iron Tablets)"),
    "betadine": ("antiseptic cream", "Topical antiseptic equivalent (Antiseptic Cream)"),
    "soframycin": ("antiseptic cream", "Topical antimicrobial/antiseptic equivalent"),
    "ciplox": ("eye drops", "Ophthalmic drops equivalent (Eye Drops)"),
    "human mixtard": ("insulin", "Same hormone class (Insulin)"),
    "lantus": ("insulin", "Same hormone class (Insulin)"),
}

_FORM_PREFIX_RE = re.compile(
    r"^(?:tab\.?|tablet|cap\.?|capsule|syp\.?|syrup|inj\.?|injection|drops|ointment|cream|gel)\s+",
    re.IGNORECASE,
)
_STRENGTH_RE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units|%)\b", re.IGNORECASE)
_HEADER_SKIP_RE = re.compile(
    r"^(?:rx|patient|name|age|gender|date|dr\.?|doctor|diagnosis|signature|address|phone|hospital|nabha)\b\s*[:\-]?",
    re.IGNORECASE,
)
_FREQ_MAP: list[tuple[re.Pattern[str], str, int]] = [
    (re.compile(r"\b(?:od|once\s+daily|1-0-0|0-0-1|hs|bedtime)\b", re.IGNORECASE), "Once daily", 1),
    (re.compile(r"\b(?:bd|bid|twice\s+daily|1-0-1)\b", re.IGNORECASE), "Twice daily", 2),
    (re.compile(r"\b(?:tds|tid|thrice\s+daily|three\s+times|1-1-1)\b", re.IGNORECASE), "Three times daily", 3),
    (re.compile(r"\b(?:qid|four\s+times|1-1-1-1)\b", re.IGNORECASE), "Four times daily", 4),
    (re.compile(r"\b(?:sos|as\s+needed|prn)\b", re.IGNORECASE), "As needed (SOS)", 1),
]


def _normalize_molecule(name: str) -> str:
    cleaned = _FORM_PREFIX_RE.sub("", (name or "").strip())
    cleaned = _STRENGTH_RE.sub("", cleaned)
    cleaned = re.sub(r"[^a-zA-Z0-9\s\-]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().lower()
    return cleaned


def _format_inr(amount: float | None) -> str:
    if amount is None:
        return "Unavailable"
    return f"₹{amount:.2f}"


def _classify_stock_status(item: dict[str, Any] | None) -> str:
    if not item:
        return "Not Available"
    qty = item.get("quantity", 0)
    is_avail = item.get("isAvailable", True)
    min_level = item.get("minStockLevel", 10)
    if is_avail is False or not isinstance(qty, (int, float)) or qty <= 0:
        return "Out of Stock"
    if qty <= min_level:
        return "Limited Stock"
    return "In Stock"


def _deterministic_parse_ocr(ocr_text: str) -> list[ExtractedMedicineLLM]:
    """Deterministic prescription line parser for offline / local_fallback mode."""
    # Split by newlines or semicolons
    raw_lines = [ln.strip() for ln in re.split(r"[\r\n;]+", ocr_text or "") if ln.strip()]
    results: list[ExtractedMedicineLLM] = []

    for raw in raw_lines:
        # Remove leading numbering like "1." or "1)" or "-"
        line = re.sub(r"^\s*(?:\d+[\.\)]\s*|[-•*]\s*)", "", raw).strip()
        if not line or len(line) < 3:
            continue
        if _HEADER_SKIP_RE.match(line) and not _STRENGTH_RE.search(line) and not _FORM_PREFIX_RE.match(line):
            continue

        dosage_form: str | None = None
        form_match = _FORM_PREFIX_RE.match(line)
        if form_match:
            form_tok = form_match.group(0).strip().rstrip(".").lower()
            form_aliases = {
                "tab": "tablet", "tablet": "tablet",
                "cap": "capsule", "capsule": "capsule",
                "syp": "syrup", "syrup": "syrup",
                "inj": "injection", "injection": "injection",
                "drops": "drops", "ointment": "ointment", "cream": "ointment",
            }
            dosage_form = form_aliases.get(form_tok, form_tok)

        # Extract strength
        strength_match = _STRENGTH_RE.search(line)
        strength = strength_match.group(0).strip() if strength_match else None

        # Extract frequency
        frequency: str | None = None
        daily_doses = 1
        for pat, label, count in _FREQ_MAP:
            if pat.search(line):
                frequency = label
                daily_doses = count
                break

        # Extract duration e.g. "x 5 days" or "for 7 days" or "5 days"
        duration: str | None = None
        days = 1
        dur_match = re.search(r"(?:x|for)?\s*(\d+)\s*(days?|weeks?|wks?)\b", line, re.IGNORECASE)
        if dur_match:
            num = int(dur_match.group(1))
            unit = dur_match.group(2).lower()
            duration = f"{num} {'weeks' if unit.startswith('w') else 'days'}"
            days = num * 7 if unit.startswith("w") else num

        # Extract explicit quantity e.g. "(10)" or "Qty: 10" or "10 tabs"
        quantity: int | None = None
        qty_match = (
            re.search(r"\((\d+)\)", line)
            or re.search(r"\bqty\s*[:=]?\s*(\d+)\b", line, re.IGNORECASE)
            or re.search(r"\b(\d+)\s*(?:tabs?|tablets?|caps?|capsules?|bottles?|vials?)\b", line, re.IGNORECASE)
        )
        if qty_match:
            quantity = max(1, int(qty_match.group(1)))
        elif dur_match and frequency:
            quantity = max(1, daily_doses * days)
        else:
            quantity = 1

        # Clean medicine name: take portion before frequency/duration/qty markers
        name_part = _FORM_PREFIX_RE.sub("", line)
        cut_patterns = [
            r"\b(?:od|bd|bid|tds|tid|qid|sos|prn|hs|once\s+daily|twice\s+daily|thrice\s+daily|1-0-1|1-1-1|1-0-0|0-0-1)\b",
            r"(?:x|for)\s*\d+\s*(?:days?|weeks?)",
            r"\(\d+\)",
            r"\bqty\s*[:=]?\s*\d+",
            r"\bafter\s+food\b|\bbefore\s+food\b|\bafter\s+meals\b|\bbefore\s+breakfast\b",
        ]
        cut_idx = len(name_part)
        for cp in cut_patterns:
            m = re.search(cp, name_part, re.IGNORECASE)
            if m and m.start() < cut_idx:
                cut_idx = m.start()
        med_name = re.sub(r"\s+", " ", name_part[:cut_idx]).strip(" ,.-:")
        norm_check = _normalize_molecule(med_name)
        if not norm_check or not re.search(r"[a-z]{2,}", norm_check):
            continue
        if not med_name:
            med_name = norm_check.title()

        results.append(
            ExtractedMedicineLLM(
                name=med_name,
                strength=strength,
                dosage_form=dosage_form,
                frequency=frequency,
                duration=duration,
                quantity=quantity,
                extracted_raw=raw,
            )
        )

    return results


@tool
def search_pharmacy_stock(medicine_name: str, pharmacy_id: str = "") -> str:
    """Search live MongoDB Stock records for a medicine name and optional preferred pharmacy ID."""
    target_norm = _normalize_molecule(medicine_name)
    if not target_norm or not re.search(r"[a-z]{2,}", target_norm):
        return json.dumps([], ensure_ascii=False)
    all_stock = fetch_all_stock(None)
    target_lower = (medicine_name or "").strip().lower()
    pref_pid = (pharmacy_id or "").strip()

    exact_matches: list[dict[str, Any]] = []
    norm_matches: list[dict[str, Any]] = []
    partial_matches: list[dict[str, Any]] = []

    for row in all_stock:
        db_name = str(row.get("medicineName", "")).strip()
        db_lower = db_name.lower()
        db_norm = _normalize_molecule(db_name)

        if db_lower == target_lower:
            exact_matches.append(row)
        elif target_norm and db_norm == target_norm:
            norm_matches.append(row)
        elif target_norm and len(target_norm) >= 4 and (target_norm in db_norm or db_norm in target_norm):
            partial_matches.append(row)

    candidates = exact_matches or norm_matches or partial_matches

    def _sort_key(row: dict[str, Any]) -> tuple[int, int, int, float]:
        is_pref = 0 if (pref_pid and str(row.get("pharmacy", "")).strip() == pref_pid) else 1
        status = _classify_stock_status(row)
        status_rank = {"In Stock": 0, "Limited Stock": 1, "Out of Stock": 2}.get(status, 3)
        qty = int(row.get("quantity", 0) or 0)
        price = float(row.get("unitPrice", 999999.0) or 999999.0)
        return (is_pref, status_rank, -qty, price)

    if pref_pid:
        pref_candidates = [r for r in candidates if str(r.get("pharmacy", "")).strip() == pref_pid]
        if pref_candidates:
            candidates = pref_candidates

    candidates.sort(key=_sort_key)
    return json.dumps(candidates[:5], ensure_ascii=False)


@tool
def find_pharmacy_details(pharmacy_id: str) -> str:
    """Resolve pharmacy name, address, phone, and hours from MongoDB or Nabha directory."""
    details = resolve_pharmacy_details(pharmacy_id)
    return json.dumps(details or {}, ensure_ascii=False)


@tool
def find_generic_substitutes(medicine_name: str, exclude_pharmacy_id: str = "") -> str:
    """Find available generic or therapeutic-class substitutes in live MongoDB Stock."""
    norm = _normalize_molecule(medicine_name)
    if not norm or len(norm) < 2 or not re.search(r"[a-z]{2,}", norm):
        return json.dumps([], ensure_ascii=False)
    all_stock = fetch_all_stock(None)

    mapped = GENERIC_EQUIVALENCE_MAP.get(norm)
    # Also check prefix/token keys in GENERIC_EQUIVALENCE_MAP (e.g. "dolo 650" -> "dolo")
    if mapped is None:
        for k, val in GENERIC_EQUIVALENCE_MAP.items():
            if len(k) >= 2 and (k in norm or norm in k):
                mapped = val
                break

    # Build candidate substitute target molecules + reasons
    targets: list[tuple[str, str]] = []
    if mapped:
        targets.append(mapped)
    # Reverse lookup: if user searched generic e.g. "paracetamol", also consider available brands/same molecule at other pharmacies
    for brand, (gen_name, reason) in GENERIC_EQUIVALENCE_MAP.items():
        if gen_name == norm and brand != norm:
            targets.append((brand, reason))

    # Always allow same-molecule match at another pharmacy if preferred pharmacy was OOS
    if exclude_pharmacy_id and norm:
        targets.insert(0, (norm, f"Same active ingredient ({norm.title()}) available at alternate Nabha pharmacy"))

    seen_keys: set[tuple[str, str]] = set()
    options: list[dict[str, Any]] = []

    for target_mol, reason in targets:
        if not target_mol or len(target_mol) < 2:
            continue
        for row in all_stock:
            status = _classify_stock_status(row)
            if status not in ("In Stock", "Limited Stock"):
                continue
            db_name = str(row.get("medicineName", "")).strip()
            db_norm = _normalize_molecule(db_name)
            if not db_norm or len(db_norm) < 2:
                continue
            pid = str(row.get("pharmacy", "")).strip()
            if exclude_pharmacy_id and pid == exclude_pharmacy_id and db_norm == norm:
                continue
            if target_mol in db_norm or db_norm in target_mol:
                dedup = (pid, db_name.lower())
                if dedup in seen_keys:
                    continue
                seen_keys.add(dedup)
                pharm = resolve_pharmacy_details(pid)
                pharm_name = pharm["name"] if pharm else f"Pharmacy {pid}"
                unit_price = float(row.get("unitPrice", 0.0))
                options.append(
                    {
                        "medicine_name": db_name,
                        "unit_price": unit_price,
                        "price_display": _format_inr(unit_price),
                        "quantity": int(row.get("quantity", 0)),
                        "pharmacy_id": pid,
                        "pharmacy_name": pharm_name,
                        "reason": reason,
                    }
                )

    options.sort(key=lambda o: (o["unit_price"], -o["quantity"]))
    return json.dumps(options[:4], ensure_ascii=False)


def _extract_medicines_with_llm_or_fallback(
    ocr_text: str,
    trace: TraceContext,
) -> tuple[list[ExtractedMedicineLLM], str]:
    settings = get_settings()
    model, resolved_mode = build_chat_model(
        temperature=0.0,
        callbacks=[trace.make_callback_handler()],
        settings=settings,
    )
    if model is not None:
        try:
            structured_llm = model.with_structured_output(ExtractedPrescriptionLLM)
            messages = [
                SystemMessage(
                    content=(
                        "Extract every prescribed medicine from the OCR prescription text into structured fields. "
                        "Preserve exact medicine names, strengths, dosage forms, frequency, duration, and quantities. "
                        "Do NOT invent medicines or prices."
                    )
                ),
                HumanMessage(content=f"OCR Prescription Text:\n{ocr_text}"),
            ]
            parsed = structured_llm.invoke(
                messages,
                config={"callbacks": [trace.make_callback_handler()]},
            )
            if isinstance(parsed, ExtractedPrescriptionLLM) and parsed.medicines:
                return parsed.medicines, resolved_mode
        except Exception as exc:
            trace.record_span(
                "llm_extraction_fallback",
                0.0,
                status="warning",
                metadata={"error_type": type(exc).__name__},
            )
            if not settings.ai_offline_fallback:
                raise

    return _deterministic_parse_ocr(ocr_text), "local_fallback"


def _maybe_run_cloud_agent_verification(
    extracted: list[ExtractedMedicineLLM],
    pharmacy_id: str | None,
    trace: TraceContext,
    mode: str,
) -> None:
    """When running in live cloud mode, optionally invoke tool-bound LLM for agentic lookup trace."""
    if mode not in ("groq", "gemini") or not extracted:
        return
    settings = get_settings()
    model, _ = build_chat_model(
        mode_override=mode,
        temperature=0.0,
        callbacks=[trace.make_callback_handler()],
        settings=settings,
    )
    if model is None:
        return
    try:
        tools = [search_pharmacy_stock, find_pharmacy_details, find_generic_substitutes]
        agent_llm = model.bind_tools(tools)
        med_list = ", ".join(m.name for m in extracted[:6])
        ai_msg = agent_llm.invoke(
            [
                SystemMessage(
                    content=(
                        "You are a Nabha pharmacy stock verification agent. Use the provided tools to check "
                        "live MongoDB stock for the extracted medicines and find substitutes if unavailable."
                    )
                ),
                HumanMessage(
                    content=f"Check stock for: {med_list}. Preferred pharmacy_id: {pharmacy_id or 'any'}."
                ),
            ],
            config={"callbacks": [trace.make_callback_handler()]},
        )
        tool_map = {t.name: t for t in tools}
        for tc in getattr(ai_msg, "tool_calls", []) or []:
            t_name = tc.get("name")
            t_args = tc.get("args") or {}
            if t_name in tool_map:
                tool_map[t_name].invoke(t_args, config={"callbacks": [trace.make_callback_handler()]})
    except Exception:
        # Deterministic tool pipeline below still guarantees accurate DB-grounded response
        pass


def run_extract_and_match(request: ExtractMatchRequest) -> ExtractMatchResponse:
    settings = get_settings()
    trace = TraceContext(workflow="prescription_extract_and_match", mode=settings.resolved_mode())
    cb_handler = trace.make_callback_handler()

    with trace.span("structured_extraction") as meta:
        extracted, mode = _extract_medicines_with_llm_or_fallback(request.ocr_text, trace)
        meta["extracted_count"] = len(extracted)
        meta["mode"] = mode

    if mode in ("groq", "gemini"):
        with trace.span("cloud_agent_tool_calls"):
            _maybe_run_cloud_agent_verification(extracted, request.pharmacy_id, trace, mode)

    matched_list: list[MatchedMedicine] = []
    in_stock_count = 0
    out_of_stock_count = 0
    estimated_total = 0.0

    with trace.span("stock_and_substitute_matching") as meta:
        for item in extracted:
            raw_stock_json = search_pharmacy_stock.invoke(
                {"medicine_name": item.name, "pharmacy_id": request.pharmacy_id or ""},
                config={"callbacks": [cb_handler]},
            )
            candidates: list[dict[str, Any]] = json.loads(raw_stock_json)
            top = candidates[0] if candidates else None
            availability = _classify_stock_status(top)

            if availability in ("In Stock", "Limited Stock") and top is not None:
                pid = str(top.get("pharmacy", "")).strip()
                pharm_json = find_pharmacy_details.invoke(
                    {"pharmacy_id": pid},
                    config={"callbacks": [cb_handler]},
                )
                pharm_data = json.loads(pharm_json)
                pharm_name = pharm_data.get("name") or f"Pharmacy {pid}"
                unit_price = float(top.get("unitPrice", 0.0))
                price_display = _format_inr(unit_price)
                stock_qty = int(top.get("quantity", 0))
                substitutes: list[SubstituteOption] = []
                in_stock_count += 1
                estimated_total += unit_price * max(1, item.quantity)
            else:
                pid = str(top.get("pharmacy", "")).strip() if top else None
                pharm_name = None
                if pid:
                    pharm_json = find_pharmacy_details.invoke(
                        {"pharmacy_id": pid},
                        config={"callbacks": [cb_handler]},
                    )
                    pharm_data = json.loads(pharm_json)
                    pharm_name = pharm_data.get("name") or f"Pharmacy {pid}"
                unit_price = None
                price_display = "Unavailable"
                stock_qty = 0
                out_of_stock_count += 1

                subs_json = find_generic_substitutes.invoke(
                    {
                        "medicine_name": item.name,
                        "exclude_pharmacy_id": request.pharmacy_id or (pid or ""),
                    },
                    config={"callbacks": [cb_handler]},
                )
                substitutes = [SubstituteOption(**opt) for opt in json.loads(subs_json)]

            matched_list.append(
                MatchedMedicine(
                    name=item.name,
                    extracted_raw=item.extracted_raw or item.name,
                    dosage=item.strength,
                    frequency=item.frequency,
                    duration=item.duration,
                    quantity=max(1, item.quantity),
                    availability=availability,  # type: ignore[arg-type]
                    unit_price=unit_price,
                    price_display=price_display,
                    pharmacy_id=pid,
                    pharmacy_name=pharm_name,
                    stock_quantity=stock_qty,
                    substitutes=substitutes,
                )
            )
        meta["matched_count"] = len(matched_list)

    trace_summary = trace.finish(mode=mode)
    return ExtractMatchResponse(
        medicines=matched_list,
        summary=PrescriptionSummary(
            total_extracted=len(matched_list),
            in_stock_count=in_stock_count,
            out_of_stock_count=out_of_stock_count,
            estimated_total_inr=round(estimated_total, 2),
        ),
        mode=mode,  # type: ignore[arg-type]
        trace=trace_summary,
    )
