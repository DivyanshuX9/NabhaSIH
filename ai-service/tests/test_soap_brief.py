"""Tests for POST /soap-brief (validation, empty records, full synthesis)."""

from __future__ import annotations

from bson import ObjectId
from fastapi.testclient import TestClient


def test_soap_brief_full_patient_records(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    resp = client.post(
        "/soap-brief",
        json={
            "patient_id": seeded_ids["patient_id"],
            "appointment_id": seeded_ids["appointment_id"],
            "doctor_id": seeded_ids["doctor_id"],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["patient"]["name"] == "Gurpreet Kaur"
    assert data["urgency"] == "emergency"
    assert data["mode"] == "local_fallback"

    soap = data["soap"]
    assert "fever" in soap["subjective"].lower()
    obj = soap["objective"]
    assert obj["latest_vitals"]["oxygenSaturation"] == 85
    assert any("LOW_OXYGEN" in flag for flag in obj["abnormal_flags"])
    assert any("HIGH_TEMPERATURE" in flag for flag in obj["abnormal_flags"])
    assert "Metformin 500mg" in obj["active_medications"]
    assert "Amlodipine 5mg" in obj["active_medications"]
    assert len(soap["assessment"]) > 10
    assert len(soap["plan"]) >= 2
    assert len(data["citations"]) >= 1
    assert data["records_summary"]["health_data_count"] == 1
    assert data["records_summary"]["prescriptions_count"] == 1
    assert data["records_summary"]["consultations_count"] == 1
    assert data["records_summary"]["online_prescriptions_count"] == 1


def test_soap_brief_empty_records_returns_200_gracefully(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    resp = client.post(
        "/soap-brief",
        json={"patient_id": seeded_ids["empty_patient_id"]},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["patient"]["name"] == "Jaswinder Singh"
    assert "No records on file" in data["soap"]["subjective"]
    assert "No records on file" in data["soap"]["objective"]["summary"]
    assert data["urgency"] == "routine"
    assert data["records_summary"]["health_data_count"] == 0


def test_soap_brief_invalid_object_id_returns_400(client: TestClient) -> None:
    resp = client.post("/soap-brief", json={"patient_id": "not-an-object-id"})
    assert resp.status_code == 400


def test_soap_brief_missing_patient_returns_404(client: TestClient) -> None:
    missing_id = str(ObjectId())
    resp = client.post("/soap-brief", json={"patient_id": missing_id})
    assert resp.status_code == 404


def test_soap_brief_ignores_mismatched_patient_appointment_id(
    client: TestClient, seeded_ids: dict[str, str]
) -> None:
    """Cross-patient appointment_id must not leak symptoms into another patient's SOAP brief."""
    resp = client.post(
        "/soap-brief",
        json={
            "patient_id": seeded_ids["empty_patient_id"],
            "appointment_id": seeded_ids["appointment_id"],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["patient"]["name"] == "Jaswinder Singh"
    assert "No records on file" in data["soap"]["subjective"]
    assert "Persistent fever and shortness of breath" not in data["soap"]["subjective"]
