"""Tests for POST /triage (multilingual, MongoDB context, KB citations, red flags)."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient


def test_triage_english_with_patient_context_and_red_flag(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    resp = client.post(
        "/triage",
        json={
            "patient_id": seeded_ids["patient_id"],
            "query": "I have fever and feel short of breath",
            "language": "auto",
            "history": [],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["language"] == "en"
    assert data["mode"] == "local_fallback"
    assert data["red_flag"] is True
    assert data["urgency"] == "emergency"
    assert data["escalation"]["required"] is True
    assert data["escalation"]["emergency_number"] == "108"
    assert len(data["citations"]) >= 1
    assert data["citations"][0]["id"].startswith("KB-")

    ctx = data["patient_context_used"]
    assert ctx["has_vitals"] is True
    assert ctx["latest_vitals"]["oxygenSaturation"] == 85
    assert "Metformin 500mg" in ctx["active_medications"]
    assert ctx["recent_consultations_count"] >= 1
    assert "108" in data["response"]
    assert data["trace"]["trace_id"]
    assert len(data["trace"]["spans"]) >= 4


def test_triage_hindi_red_flag_escalation(client: TestClient) -> None:
    resp = client.post(
        "/triage",
        json={
            "patient_id": None,
            "query": "मुझे सीने में दर्द और सांस लेने में तकलीफ हो रही है",
            "language": "auto",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["language"] == "hi"
    assert data["red_flag"] is True
    assert data["urgency"] == "emergency"
    assert data["escalation"]["emergency_number"] == "108"
    assert "108" in data["response"]
    assert any(c["id"] in ("KB-RES-01", "KB-RESP-01") for c in data["citations"])


def test_triage_punjabi_red_flag_escalation(client: TestClient) -> None:
    resp = client.post(
        "/triage",
        json={
            "patient_id": None,
            "query": "ਮੇਰੀ ਛਾਤੀ ਵਿੱਚ ਦਰਦ ਅਤੇ ਸਾਹ ਲੈਣ ਵਿੱਚ ਤਕਲੀਫ਼ ਹੈ",
            "language": "auto",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["language"] == "pa"
    assert data["red_flag"] is True
    assert data["urgency"] == "emergency"
    assert "108" in data["response"]
    assert len(data["citations"]) >= 1


def test_triage_routine_guest_no_false_red_flag(client: TestClient) -> None:
    resp = client.post(
        "/triage",
        json={
            "patient_id": None,
            "query": "I have mild cold and sore throat since yesterday",
            "language": "en",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["language"] == "en"
    assert data["red_flag"] is False
    assert data["urgency"] == "routine"
    assert data["escalation"]["required"] is False
    assert data["patient_context_used"]["has_vitals"] is False
    assert len(data["citations"]) >= 1


def test_triage_empty_records_patient_graceful(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    resp = client.post(
        "/triage",
        json={
            "patient_id": seeded_ids["empty_patient_id"],
            "query": "Mild headache today",
            "language": "en",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["patient_context_used"]["has_vitals"] is False
    assert data["patient_context_used"]["active_medications"] == []
    assert data["patient_context_used"]["recent_consultations_count"] == 0


def test_triage_rejects_blank_query(client: TestClient) -> None:
    resp = client.post(
        "/triage",
        json={"patient_id": None, "query": "   ", "language": "en"},
    )
    assert resp.status_code == 422


def test_triage_cloud_provider_mock_and_fallback(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_model = MagicMock()
    fake_msg = MagicMock()
    fake_msg.content = "Mocked Groq clinical guidance citing [KB-PC-01]."
    fake_model.invoke.return_value = fake_msg

    monkeypatch.setattr(
        "app.triage_graph.build_chat_model",
        lambda **kwargs: (fake_model, "groq"),
    )
    resp = client.post(
        "/triage",
        json={"patient_id": None, "query": "Mild sore throat", "language": "en"},
    )
    assert resp.status_code == 200
    assert resp.json()["mode"] == "groq"
    assert "[KB-PC-01]" in resp.json()["response"]

    # Cloud exception falls back cleanly to local_fallback
    failing_model = MagicMock()
    failing_model.invoke.side_effect = RuntimeError("Network timeout")
    monkeypatch.setattr(
        "app.triage_graph.build_chat_model",
        lambda **kwargs: (failing_model, "groq"),
    )
    resp2 = client.post(
        "/triage",
        json={"patient_id": None, "query": "Mild sore throat", "language": "en"},
    )
    assert resp2.status_code == 200
    assert resp2.json()["mode"] == "local_fallback"


@pytest.mark.parametrize(
    "romanized_query",
    [
        "Mujhe seene mein dard aur saans lene me takleef ho rahi hai",
        "Mainu chhati vich dard te saah lain ch takleef hai",
    ],
)
def test_triage_romanized_hinglish_punjabi_red_flags(
    client: TestClient, romanized_query: str
) -> None:
    resp = client.post(
        "/triage",
        json={"patient_id": None, "query": romanized_query, "language": "auto"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["red_flag"] is True
    assert data["urgency"] == "emergency"
    assert data["escalation"]["required"] is True
    assert data["escalation"]["emergency_number"] == "108"


def test_triage_hinglish_adult_fever_avoids_pediatric_and_toxicology(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    """Regression test for 'mereko bukhar hai 2 dinn se': must detect HI, retrieve fever KB, and avoid KB-PED-01/KB-TOX-01."""
    resp = client.post(
        "/triage",
        json={
            "patient_id": seeded_ids["patient_id"],
            "query": "mereko bukhar hai 2 dinn se",
            "language": "auto",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["language"] == "hi"
    citation_ids = [c["id"] for c in data["citations"]]
    assert "KB-PED-01" not in citation_ids
    assert "KB-TOX-01" not in citation_ids
    assert any(cid in ("KB-INF-01", "KB-PC-01") for cid in citation_ids)
    assert "breastfeeding" not in data["response"].lower()

    checks = data["clinical_checks"]
    assert checks is not None
    assert checks["detected_language_style"] == "hi_roman"
    assert checks["duration_days"] == 2
    assert "fever" in checks["normalized_symptoms"]
    assert len(checks["checks_performed"]) >= 4
    assert len(checks["follow_up_questions"]) >= 1


def test_triage_text_vitals_duration_and_pediatric_explicit(client: TestClient) -> None:
    # Text-extracted 103°F fever + 4 days duration escalates even without DB vitals
    resp = client.post(
        "/triage",
        json={
            "patient_id": None,
            "query": "mereko 103 bukhar hai 4 dinn se",
            "language": "auto",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["red_flag"] is True
    assert data["urgency"] == "emergency"
    assert data["clinical_checks"]["reported_vitals"]["temperature"] == 103.0
    assert data["clinical_checks"]["duration_days"] == 4

    # Explicit child query DOES include KB-PED-01
    ped_resp = client.post(
        "/triage",
        json={
            "patient_id": None,
            "query": "My 2 month old baby has high fever and is not feeding",
            "language": "en",
        },
    )
    assert ped_resp.status_code == 200
    assert any(c["id"] == "KB-PED-01" for c in ped_resp.json()["citations"])


def test_triage_multi_turn_verify_then_conclude_kamzori(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    """Turn 1 'mereko kamzori hai' must clarify symptoms first without dumping heatstroke/trauma/snakebite; Turn 2 concludes."""
    turn1 = client.post(
        "/triage",
        json={
            "patient_id": seeded_ids["empty_patient_id"],
            "query": "mereko kamzori hai",
            "language": "auto",
            "history": [],
        },
    )
    assert turn1.status_code == 200
    d1 = turn1.json()
    assert d1["language"] == "hi"
    assert d1["clinical_checks"]["triage_stage"] == "clarifying"
    assert "weakness" in d1["clinical_checks"]["normalized_symptoms"]
    cites1 = [c["id"] for c in d1["citations"]]
    assert "KB-GEN-01" in cites1
    assert "KB-TOX-01" not in cites1
    assert "KB-TRAUMA-01" not in cites1
    assert "KB-PSYCH-01" not in cites1
    assert len(d1["clinical_checks"]["follow_up_questions"]) >= 2

    # Turn 2: user answers duration + additional symptom -> transitions to concluding
    turn2 = client.post(
        "/triage",
        json={
            "patient_id": seeded_ids["empty_patient_id"],
            "query": "3 din se hai, thoda chakkar bhi aa raha hai aur kuch nahi hua",
            "language": "auto",
            "history": [
                {"role": "user", "content": "mereko kamzori hai"},
                {"role": "assistant", "content": d1["response"]},
            ],
        },
    )
    assert turn2.status_code == 200
    d2 = turn2.json()
    assert d2["clinical_checks"]["triage_stage"] == "concluding"
    assert d2["clinical_checks"]["duration_days"] == 3
    assert "weakness" in d2["clinical_checks"]["normalized_symptoms"]
    assert "dizziness" in d2["clinical_checks"]["normalized_symptoms"]
    assert "KB-GEN-01" in [c["id"] for c in d2["citations"]]
