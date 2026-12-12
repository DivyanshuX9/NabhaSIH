"""Ingest curated primary-care KB + open-source NIH MedQuAD data into Cloudflare Vectorize.

Usage:
    python scripts/ingest_cloudflare_kb.py
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path
from typing import Any

import httpx

AI_SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(AI_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_SERVICE_ROOT))

from app.cloudflare_vectorize import embed_texts, ensure_vectorize_index, upsert_vectors  # noqa: E402
from app.config import DATA_DIR, get_settings  # noqa: E402

_HF_MEDQUAD_SEARCH = "https://datasets-server.huggingface.co/search"
_PRIMARY_CARE_TOPICS: list[tuple[str, str]] = [
    ("malaria", "infectious_disease"),
    ("dengue", "infectious_disease"),
    ("typhoid", "infectious_disease"),
    ("fever", "primary_care"),
    ("diabetes", "endocrine"),
    ("hypertension", "cardiopulmonary"),
    ("anemia", "primary_care"),
    ("asthma", "respiratory"),
    ("tuberculosis", "respiratory"),
    ("dehydration", "gastrointestinal"),
    ("diarrhea", "gastrointestinal"),
    ("urinary tract infection", "urology"),
    ("headache", "neurology"),
    ("stroke", "neurology"),
    ("chest pain", "cardiopulmonary"),
]


def fetch_medquad_primary_care(*, per_topic: int = 5, max_total: int = 60) -> list[dict[str, Any]]:
    """Fetch open-source NIH MedQuAD primary-care QA rows via HuggingFace Datasets API."""
    docs: list[dict[str, Any]] = []
    seen_q: set[str] = set()

    for topic, category in _PRIMARY_CARE_TOPICS:
        if len(docs) >= max_total:
            break
        try:
            resp = httpx.get(
                _HF_MEDQUAD_SEARCH,
                params={
                    "dataset": "keivalya/MedQuad-MedicalQnADataset",
                    "config": "default",
                    "split": "train",
                    "query": topic,
                    "length": per_topic,
                },
                timeout=15.0,
            )
            if resp.status_code != 200:
                continue
            for item in resp.json().get("rows") or []:
                row = item.get("row") or {}
                q = str(row.get("Question") or "").strip()
                a = str(row.get("Answer") or "").strip()
                if not q or not a or len(a) < 40:
                    continue
                q_norm = q.lower()
                if q_norm in seen_q:
                    continue
                seen_q.add(q_norm)
                short_hash = hashlib.sha1(q_norm.encode("utf-8")).hexdigest()[:6].upper()
                clipped_ans = a[:900].rsplit(" ", 1)[0] + ("..." if len(a) > 900 else "")
                docs.append(
                    {
                        "id": f"MEDQUAD-{short_hash}",
                        "title": q.rstrip("?").strip()[:120],
                        "category": category,
                        "source": "medquad_nih",
                        "age_group": "all",
                        "sex_specific": "all",
                        "urgency_level": "routine",
                        "keywords": [topic, str(row.get("qtype") or "").strip()],
                        "red_flags": [],
                        "summary": clipped_ans,
                        "clinical_guidance": clipped_ans,
                        "home_care_advice": "",
                        "escalation_criteria": "Consult a licensed doctor or call 108 if symptoms worsen.",
                        "multilingual_notes": {},
                    }
                )
                if len(docs) >= max_total:
                    break
        except Exception as exc:
            print(f"Skipping MedQuAD topic '{topic}': {type(exc).__name__}")
            continue

    return docs


def main() -> int:
    cfg = get_settings()
    if not cfg.cloudflare_configured:
        print("ERROR: Cloudflare credentials not found in env (.env).", file=sys.stderr)
        return 1

    curated_path = DATA_DIR / "clinical_triage_kb.json"
    with curated_path.open("r", encoding="utf-8") as f:
        curated_docs: list[dict[str, Any]] = json.load(f)

    print(f"Loaded {len(curated_docs)} curated clinical KB documents.")
    medquad_docs = fetch_medquad_primary_care(per_topic=5, max_total=60)
    print(f"Fetched {len(medquad_docs)} open-source NIH MedQuAD primary-care documents.")

    if medquad_docs:
        out_path = DATA_DIR / "medquad_primary_care.json"
        with out_path.open("w", encoding="utf-8") as f:
            json.dump(medquad_docs, f, indent=2, ensure_ascii=False)
        print(f"Saved local snapshot: {out_path}")

    all_docs = []
    for d in curated_docs:
        d_copy = dict(d)
        d_copy.setdefault("source", "curated_icmr_who")
        all_docs.append(d_copy)
    all_docs.extend(medquad_docs)

    print(f"Ensuring Cloudflare Vectorize index '{cfg.cloudflare_vectorize_index}' (1024-dim cosine)...")
    ensure_vectorize_index(dimensions=1024, metric="cosine", settings=cfg)

    batch_size = 20
    total_upserted = 0
    for i in range(0, len(all_docs), batch_size):
        batch = all_docs[i : i + batch_size]
        texts = [
            f"{d.get('title', '')}. {d.get('summary', '')} {d.get('clinical_guidance', '')} {' '.join(d.get('keywords', []))}".strip()
            for d in batch
        ]
        vectors = embed_texts(texts, settings=cfg, timeout_s=25.0)
        records = []
        for doc, vec in zip(batch, vectors):
            records.append(
                {
                    "id": str(doc["id"]),
                    "values": vec,
                    "metadata": {
                        "id": str(doc["id"]),
                        "title": str(doc.get("title", ""))[:160],
                        "category": str(doc.get("category", "primary_care")),
                        "source": str(doc.get("source", "curated_icmr_who")),
                        "age_group": str(doc.get("age_group", "all")),
                        "sex_specific": str(doc.get("sex_specific", "all")),
                        "urgency_level": str(doc.get("urgency_level", "routine")),
                    },
                }
            )
        upsert_vectors(records, settings=cfg, timeout_s=25.0)
        total_upserted += len(records)
        print(f"Upserted batch {i // batch_size + 1}: {total_upserted}/{len(all_docs)} vectors")

    print(f"DONE: {total_upserted} vectors indexed in Cloudflare Vectorize '{cfg.cloudflare_vectorize_index}'.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
