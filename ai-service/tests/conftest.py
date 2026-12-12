"""Pytest fixtures for NabhaSIH AI Microservice (100% offline & deterministic)."""

from __future__ import annotations

import copy
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

AI_SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(AI_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_SERVICE_ROOT))

from app.db import set_db_override
from app.main import app
from app.observability import clear_trace_buffer


class FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = [copy.deepcopy(d) for d in docs]

    def sort(self, key_spec: list[tuple[str, int]] | str, direction: int = -1) -> "FakeCursor":
        if isinstance(key_spec, list) and key_spec:
            field, dir_val = key_spec[0]
        elif isinstance(key_spec, str):
            field, dir_val = key_spec, direction
        else:
            return self
        self._docs.sort(
            key=lambda d: str(d.get(field, "")),
            reverse=(dir_val == -1),
        )
        return self

    def limit(self, n: int) -> "FakeCursor":
        self._docs = self._docs[:n]
        return self

    def __iter__(self):
        return iter(self._docs)


def _matches(doc: dict[str, Any], query: dict[str, Any]) -> bool:
    if not query:
        return True
    if "$or" in query:
        return any(_matches(doc, sub) for sub in query["$or"])
    for k, v in query.items():
        val = doc.get(k)
        if isinstance(v, re.Pattern):
            if not isinstance(val, str) or not v.search(val):
                return False
        else:
            if val != v:
                return False
    return True


class FakeCollection:
    def __init__(self, initial: list[dict[str, Any]] | None = None) -> None:
        self.docs: list[dict[str, Any]] = list(initial or [])

    def insert_one(self, doc: dict[str, Any]) -> None:
        d = copy.deepcopy(doc)
        d.setdefault("_id", ObjectId())
        self.docs.append(d)

    def insert_many(self, docs: list[dict[str, Any]]) -> None:
        for d in docs:
            self.insert_one(d)

    def find_one(self, query: dict[str, Any]) -> dict[str, Any] | None:
        for doc in self.docs:
            if _matches(doc, query):
                return copy.deepcopy(doc)
        return None

    def find(self, query: dict[str, Any] | None = None) -> FakeCursor:
        q = query or {}
        matched = [d for d in self.docs if _matches(d, q)]
        return FakeCursor(matched)


class FakeDB:
    def __init__(self) -> None:
        self.collections: dict[str, FakeCollection] = {
            "users": FakeCollection(),
            "healthdatas": FakeCollection(),
            "prescriptions": FakeCollection(),
            "consultations": FakeCollection(),
            "onlineprescriptions": FakeCollection(),
            "appointments": FakeCollection(),
            "stocks": FakeCollection(),
            "pharmacies": FakeCollection(),
        }

    def __getitem__(self, name: str) -> FakeCollection:
        if name not in self.collections:
            self.collections[name] = FakeCollection()
        return self.collections[name]


@pytest.fixture(autouse=True)
def force_offline_local_mode(monkeypatch: pytest.MonkeyPatch):
    """Ensure every pytest runs offline in deterministic local_fallback mode."""
    monkeypatch.setenv("AI_PROVIDER", "local")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("groq_api_key", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    clear_trace_buffer()
    yield
    set_db_override(None)


@pytest.fixture()
def fake_db() -> FakeDB:
    db = FakeDB()
    set_db_override(db)
    return db


@pytest.fixture()
def seeded_ids(fake_db: FakeDB) -> dict[str, str]:
    patient_id = ObjectId()
    empty_patient_id = ObjectId()
    doctor_id = ObjectId()
    appt_id = ObjectId()

    fake_db["users"].insert_many(
        [
            {
                "_id": patient_id,
                "firstName": "Gurpreet",
                "lastName": "Kaur",
                "age": 52,
                "gender": "female",
                "village": "Nabha",
                "role": "patient",
            },
            {
                "_id": empty_patient_id,
                "firstName": "Jaswinder",
                "lastName": "Singh",
                "age": 30,
                "gender": "male",
                "village": "Bhadson",
                "role": "patient",
            },
            {
                "_id": doctor_id,
                "firstName": "Dr. Simran",
                "lastName": "Gill",
                "role": "doctor",
            },
        ]
    )

    fake_db["healthdatas"].insert_one(
        {
            "_id": ObjectId(),
            "patient": patient_id,
            "heartRate": 135,
            "temperature": 102.5,
            "oxygenSaturation": 85,
            "bloodPressure": {"systolic": 162, "diastolic": 96},
            "timestamp": datetime(2026, 12, 12, 10, 30, tzinfo=timezone.utc),
        }
    )

    fake_db["prescriptions"].insert_one(
        {
            "_id": ObjectId(),
            "patient": patient_id,
            "doctor": doctor_id,
            "appointment": appt_id,
            "diagnosis": "Community acquired respiratory infection & hypertension",
            "medicines": [
                {"name": "Metformin", "dosage": "500mg", "frequency": "BD"},
                {"name": "Amoxicillin", "dosage": "250mg", "frequency": "TDS"},
            ],
            "status": "active",
            "createdAt": datetime(2026, 12, 11, 9, 0, tzinfo=timezone.utc),
        }
    )

    fake_db["consultations"].insert_one(
        {
            "_id": ObjectId(),
            "patient": patient_id,
            "doctor": doctor_id,
            "description": "High fever, productive cough, and mild breathlessness since two days",
            "createdAt": datetime(2026, 12, 12, 8, 0, tzinfo=timezone.utc),
        }
    )

    fake_db["onlineprescriptions"].insert_one(
        {
            "_id": ObjectId(),
            "patientId": patient_id,
            "doctorId": doctor_id,
            "title": "Amlodipine 5mg",
            "description": "Daily morning blood pressure tablet refill",
            "createdAt": datetime(2026, 12, 10, 8, 0, tzinfo=timezone.utc),
        }
    )

    fake_db["appointments"].insert_one(
        {
            "_id": appt_id,
            "patient": patient_id,
            "doctor": doctor_id,
            "symptoms": "Persistent fever and shortness of breath",
            "status": "scheduled",
            "date": datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc),
        }
    )

    # Seed pharmacy stock (using '1', '2' matching nabha_pharmacies.json fallback)
    fake_db["stocks"].insert_many(
        [
            {
                "pharmacy": "1",
                "medicineName": "Paracetamol 500mg",
                "category": "tablet",
                "quantity": 100,
                "unitPrice": 2.5,
                "minStockLevel": 20,
                "isAvailable": True,
            },
            {
                "pharmacy": "1",
                "medicineName": "Amoxicillin 250mg",
                "category": "capsule",
                "quantity": 50,
                "unitPrice": 8.0,
                "minStockLevel": 15,
                "isAvailable": True,
            },
            {
                "pharmacy": "1",
                "medicineName": "Aspirin 75mg",
                "category": "tablet",
                "quantity": 5,
                "unitPrice": 1.5,
                "minStockLevel": 20,
                "isAvailable": True,
            },
            {
                "pharmacy": "1",
                "medicineName": "Crocin 500mg",
                "category": "tablet",
                "quantity": 0,
                "unitPrice": 3.0,
                "minStockLevel": 10,
                "isAvailable": False,
            },
            {
                "pharmacy": "2",
                "medicineName": "Paracetamol",
                "category": "tablet",
                "quantity": 45,
                "unitPrice": 2.0,
                "minStockLevel": 10,
                "isAvailable": True,
            },
            {
                "pharmacy": "2",
                "medicineName": "Omeprazole 20mg",
                "category": "capsule",
                "quantity": 30,
                "unitPrice": 4.0,
                "minStockLevel": 10,
                "isAvailable": True,
            },
        ]
    )

    return {
        "patient_id": str(patient_id),
        "empty_patient_id": str(empty_patient_id),
        "doctor_id": str(doctor_id),
        "appointment_id": str(appt_id),
    }


@pytest.fixture()
def client(fake_db: FakeDB) -> TestClient:
    return TestClient(app)
