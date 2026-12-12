import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import {
  DEFAULT_ROOT_DIR,
  FORBIDDEN_CLIENT_PATTERNS,
  REQUIRED_SPA_ROUTES,
  walkFiles,
  verifyStaticRoutesAndLinks,
  verifyDistBuild,
  resolveLiveFrontendUrl,
  verifyLiveFrontend,
} from './navigation-smoke.mjs';

const AI_SERVICE_URL = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '');
const BACKEND_URL = (process.env.BACKEND_URL || 'http://127.0.0.1:5000').replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 25000);

const RUN_SUFFIX = `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, headers: res.headers, text, json };
}

function authHeaders(token, extra = {}) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

describe('NabhaSIH Black-Box E2E Acceptance Suite', () => {
  const ctx = {
    patientA: null,
    patientB: null,
    doctorD: null,
    capturedTraceIds: [],
    tempStockIdsToDelete: [],
    stockRestores: [],
  };

  before(async () => {
    // Wait/check nothing globally so AC1 security scan runs even before network checks
  });

  after(async () => {
    for (const restore of ctx.stockRestores) {
      await apiFetch(`${BACKEND_URL}/api/stock/${restore.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quantity: restore.quantity,
          unitPrice: restore.unitPrice,
          isAvailable: restore.isAvailable,
        }),
      }).catch(() => {});
    }
    for (const stockId of ctx.tempStockIdsToDelete) {
      await apiFetch(`${BACKEND_URL}/api/stock/${stockId}`, { method: 'DELETE' }).catch(() => {});
    }
  });

  // ---------------------------------------------------------------------------
  // AC1: Security & Configuration Hygiene Scan
  // ---------------------------------------------------------------------------
  describe('AC1: Security & Environment Hygiene', () => {
    it('contains zero VITE_GEMINI_API_KEY, generativelanguage, or onrender.com matches in active source/config', () => {
      const scanTargets = [
        ...walkFiles(path.join(DEFAULT_ROOT_DIR, 'frontend', 'src')),
        path.join(DEFAULT_ROOT_DIR, 'frontend', '.env.production'),
        ...walkFiles(path.join(DEFAULT_ROOT_DIR, 'backend', 'routes')),
        path.join(DEFAULT_ROOT_DIR, 'backend', 'server.js'),
        ...walkFiles(path.join(DEFAULT_ROOT_DIR, 'backend', 'scripts')),
      ].filter((f) => fs.existsSync(f));

      assert.ok(scanTargets.length > 0, 'Expected source files to scan for AC1');

      const violations = [];
      for (const file of scanTargets) {
        const content = fs.readFileSync(file, 'utf8');
        for (const pattern of FORBIDDEN_CLIENT_PATTERNS) {
          if (pattern.regex.test(content)) {
            violations.push({
              file: path.relative(DEFAULT_ROOT_DIR, file),
              pattern: pattern.name,
            });
          }
        }
      }

      assert.equal(
        violations.length,
        0,
        `Forbidden secret/hardcoded URL references found: ${JSON.stringify(violations)}`
      );
    });

    it('keeps .env files ignored in .gitignore across backend, frontend, and ai-service', () => {
      for (const sub of ['backend', 'frontend', 'ai-service']) {
        const giPath = path.join(DEFAULT_ROOT_DIR, sub, '.gitignore');
        assert.ok(fs.existsSync(giPath), `Missing ${sub}/.gitignore`);
        const content = fs.readFileSync(giPath, 'utf8');
        assert.match(content, /(^|\r?\n)\.env(\r?\n|$)/m, `${sub}/.gitignore must ignore .env`);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Service Readiness (AI Service + Express Backend)
  // ---------------------------------------------------------------------------
  describe('Service Integration Readiness', () => {
    it('ai-service /health and Express /api/ai/health report ok with MongoDB connected', async () => {
      const aiHealth = await apiFetch(`${AI_SERVICE_URL}/health`);
      assert.equal(aiHealth.status, 200, `ai-service /health failed: ${aiHealth.text}`);
      assert.equal(aiHealth.json?.status, 'ok');
      assert.equal(aiHealth.json?.service, 'nabha-ai-service');
      assert.ok(aiHealth.json?.kb_documents > 0, 'KB documents must be loaded');
      assert.equal(aiHealth.json?.mongo_connected, true, 'ai-service must connect to MongoDB');

      const beHealth = await apiFetch(`${BACKEND_URL}/api/health`);
      assert.equal(beHealth.status, 200, `backend /api/health failed: ${beHealth.text}`);
      assert.equal(beHealth.json?.status, 'OK');

      const proxyHealth = await apiFetch(`${BACKEND_URL}/api/ai/health`);
      assert.equal(proxyHealth.status, 200, `backend /api/ai/health failed: ${proxyHealth.text}`);
      const proxyPayload = proxyHealth.json?.data ?? proxyHealth.json;
      assert.equal(proxyPayload?.status, 'ok');
    });
  });

  // ---------------------------------------------------------------------------
  // User Registration / Auth Setup & AC3: Multilingual Patient-Aware Triage
  // ---------------------------------------------------------------------------
  describe('AC3: Patient-Aware Multilingual Clinical Triage (E2E through Express)', () => {
    it('registers Patient A, Patient B, Doctor D and logs in cleanly', async () => {
      const regPatientA = await apiFetch(`${BACKEND_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: 'Aarav',
          lastName: 'Singh',
          email: `e2e.patienta.${RUN_SUFFIX}@example.com`,
          phone: `91${RUN_SUFFIX}1`,
          password: 'Password123!',
          role: 'patient',
          village: 'nabha',
          age: 52,
          gender: 'male',
        }),
      });
      assert.equal(regPatientA.status, 201, `Register Patient A failed: ${regPatientA.text}`);
      assert.ok(regPatientA.json?.token);
      assert.ok(regPatientA.json?.user?.id || regPatientA.json?.user?._id);

      const loginPatientA = await apiFetch(`${BACKEND_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact: `91${RUN_SUFFIX}1`,
          password: 'Password123!',
          role: 'patient',
        }),
      });
      assert.equal(loginPatientA.status, 200, `Login Patient A failed: ${loginPatientA.text}`);
      assert.ok(loginPatientA.json?.user?._id, 'Login response must include user._id');
      assert.ok(loginPatientA.json?.user?.id, 'Login response must include user.id');
      ctx.patientA = {
        id: String(loginPatientA.json.user.id || loginPatientA.json.user._id),
        token: loginPatientA.json.token,
      };

      const regPatientB = await apiFetch(`${BACKEND_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: 'Simran',
          lastName: 'Kaur',
          email: `e2e.patientb.${RUN_SUFFIX}@example.com`,
          phone: `92${RUN_SUFFIX}2`,
          password: 'Password123!',
          role: 'patient',
          village: 'samana',
          age: 29,
          gender: 'female',
        }),
      });
      assert.equal(regPatientB.status, 201, `Register Patient B failed: ${regPatientB.text}`);
      ctx.patientB = {
        id: String(regPatientB.json.user.id || regPatientB.json.user._id),
        token: regPatientB.json.token,
      };

      const regDoctor = await apiFetch(`${BACKEND_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: 'Rajesh',
          lastName: 'Verma',
          email: `e2e.doctor.${RUN_SUFFIX}@example.com`,
          phone: `93${RUN_SUFFIX}3`,
          password: 'Password123!',
          role: 'doctor',
          village: 'nabha',
          license: `PB-MED-${RUN_SUFFIX}`,
          specialization: 'General Medicine',
          hospital: 'Nabha Civil Hospital',
          consultationFee: 200,
          availableDays: ['Monday', 'Wednesday', 'Friday'],
        }),
      });
      assert.equal(regDoctor.status, 201, `Register Doctor D failed: ${regDoctor.text}`);
      ctx.doctorD = {
        id: String(regDoctor.json.user.id || regDoctor.json.user._id),
        token: regDoctor.json.token,
      };
    });

    it('posts critical HealthData vitals for Patient A and receives grounded EN/HI/PA triage with citations and 108 escalation', async () => {
      assert.ok(ctx.patientA, 'Patient A must be initialized');

      const postVitals = await apiFetch(`${BACKEND_URL}/api/health-data`, {
        method: 'POST',
        headers: authHeaders(ctx.patientA.token),
        body: JSON.stringify({
          patientId: ctx.patientA.id,
          heartRate: 135,
          temperature: 102.5,
          oxygenSaturation: 85,
          bloodPressure: { systolic: 160, diastolic: 95 },
        }),
      });
      assert.equal(postVitals.status, 200, `POST /api/health-data failed: ${postVitals.text}`);
      assert.equal(postVitals.json?.success, true);

      const multilingualCases = [
        {
          lang: 'en',
          query: 'I have high fever and severe chest pain with trouble breathing',
        },
        {
          lang: 'hi',
          query: 'मुझे तेज बुखार और सीने में दर्द है और सांस लेने में तकलीफ हो रही है',
        },
        {
          lang: 'pa',
          query: 'ਮੈਨੂੰ ਤੇਜ਼ ਬੁਖਾਰ ਅਤੇ ਛਾਤੀ ਵਿੱਚ ਦਰਦ ਹੈ, ਸਾਹ ਲੈਣ ਵਿੱਚ ਤਕਲੀਫ਼ ਹੈ',
        },
      ];

      for (const tc of multilingualCases) {
        const res = await apiFetch(`${BACKEND_URL}/api/ai/triage`, {
          method: 'POST',
          headers: authHeaders(ctx.patientA.token),
          body: JSON.stringify({ query: tc.query, language: 'auto', history: [] }),
        });
        assert.equal(res.status, 200, `Triage (${tc.lang}) failed: ${res.text}`);
        const payload = res.json?.data ?? res.json;

        assert.equal(payload.language, tc.lang, `Expected detected language ${tc.lang}, got ${payload.language}`);
        assert.ok(
          typeof payload.response === 'string' && payload.response.trim().length > 20,
          `Triage (${tc.lang}) response must be non-empty`
        );
        assert.ok(
          Array.isArray(payload.citations) && payload.citations.length > 0,
          `Triage (${tc.lang}) must include KB citations`
        );
        for (const c of payload.citations) {
          assert.ok(c.id && c.title, `Invalid citation shape: ${JSON.stringify(c)}`);
        }

        assert.equal(
          payload.patient_context_used?.has_vitals,
          true,
          `Triage (${tc.lang}) must reflect Patient A MongoDB HealthData vitals`
        );
        assert.equal(payload.patient_context_used?.latest_vitals?.oxygenSaturation, 85);
        assert.equal(payload.red_flag, true, `Triage (${tc.lang}) must set red_flag=true`);
        assert.equal(payload.urgency, 'emergency', `Triage (${tc.lang}) must set urgency=emergency`);
        assert.equal(payload.escalation?.required, true);
        assert.equal(payload.escalation?.emergency_number, '108');
        assert.ok(payload.trace?.trace_id, `Triage (${tc.lang}) must include trace.trace_id`);
        assert.ok(
          Array.isArray(payload.trace?.spans) && payload.trace.spans.length > 0,
          `Triage (${tc.lang}) must include trace.spans`
        );
        ctx.capturedTraceIds.push(payload.trace.trace_id);
      }
    });

    it('enforces RBAC anti-IDOR, guest isolation, invalid-token 401, and empty-query 400 on /api/ai/triage', async () => {
      // Patient B attempts to override patientId with Patient A's ID -> MUST NOT leak Patient A's vitals
      const idorAttempt = await apiFetch(`${BACKEND_URL}/api/ai/triage`, {
        method: 'POST',
        headers: authHeaders(ctx.patientB.token),
        body: JSON.stringify({
          query: 'What are my latest vitals and symptoms?',
          patientId: ctx.patientA.id,
          language: 'en',
        }),
      });
      assert.equal(idorAttempt.status, 200, `Patient B triage failed: ${idorAttempt.text}`);
      const idorPayload = idorAttempt.json?.data ?? idorAttempt.json;
      assert.equal(
        idorPayload.patient_context_used?.has_vitals,
        false,
        'RBAC violation: Patient B received Patient A vitals via patientId override'
      );

      // Guest attempts patientId override -> MUST force patient_id = null
      const guestAttempt = await apiFetch(`${BACKEND_URL}/api/ai/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: 'I have a mild headache',
          patientId: ctx.patientA.id,
          language: 'en',
        }),
      });
      assert.equal(guestAttempt.status, 200, `Guest triage failed: ${guestAttempt.text}`);
      const guestPayload = guestAttempt.json?.data ?? guestAttempt.json;
      assert.equal(
        guestPayload.patient_context_used?.has_vitals,
        false,
        'Guest request must not access patient records via patientId'
      );

      // Invalid Bearer token -> 401
      const badTokenRes = await apiFetch(`${BACKEND_URL}/api/ai/triage`, {
        method: 'POST',
        headers: authHeaders('invalid.jwt.token'),
        body: JSON.stringify({ query: 'Fever', language: 'en' }),
      });
      assert.equal(badTokenRes.status, 401, `Expected 401 for invalid token, got ${badTokenRes.status}`);

      // Empty query -> 400
      const emptyQueryRes = await apiFetch(`${BACKEND_URL}/api/ai/triage`, {
        method: 'POST',
        headers: authHeaders(ctx.patientA.token),
        body: JSON.stringify({ query: '   ', language: 'en' }),
      });
      assert.equal(emptyQueryRes.status, 400, `Expected 400 for empty query, got ${emptyQueryRes.status}`);
    });
  });

  // ---------------------------------------------------------------------------
  // AC4: Prescription OCR & Live Stock Agent (E2E through Express)
  // ---------------------------------------------------------------------------
  describe('AC4: Prescription OCR & Live Stock Matching (E2E through Express)', () => {
    it('matches in-stock medicine to live DB price/pharmacy, flags OOS/missing with null price (no ₹50/In Stock fakes), and suggests substitutes', async () => {
      assert.ok(ctx.patientA, 'Patient A must be initialized');

      // Inspect live Stock in pharmacy '1'
      const stockRes = await apiFetch(`${BACKEND_URL}/api/stock/pharmacy/1`);
      assert.equal(stockRes.status, 200, `GET /api/stock/pharmacy/1 failed: ${stockRes.text}`);
      const existingStock = stockRes.json?.data || [];

      let paracetamolItem = existingStock.find(
        (item) => /paracetamol/i.test(item.medicineName) && item.quantity > 0 && item.isAvailable !== false
      );
      if (!paracetamolItem) {
        const createPara = await apiFetch(`${BACKEND_URL}/api/stock`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pharmacy: '1',
            medicineName: 'Paracetamol 500mg',
            category: 'tablet',
            quantity: 100,
            unitPrice: 2.5,
            expiryDate: '2028-12-31',
            manufacturer: 'Sun Pharma',
          }),
        });
        assert.equal(createPara.status, 200, `Failed to seed Paracetamol stock: ${createPara.text}`);
        paracetamolItem = createPara.json?.data;
        ctx.tempStockIdsToDelete.push(paracetamolItem._id);
      }
      const expectedParaUnitPrice = Number(paracetamolItem.unitPrice);
      assert.ok(Number.isFinite(expectedParaUnitPrice) && expectedParaUnitPrice > 0);

      // Ensure an explicit Out-Of-Stock record (Atorvastatin, qty=0, isAvailable=false) in pharmacy '1'
      const existingAtorva = existingStock.find((item) => /atorvastatin/i.test(item.medicineName));
      let atorvaId = existingAtorva?._id;
      let atorvaPrice = existingAtorva?.unitPrice ?? 14.5;
      if (existingAtorva) {
        ctx.stockRestores.push({
          id: existingAtorva._id,
          quantity: existingAtorva.quantity,
          unitPrice: existingAtorva.unitPrice,
          isAvailable: existingAtorva.isAvailable ?? true,
        });
      } else {
        const createAtorva = await apiFetch(`${BACKEND_URL}/api/stock`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pharmacy: '1',
            medicineName: 'Atorvastatin',
            category: 'tablet',
            quantity: 10,
            unitPrice: 14.5,
            expiryDate: '2028-12-31',
            manufacturer: 'Cipla',
          }),
        });
        assert.equal(createAtorva.status, 200, `Failed to seed Atorvastatin stock: ${createAtorva.text}`);
        atorvaId = createAtorva.json?.data?._id;
        assert.ok(atorvaId);
        ctx.tempStockIdsToDelete.push(atorvaId);
      }

      const patchOos = await apiFetch(`${BACKEND_URL}/api/stock/${atorvaId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: 0, unitPrice: atorvaPrice, isAvailable: false }),
      });
      assert.equal(patchOos.status, 200, `Failed to set Atorvastatin OOS: ${patchOos.text}`);

      const ocrText = [
        'Rx',
        '1. Tab Paracetamol 500mg BD x 5 days (10)',
        '2. Tab Dolo 650mg SOS (10)',
        '3. Tab Atorvastatin 10mg OD (30)',
        '4. Tab Zylophantom 999mg OD (5)',
      ].join('\n');

      const extractRes = await apiFetch(`${BACKEND_URL}/api/prescriptions/extract-text`, {
        method: 'POST',
        headers: authHeaders(ctx.patientA.token),
        body: JSON.stringify({ ocrText, pharmacyId: '1' }),
      });
      assert.equal(extractRes.status, 200, `POST /api/prescriptions/extract-text failed: ${extractRes.text}`);
      assert.equal(extractRes.json?.success, true);

      const data = extractRes.json?.data;
      assert.ok(data && Array.isArray(data.medicines), 'Response must include data.medicines array');
      assert.ok(data.medicines.length >= 4, `Expected >= 4 medicines, got ${data.medicines.length}`);

      const findMed = (pattern) => data.medicines.find((m) => pattern.test(m.name || ''));

      // 1) In-stock Paracetamol -> live DB price & pharmacy
      const para = findMed(/paracetamol/i);
      assert.ok(para, `Paracetamol missing from extracted medicines: ${JSON.stringify(data.medicines)}`);
      assert.ok(
        ['In Stock', 'Limited Stock'].includes(para.availability),
        `Paracetamol should be In/Limited Stock, got ${para.availability}`
      );
      assert.equal(
        Number(para.unitPrice),
        expectedParaUnitPrice,
        `Paracetamol unitPrice (${para.unitPrice}) must match live DB (${expectedParaUnitPrice})`
      );
      assert.notEqual(para.price, '₹50', 'Paracetamol must not return fake ₹50 price');
      assert.ok(para.pharmacyName && para.pharmacyName.length > 0, 'Paracetamol must resolve pharmacyName');

      // 2) Brand Dolo 650 (not in Stock directly) -> not fake 'In Stock'/'₹50', returns Paracetamol substitute
      const dolo = findMed(/dolo/i);
      assert.ok(dolo, `Dolo 650 missing from extracted medicines: ${JSON.stringify(data.medicines)}`);
      assert.notEqual(dolo.availability, 'In Stock', 'Dolo 650 not in Stock must never claim In Stock');
      assert.equal(dolo.unitPrice, null, 'Dolo 650 not in Stock must have unitPrice === null');
      assert.notEqual(dolo.price, '₹50', 'Dolo 650 must never return fake ₹50');
      assert.ok(
        Array.isArray(dolo.substitutes) && dolo.substitutes.length > 0,
        `Dolo 650 should suggest live Paracetamol substitute, got ${JSON.stringify(dolo)}`
      );
      const paraSub = dolo.substitutes.find((s) =>
        /paracetamol/i.test(s.medicine_name || s.medicineName || s.name || '')
      );
      assert.ok(paraSub, `Expected Paracetamol in Dolo 650 substitutes: ${JSON.stringify(dolo.substitutes)}`);
      const subPrice = paraSub.unit_price ?? paraSub.unitPrice;
      assert.ok(Number.isFinite(Number(subPrice)) && Number(subPrice) > 0, 'Substitute must have live DB unit price');
      assert.ok(paraSub.pharmacy_name || paraSub.pharmacyName, 'Substitute must include pharmacy name');

      // 3) Out-of-stock Atorvastatin -> Out of Stock, unitPrice null, never ₹50 or In Stock
      const atorva = findMed(/atorvastatin/i);
      assert.ok(atorva, `Atorvastatin missing from extracted medicines: ${JSON.stringify(data.medicines)}`);
      assert.equal(atorva.availability, 'Out of Stock', `Expected Out of Stock for Atorvastatin, got ${atorva.availability}`);
      assert.equal(atorva.unitPrice, null, 'Out of Stock medicine must have unitPrice === null');
      assert.notEqual(atorva.price, '₹50', 'Out of Stock medicine must never return ₹50');

      // 4) Nonexistent Zylophantom -> Not Available, unitPrice null, never ₹50 or In Stock
      const zylo = findMed(/zylophantom/i);
      assert.ok(zylo, `Zylophantom missing from extracted medicines: ${JSON.stringify(data.medicines)}`);
      assert.equal(zylo.availability, 'Not Available', `Expected Not Available for Zylophantom, got ${zylo.availability}`);
      assert.equal(zylo.unitPrice, null, 'Missing medicine must have unitPrice === null');
      assert.notEqual(zylo.price, '₹50', 'Missing medicine must never return ₹50');

      if (data.trace?.trace_id) {
        ctx.capturedTraceIds.push(data.trace.trace_id);
      }

      // Verify doctor can create a direct prescription (201) while patient is rejected (403)
      const directRxPayload = {
        patientId: ctx.patientA.id,
        diagnosis: 'Acute Viral Fever',
        medicines: [{ name: 'Paracetamol', dosage: '500mg', quantity: 10 }],
      };
      const patientCreateRx = await apiFetch(`${BACKEND_URL}/api/prescriptions`, {
        method: 'POST',
        headers: authHeaders(ctx.patientA.token),
        body: JSON.stringify(directRxPayload),
      });
      assert.equal(patientCreateRx.status, 403, `Expected 403 for patient creating prescription, got ${patientCreateRx.status}`);

      const doctorCreateRx = await apiFetch(`${BACKEND_URL}/api/prescriptions`, {
        method: 'POST',
        headers: authHeaders(ctx.doctorD.token),
        body: JSON.stringify(directRxPayload),
      });
      assert.equal(doctorCreateRx.status, 201, `Doctor POST /api/prescriptions failed: ${doctorCreateRx.text}`);
      const directRxId = doctorCreateRx.json?.data?._id;
      assert.ok(directRxId, 'Doctor created prescription must return data._id');

      // Verify GET /api/prescriptions returns saved prescriptions for Patient A and rejects pharmacist (403)
      const listRes = await apiFetch(`${BACKEND_URL}/api/prescriptions`, {
        headers: authHeaders(ctx.patientA.token),
      });
      assert.equal(listRes.status, 200, `GET /api/prescriptions failed: ${listRes.text}`);
      assert.ok(Array.isArray(listRes.json), 'GET /api/prescriptions must return an array');
      assert.ok(
        listRes.json.some((p) => String(p._id) === String(directRxId)),
        'GET /api/prescriptions must include doctor-created prescription'
      );

      const regPharm = await apiFetch(`${BACKEND_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: 'Kiran',
          lastName: 'Pharm',
          email: `e2e.pharm.${RUN_SUFFIX}@example.com`,
          phone: `94${RUN_SUFFIX}4`,
          password: 'Password123!',
          role: 'pharmacist',
          village: 'nabha',
          selectedPharmacy: '1',
          license: `PB-PHM-${RUN_SUFFIX}`,
        }),
      });
      assert.equal(regPharm.status, 201, `Register pharmacist failed: ${regPharm.text}`);
      const pharmListRx = await apiFetch(`${BACKEND_URL}/api/prescriptions`, {
        headers: authHeaders(regPharm.json.token),
      });
      assert.equal(
        pharmListRx.status,
        403,
        `Expected 403 for pharmacist on GET /api/prescriptions, got ${pharmListRx.status}`
      );
    });
  });

  // ---------------------------------------------------------------------------
  // AC5: Doctor SOAP Brief & Observability (E2E through Express)
  // ---------------------------------------------------------------------------
  describe('AC5: Doctor Pre-Consultation SOAP Brief & Observability', () => {
    it('generates structured S/O/A/P grounded in Patient A records with trace spans', async () => {
      assert.ok(ctx.doctorD && ctx.patientA);

      const res = await apiFetch(`${BACKEND_URL}/api/ai/soap-brief`, {
        method: 'POST',
        headers: authHeaders(ctx.doctorD.token),
        body: JSON.stringify({ patientId: ctx.patientA.id }),
      });
      assert.equal(res.status, 200, `POST /api/ai/soap-brief failed: ${res.text}`);
      assert.equal(res.json?.success, true);

      const payload = res.json?.data ?? res.json;
      assert.ok(payload.soap, 'SOAP brief must include soap object');
      assert.ok(
        typeof payload.soap.subjective === 'string' && payload.soap.subjective.trim().length > 0,
        'SOAP subjective must be a non-empty string'
      );
      assert.ok(payload.soap.objective && typeof payload.soap.objective === 'object', 'SOAP objective must be an object');
      assert.equal(
        payload.soap.objective.latest_vitals?.oxygenSaturation,
        85,
        'SOAP objective must reflect Patient A latest oxygenSaturation (85)'
      );
      assert.ok(
        Array.isArray(payload.soap.objective.abnormal_flags) && payload.soap.objective.abnormal_flags.length > 0,
        'SOAP objective must include abnormal_flags for critical vitals'
      );
      assert.ok(
        typeof payload.soap.assessment === 'string' && payload.soap.assessment.trim().length > 0,
        'SOAP assessment must be a non-empty string'
      );
      assert.ok(
        Array.isArray(payload.soap.plan) && payload.soap.plan.length > 0,
        'SOAP plan must be a non-empty array'
      );
      assert.ok(
        payload.records_summary?.health_data_count >= 1,
        'records_summary.health_data_count must reflect seeded HealthData'
      );
      assert.ok(Array.isArray(payload.citations), 'SOAP brief must include citations array');
      assert.ok(payload.trace?.trace_id, 'SOAP brief must include trace.trace_id');
      assert.ok(
        Array.isArray(payload.trace?.spans) && payload.trace.spans.length > 0,
        'SOAP brief must include trace.spans'
      );
      ctx.capturedTraceIds.push(payload.trace.trace_id);
    });

    it('handles empty-records patient gracefully (200), unknown patient (404), and denies patient role (403)', async () => {
      // Patient B has 0 HealthData/Consultation/Prescription records
      const emptyRes = await apiFetch(`${BACKEND_URL}/api/ai/soap-brief`, {
        method: 'POST',
        headers: authHeaders(ctx.doctorD.token),
        body: JSON.stringify({ patientId: ctx.patientB.id }),
      });
      assert.equal(emptyRes.status, 200, `Expected 200 for empty-records patient, got ${emptyRes.status}: ${emptyRes.text}`);
      const emptyPayload = emptyRes.json?.data ?? emptyRes.json;
      assert.equal(emptyPayload.records_summary?.health_data_count, 0);

      // Nonexistent ObjectId -> 404
      const missingRes = await apiFetch(`${BACKEND_URL}/api/ai/soap-brief`, {
        method: 'POST',
        headers: authHeaders(ctx.doctorD.token),
        body: JSON.stringify({ patientId: '000000000000000000000000' }),
      });
      assert.equal(missingRes.status, 404, `Expected 404 for unknown patient, got ${missingRes.status}`);

      // Patient role attempting SOAP brief -> 403
      const forbiddenRes = await apiFetch(`${BACKEND_URL}/api/ai/soap-brief`, {
        method: 'POST',
        headers: authHeaders(ctx.patientA.token),
        body: JSON.stringify({ patientId: ctx.patientA.id }),
      });
      assert.equal(forbiddenRes.status, 403, `Expected 403 for patient role on /api/ai/soap-brief, got ${forbiddenRes.status}`);
    });

    it('exposes recorded execution traces via /observability/traces', async () => {
      const traceRes = await apiFetch(`${AI_SERVICE_URL}/observability/traces?limit=20`);
      assert.equal(traceRes.status, 200, `GET /observability/traces failed: ${traceRes.text}`);
      const traces = Array.isArray(traceRes.json) ? traceRes.json : traceRes.json?.traces || [];
      assert.ok(traces.length > 0, 'Expected observability trace buffer to contain recorded traces');
      const recordedIds = new Set(traces.map((t) => t.trace_id));
      const matched = ctx.capturedTraceIds.some((id) => recordedIds.has(id));
      assert.ok(
        matched,
        `Expected at least one captured trace_id (${ctx.capturedTraceIds.join(', ')}) in /observability/traces`
      );
    });
  });

  // ---------------------------------------------------------------------------
  // AC7: Frontend Build, Route Config & Live Traversal Smoke Check
  // ---------------------------------------------------------------------------
  describe('AC7: Frontend Traversal & Route Smoke Check', () => {
    it('verifies all SPA routes, role navigation links, and zero dead internal links', () => {
      const result = verifyStaticRoutesAndLinks(DEFAULT_ROOT_DIR);
      assert.ok(result.scannedFiles > 0);
    });

    it('verifies frontend/dist/index.html and assets exist without forbidden secrets/URLs', () => {
      const result = verifyDistBuild(DEFAULT_ROOT_DIR);
      assert.ok(result.assetCount > 0);
    });

    it('loads all 12 SPA routes and static assets cleanly from live Vite preview/dev server', async () => {
      const frontendUrl = await resolveLiveFrontendUrl();
      assert.ok(
        frontendUrl,
        'Live frontend server not reachable at FRONTEND_URL, http://127.0.0.1:4173, or http://127.0.0.1:5173.'
      );
      const result = await verifyLiveFrontend(frontendUrl, BACKEND_URL);
      assert.equal(result.routesChecked, REQUIRED_SPA_ROUTES.length);
    });
  });
});
