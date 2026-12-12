"""MongoDB access layer for NabhaSIH AI Microservice.

Connects lazily using PyMongo with short timeouts so local fallback and tests
never hang if MongoDB is temporarily offline. Supports injecting an external
PyMongo/mongomock-compatible Database object for isolated unit testing.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from typing import Any

from bson import ObjectId
from pymongo import DESCENDING, MongoClient
from pymongo.database import Database
from pymongo.errors import PyMongoError

from app.config import DATA_DIR, get_settings

_CLIENT_CACHE: dict[str, MongoClient] = {}
_TEST_DB_OVERRIDE: Database | None = None


def set_db_override(db: Database | None) -> None:
    """Allow tests to inject an isolated mock/in-memory DB."""
    global _TEST_DB_OVERRIDE
    _TEST_DB_OVERRIDE = db


def get_database() -> Database | None:
    if _TEST_DB_OVERRIDE is not None:
        return _TEST_DB_OVERRIDE
    settings = get_settings()
    uri = settings.mongodb_uri
    client = _CLIENT_CACHE.get(uri)
    if client is None:
        client = MongoClient(
            uri,
            serverSelectionTimeoutMS=1500,
            connectTimeoutMS=1500,
            socketTimeoutMS=3000,
        )
        _CLIENT_CACHE[uri] = client
    try:
        db = client.get_default_database()
    except Exception:
        db = client["nabha-health"]
    return db


def check_mongo_connected() -> bool:
    if _TEST_DB_OVERRIDE is not None:
        return True
    db = get_database()
    if db is None:
        return False
    try:
        db.client.admin.command("ping")
        return True
    except Exception:
        return False


def is_valid_object_id(value: str | None) -> bool:
    if not value or not isinstance(value, str):
        return False
    return ObjectId.is_valid(value.strip())


def to_object_id(value: str | None) -> ObjectId | None:
    if not is_valid_object_id(value):
        return None
    return ObjectId(value.strip())


@lru_cache(maxsize=1)
def load_static_pharmacies() -> dict[str, dict[str, Any]]:
    path = DATA_DIR / "nabha_pharmacies.json"
    with path.open("r", encoding="utf-8") as f:
        items = json.load(f)
    return {str(item["_id"]): item for item in items}


def _serialize_doc(doc: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in doc.items():
        if isinstance(v, ObjectId):
            out[k] = str(v)
        elif hasattr(v, "isoformat"):
            out[k] = v.isoformat()
        elif isinstance(v, dict):
            out[k] = _serialize_doc(v)
        elif isinstance(v, list):
            out[k] = [
                _serialize_doc(item) if isinstance(item, dict) else (str(item) if isinstance(item, ObjectId) else item)
                for item in v
            ]
        else:
            out[k] = v
    return out


def fetch_patient_bundle(
    patient_id: str | None,
    *,
    health_limit: int = 5,
    rx_limit: int = 5,
    consult_limit: int = 5,
    appointment_id: str | None = None,
) -> dict[str, Any]:
    """Retrieve patient profile and clinical records across Nabha collections.

    Schema field-name mapping:
    - HealthData, Prescription, Consultation, Appointment use `patient`
    - OnlinePrescription uses `patientId`
    """
    empty: dict[str, Any] = {
        "patient": None,
        "health_data": [],
        "prescriptions": [],
        "consultations": [],
        "online_prescriptions": [],
        "appointments": [],
        "target_appointment": None,
    }
    oid = to_object_id(patient_id)
    if oid is None:
        return empty

    db = get_database()
    if db is None:
        return empty

    try:
        user_doc = db["users"].find_one({"_id": oid})
        if user_doc is None:
            return empty

        health_docs = list(
            db["healthdatas"].find({"patient": oid}).sort([("timestamp", DESCENDING), ("createdAt", DESCENDING)]).limit(health_limit)
        )
        rx_docs = list(
            db["prescriptions"].find({"patient": oid}).sort([("createdAt", DESCENDING)]).limit(rx_limit)
        )
        consult_docs = list(
            db["consultations"].find({"patient": oid}).sort([("createdAt", DESCENDING)]).limit(consult_limit)
        )
        online_rx_docs = list(
            db["onlineprescriptions"].find({"patientId": oid}).sort([("createdAt", DESCENDING)]).limit(rx_limit)
        )
        appt_docs = list(
            db["appointments"].find({"patient": oid}).sort([("date", DESCENDING), ("createdAt", DESCENDING)]).limit(5)
        )

        target_appt = None
        if appointment_id and is_valid_object_id(appointment_id):
            found_appt = db["appointments"].find_one(
                {"_id": to_object_id(appointment_id), "patient": oid}
            )
            if found_appt:
                target_appt = _serialize_doc(found_appt)

        return {
            "patient": _serialize_doc(user_doc),
            "health_data": [_serialize_doc(d) for d in health_docs],
            "prescriptions": [_serialize_doc(d) for d in rx_docs],
            "consultations": [_serialize_doc(d) for d in consult_docs],
            "online_prescriptions": [_serialize_doc(d) for d in online_rx_docs],
            "appointments": [_serialize_doc(d) for d in appt_docs],
            "target_appointment": target_appt,
        }
    except PyMongoError:
        return empty


def fetch_all_stock(pharmacy_id: str | None = None) -> list[dict[str, Any]]:
    """Fetch Stock documents from MongoDB, optionally filtered by pharmacy."""
    db = get_database()
    if db is None:
        return []
    try:
        query: dict[str, Any] = {}
        if pharmacy_id:
            query["pharmacy"] = str(pharmacy_id).strip()
        docs = list(db["stocks"].find(query))
        return [_serialize_doc(d) for d in docs]
    except PyMongoError:
        return []


def resolve_pharmacy_details(pharmacy_id: str | None) -> dict[str, Any] | None:
    """Resolve pharmacy metadata from MongoDB `pharmacies` or static `nabha_pharmacies.json`."""
    if not pharmacy_id:
        return None
    pid = str(pharmacy_id).strip()
    db = get_database()
    if db is not None:
        try:
            # Try ObjectId match first
            if is_valid_object_id(pid):
                doc = db["pharmacies"].find_one({"_id": to_object_id(pid)})
                if doc:
                    return _serialize_doc(doc)
            # Try string _id or name match
            doc = db["pharmacies"].find_one(
                {"$or": [{"_id": pid}, {"name": re.compile(f"^{re.escape(pid)}$", re.IGNORECASE)}]}
            )
            if doc:
                return _serialize_doc(doc)
        except PyMongoError:
            pass

    static_map = load_static_pharmacies()
    if pid in static_map:
        return dict(static_map[pid])
    for item in static_map.values():
        if item["name"].lower() == pid.lower():
            return dict(item)
    return None
