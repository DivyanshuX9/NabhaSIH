# Nabha Health — Rural Telemedicine & LangChain Clinical RAG Platform

A low-bandwidth-first rural healthcare platform for Nabha, Punjab, powered by **LangChain**, **Groq LLMs**, **Cloudflare Workers + Vectorize**, **Node.js/Express**, and **React (Vite)**.

- **Repository:** https://github.com/DivyanshuX9/NabhaSIH_
- **Live Frontend (Render):** https://nabha-sih-frontend.onrender.com
- **Live Guest Showcase Login:** https://nabha-sih-frontend.onrender.com/login
- **Live Backend API (Render):** https://nabha-sih-backend.onrender.com
- **Live AI Clinical Worker (Cloudflare):** https://nabha-ai-worker.divyanshu88999.workers.dev

---

## Core Architecture

```
React + Vite Frontend (Render Static Site, EN / HI / PA + Inline SVGs)
        │  REST + Socket.IO
        ▼
Express Backend API (Render Web Service)
   ├─ Patient Context & RBAC (Vitals, Prescriptions, Consultations, Stock)
   ├─ Critical Red-Flag Forwarding -> Doctor Real-Time Alerts
   ├─ Resilient Showcase Store Fallback (works with or without live MongoDB)
   └─ Proxies /api/ai/* and /api/prescriptions/extract-text
        │  HTTPS JSON
        ▼
Cloudflare Worker (cf-ai-worker)
   ├─ @langchain/core + @langchain/groq (openai/gpt-oss-120b / openai/gpt-oss-20b)
   ├─ Cloudflare Workers AI (@cf/baai/bge-m3 1024-dim embeddings)
   └─ Cloudflare Vectorize (nabha-clinical-kb: 81 clinical vectors)
```

---

## AI & Clinical RAG Capabilities

- **Zero Local ML Footprint:** 100% cloud inference and hosted vector search—runs on lightweight machines with no local `torch`, `transformers`, or Ollama runtime required.
- **Clinical Vector Knowledge Base (`nabha-clinical-kb` on Cloudflare Vectorize):**
  - **21 Curated Primary-Care & First-Aid Protocols** aligned with WHO IMNCI & ICMR guidelines (cardiac chest pain, respiratory distress, fever, pediatric danger signs, heatstroke, snakebite/poisoning, trauma/bleeding, maternal danger signs, TB screening, mental health crisis, medication safety).
  - **60 NIH MedQuAD Q&A Entries** (`ai-service/app/data/medquad_primary_care.json`) providing open-source NIH clinical condition & first-aid grounding.
- **Multi-Turn Clinical Verification (`clarifying` -> `concluding`):** Probes duration, severity, and accompanying red-flag symptoms before finalizing guidance, rather than guessing after a single vague message.
- **Multilingual & Hinglish Support:** Normalizes Romanized Hindi/Punjabi queries (e.g., `mereko bukhar hai 2 dinn se`) and responds across **English**, **Hindi (`हिंदी`)**, and **Punjabi (`ਪੰਜਾਬੀ`)**, alongside full 3-language pharmacy, cart, and prescription-upload translations.
- **Patient-Context Grounding & Doctor Escalation:** Automatically attaches recent vitals, active medications, and consultation history to triage prompts; emergency/urgent red-flag triage creates and broadcasts an active alert directly to the Doctor Dashboard (`GET /api/health-data/alerts/doctor`).
- **Clinician SOAP Briefs & Stock-Aware OCR Matching:** Generates structured Subjective/Objective/Assessment/Plan briefs (`POST /api/ai/soap-brief`) and matches uploaded prescriptions against live Nabha pharmacy inventory (`POST /api/prescriptions/extract-text`).
- **RAG Evaluation Endpoint:** Exposes KB composition and offline benchmark summary at `GET /api/ai/eval-summary`.

---

## 1-Click Guest Showcase

Visit https://nabha-sih-frontend.onrender.com/login to launch pre-seeded clinical workflows with one click:

| Role | Demo Account | Highlighted Capabilities |
|---|---|---|
| **Patient** | `Harpreet Singh` | View seeded vitals, active prescriptions (`Metformin`, `Losartan`, `Paracetamol`), ask AI triage questions grounded in health records, trigger 108 / doctor alert escalation |
| **Doctor** | `Dr. Gurpreet Kaur` | Receive forwarded critical AI triage alerts, inspect RAG eval metrics, generate AI SOAP briefs for scheduled patients |
| **Pharmacist** | `Rajinder Kumar` (`King Pharmacy`) | Manage bilingual pharmacy inventory, inspect low-stock alerts, process orders and prescription stock matches |

---

## Project Structure

```
NabhaSIH_/
├── frontend/          # React 18 + Vite + Tailwind + i18next (EN/HI/PA)
├── backend/           # Express API, Socket.IO alerts, Mongoose + showcaseStore fallback
├── cf-ai-worker/      # TypeScript Cloudflare Worker (@langchain/groq + Workers AI + Vectorize)
├── ai-service/        # FastAPI + LangGraph AI service, RAG benchmarks & Vectorize ingestion
└── README.md
```

---

## Local Development & Verification

### 1. Backend (`backend/`)

```bash
cd backend
npm install
npm run dev          # http://localhost:5000
node --test tests/*.test.js
```

Configure `backend/.env`:
```env
PORT=5000
MONGODB_URI=mongodb://localhost:27017/nabha-health
JWT_SECRET=your-secret-key
AI_SERVICE_URL=http://127.0.0.1:8001
FRONTEND_URL=http://localhost:5173
```

### 2. Frontend (`frontend/`)

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
npm run lint
npm run build
```

Configure `frontend/.env`:
```env
VITE_API_URL=http://localhost:5000/api
```

### 3. Cloudflare AI Worker (`cf-ai-worker/`)

```bash
cd cf-ai-worker
npm install
npm run check
npx wrangler deploy
```

### 4. Python AI Service & RAG Evals (`ai-service/`)

```bash
cd ai-service
pip install -r requirements.txt
uvicorn app.main:app --port 8001
pytest tests/ -v
python eval/run_eval.py
```

---

## Key API Endpoints

- **Auth & Showcase:** `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/guest-login`, `GET /api/auth/me`
- **Clinical AI & Evals:** `GET /api/ai/health`, `POST /api/ai/triage`, `POST /api/ai/soap-brief`, `GET /api/ai/eval-summary`
- **Vitals & Alerts:** `POST /api/health-data`, `GET /api/health-data/:patientId`, `GET /api/health-data/alerts/doctor`, `PUT /api/health-data/alerts/:alertId/acknowledge`
- **Prescriptions & Pharmacy:** `GET /api/prescriptions`, `POST /api/prescriptions/extract-text`, `GET /api/pharmacies`, `GET /api/stock/pharmacy/:pharmacyId`, `GET /api/orders`
- **Appointments & Consultations:** `GET /api/appointments`, `GET /api/appointments/doctors`, `GET /api/appointments/queue`, `GET /api/consultations`, `GET /api/consultations/doctor`

---

## License

This project is licensed under the ISC License. See https://github.com/DivyanshuX9/NabhaSIH_ for source code and deployments.
