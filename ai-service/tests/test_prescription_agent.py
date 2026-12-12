"""Tests for POST /prescription/extract-and-match (live stock, substitutes, no fake placeholders)."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app.models import ExtractedMedicineLLM, ExtractedPrescriptionLLM


def test_prescription_extract_and_match_live_stock_and_substitutes(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    ocr_text = (
        "Rx\n"
        "1. Tab Paracetamol 500mg BD x 5 days (10)\n"
        "2. Tab Aspirin 75mg OD x 10 days (10)\n"
        "3. Tab Crocin 500mg SOS (6)\n"
        "4. Tab Augmentin 625mg BD x 5 days (10)\n"
    )
    resp = client.post(
        "/prescription/extract-and-match",
        json={
            "ocr_text": ocr_text,
            "patient_id": seeded_ids["patient_id"],
            "pharmacy_id": "1",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["mode"] == "local_fallback"
    meds = {m["name"]: m for m in data["medicines"]}
    assert len(meds) == 4

    # 1. In Stock item -> real DB price & Nabha static directory pharmacy resolution
    pcm = next(v for k, v in meds.items() if "Paracetamol" in k)
    assert pcm["availability"] == "In Stock"
    assert pcm["unit_price"] == 2.5
    assert pcm["price_display"] == "₹2.50"
    assert pcm["pharmacy_id"] == "1"
    assert pcm["pharmacy_name"] == "King Pharmacy"
    assert pcm["stock_quantity"] == 100
    assert pcm["quantity"] == 10

    # 2. Limited Stock item (qty 5 <= minStockLevel 20)
    asp = next(v for k, v in meds.items() if "Aspirin" in k)
    assert asp["availability"] == "Limited Stock"
    assert asp["unit_price"] == 1.5
    assert asp["price_display"] == "₹1.50"

    # 3. Out of Stock item -> NEVER '₹50' or 'In Stock', suggests Paracetamol substitute
    crocin = next(v for k, v in meds.items() if "Crocin" in k)
    assert crocin["availability"] == "Out of Stock"
    assert crocin["unit_price"] is None
    assert crocin["price_display"] == "Unavailable"
    assert crocin["price_display"] != "₹50"
    assert len(crocin["substitutes"]) >= 1
    assert any("Paracetamol" in s["medicine_name"] for s in crocin["substitutes"])

    # 4. Missing / Not Available item -> NEVER '₹50' or 'In Stock', suggests Amoxicillin
    aug = next(v for k, v in meds.items() if "Augmentin" in k)
    assert aug["availability"] == "Not Available"
    assert aug["unit_price"] is None
    assert aug["price_display"] == "Unavailable"
    assert aug["price_display"] != "₹50"
    assert len(aug["substitutes"]) >= 1
    assert any("Amoxicillin" in s["medicine_name"] for s in aug["substitutes"])

    summary = data["summary"]
    assert summary["total_extracted"] == 4
    assert summary["in_stock_count"] == 2
    assert summary["out_of_stock_count"] == 2
    assert summary["estimated_total_inr"] == 40.0  # (10 * 2.5) + (10 * 1.5)


def test_prescription_structured_output_with_mocked_cloud_llm(
    client: TestClient, seeded_ids: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    structured_runner = MagicMock()
    structured_runner.invoke.return_value = ExtractedPrescriptionLLM(
        medicines=[
            ExtractedMedicineLLM(
                name="Omeprazole 20mg",
                strength="20mg",
                dosage_form="capsule",
                frequency="Once daily",
                duration="7 days",
                quantity=7,
                extracted_raw="Cap Omez 20mg OD x 7 days",
            )
        ]
    )
    fake_model = MagicMock()
    fake_model.with_structured_output.return_value = structured_runner
    fake_bound = MagicMock()
    fake_bound.invoke.return_value = MagicMock(tool_calls=[])
    fake_model.bind_tools.return_value = fake_bound

    monkeypatch.setattr(
        "app.prescription_agent.build_chat_model",
        lambda **kwargs: (fake_model, "groq"),
    )

    resp = client.post(
        "/prescription/extract-and-match",
        json={"ocr_text": "Cap Omez 20mg OD x 7 days"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["mode"] == "groq"
    assert data["medicines"][0]["name"] == "Omeprazole 20mg"
    assert data["medicines"][0]["availability"] == "In Stock"
    assert data["medicines"][0]["pharmacy_name"] == "King Medicos"
    assert data["medicines"][0]["unit_price"] == 4.0


def test_prescription_noise_and_bare_strength_returns_empty_medicines(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    """BUG-01 regression: garbage punctuation and bare strength must not yield false medicines or substitutes."""
    resp = client.post(
        "/prescription/extract-and-match",
        json={
            "ocr_text": "--- !!! ??? @@@\nTab 500mg",
            "patient_id": seeded_ids["patient_id"],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["medicines"] == []
    assert data["summary"]["total_extracted"] == 0
    assert data["summary"]["estimated_total_inr"] == 0.0
