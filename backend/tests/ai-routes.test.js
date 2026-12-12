const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { app } = require('../server');
const User = require('../models/User');
const {
  ensureDbConnected,
  startExpressTestServer,
  startMockServer,
  closeServer,
  createTestUser
} = require('./testHelpers');

describe('AI Proxy Routes (/api/ai/*)', () => {
  let apiServer;
  let apiBaseUrl;
  let mockAiServer;
  let mockAiBaseUrl;
  let lastAiPayload = null;
  let nextAiResponse = null;

  const createdUserIds = [];
  let patientA;
  let patientB;
  let doctorUser;
  let adminUser;
  const originalAiUrl = process.env.AI_SERVICE_URL;

  before(async () => {
    await ensureDbConnected();
    const started = await startExpressTestServer(app);
    apiServer = started.server;
    apiBaseUrl = started.baseUrl;

    const mockStarted = await startMockServer((req, res, body) => {
      lastAiPayload = { method: req.method, url: req.url, body };
      if (nextAiResponse) {
        const { status, payload } = nextAiResponse;
        nextAiResponse = null;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(payload));
      }
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          status: 'ok',
          service: 'nabha-ai-service',
          mode: 'local_fallback',
          kb_documents: 18,
          mongo_connected: true
        }));
      }
      if (req.method === 'POST' && req.url === '/triage') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          response: 'Stay hydrated and consult a clinician.',
          language: 'en',
          urgency: 'routine',
          red_flag: false,
          red_flag_reasons: [],
          escalation: { required: false, action: null, emergency_number: '108' },
          citations: [{ id: 'KB-01', title: 'Fever Triage', category: 'general', score: 0.9 }],
          patient_context_used: { has_vitals: false, active_medications: [], recent_consultations_count: 0 },
          mode: 'local_fallback',
          trace: { trace_id: 'mock-trace-1', latency_ms: 10.5, spans: [] }
        }));
      }
      if (req.method === 'GET' && req.url === '/eval/summary') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          mode: 'groq',
          vector_store: 'cloudflare_vectorize',
          knowledge_base: { total_documents: 81, curated_icmr_who: 21, medquad_nih: 60 },
          eval_report: { metrics: { red_flag_recall: 1.0 } }
        }));
      }
      if (req.method === 'POST' && req.url === '/soap-brief') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          patient: { id: body.patient_id, name: 'Test Patient' },
          soap: {
            subjective: 'Fever for 2 days',
            objective: { summary: 'No abnormal vitals', latest_vitals: null, abnormal_flags: [], active_medications: [] },
            assessment: 'Viral fever suspected',
            plan: ['Paracetamol as needed', 'Hydration']
          },
          urgency: 'routine',
          citations: [],
          records_summary: { health_data_count: 0, prescriptions_count: 0, consultations_count: 0 },
          mode: 'local_fallback',
          trace: { trace_id: 'mock-soap-1', latency_ms: 12.1, spans: [] }
        }));
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Not found' }));
    });
    mockAiServer = mockStarted.server;
    mockAiBaseUrl = mockStarted.baseUrl;
    process.env.AI_SERVICE_URL = mockAiBaseUrl;

    patientA = await createTestUser({ role: 'patient' });
    patientB = await createTestUser({ role: 'patient' });
    doctorUser = await createTestUser({ role: 'doctor' });
    adminUser = await createTestUser({ role: 'admin' });
    createdUserIds.push(patientA.user._id, patientB.user._id, doctorUser.user._id, adminUser.user._id);
  });

  after(async () => {
    process.env.AI_SERVICE_URL = originalAiUrl;
    await User.deleteMany({ _id: { $in: createdUserIds } });
    await closeServer(mockAiServer);
    await closeServer(apiServer);
    await mongoose.disconnect();
  });

  it('GET /api/ai/health proxies AI service status and returns 503 when unavailable', async () => {
    process.env.AI_SERVICE_URL = mockAiBaseUrl;
    const okRes = await fetch(`${apiBaseUrl}/api/ai/health`);
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.success, true);
    assert.equal(okJson.status, 'ok');

    // Point to closed port to simulate AI service down
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:59998';
    const downRes = await fetch(`${apiBaseUrl}/api/ai/health`);
    assert.equal(downRes.status, 503);
    const downJson = await downRes.json();
    assert.equal(downJson.success, false);
    assert.equal(downJson.code, 'AI_SERVICE_UNAVAILABLE');
    assert.equal(downJson.status, 'unavailable');
    process.env.AI_SERVICE_URL = mockAiBaseUrl;
  });

  it('POST /api/ai/triage validates query and enforces strict RBAC & anti-IDOR patient_id binding', async () => {
    process.env.AI_SERVICE_URL = mockAiBaseUrl;

    // 1. Missing/empty query -> 400
    const badQueryRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '   ' })
    });
    assert.equal(badQueryRes.status, 400);

    // 2. Invalid Bearer token -> 401
    const invalidAuthRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.jwt.token'
      },
      body: JSON.stringify({ query: 'I have fever' })
    });
    assert.equal(invalidAuthRes.status, 401);

    // 3. Guest (no token) ignores spoofed patientId -> patient_id: null
    const guestRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Mild headache', patientId: String(patientA.user._id) })
    });
    assert.equal(guestRes.status, 200);
    assert.equal(lastAiPayload.body.patient_id, null);

    // 4. Patient A ignores spoofed patientB.id -> forced to patientA._id
    const patientRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patientA.token}`
      },
      body: JSON.stringify({ query: 'Cough and fever', patientId: String(patientB.user._id) })
    });
    assert.equal(patientRes.status, 200);
    assert.equal(lastAiPayload.body.patient_id, String(patientA.user._id));

    // 5. Doctor can supply patientId -> forwarded
    const docRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${doctorUser.token}`
      },
      body: JSON.stringify({ query: 'Evaluate fever', patientId: String(patientB.user._id) })
    });
    assert.equal(docRes.status, 200);
    assert.equal(lastAiPayload.body.patient_id, String(patientB.user._id));
  });

  it('POST /api/ai/triage returns 503 degraded fallback when AI service is unreachable and propagates 4xx errors', async () => {
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:59998';
    const downRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Severe chest pain and shortness of breath' })
    });
    assert.equal(downRes.status, 503);
    const downJson = await downRes.json();
    assert.equal(downJson.success, false);
    assert.equal(downJson.code, 'AI_SERVICE_UNAVAILABLE');
    assert.equal(downJson.fallback.emergency_number, '108');
    assert.equal(downJson.fallback.urgency, 'emergency');

    // Propagate 4xx cleanly
    process.env.AI_SERVICE_URL = mockAiBaseUrl;
    nextAiResponse = { status: 422, payload: { detail: 'Unsupported language' } };
    const badRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Fever', language: 'xx' })
    });
    assert.equal(badRes.status, 422);
  });

  it('POST /api/ai/soap-brief enforces doctor/admin RBAC, validates patientId, and handles 200/404/503', async () => {
    process.env.AI_SERVICE_URL = mockAiBaseUrl;

    // Unauthenticated -> 401
    const unauthRes = await fetch(`${apiBaseUrl}/api/ai/soap-brief`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patientId: String(patientA.user._id) })
    });
    assert.equal(unauthRes.status, 401);

    // Patient -> 403
    const forbiddenRes = await fetch(`${apiBaseUrl}/api/ai/soap-brief`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patientA.token}`
      },
      body: JSON.stringify({ patientId: String(patientA.user._id) })
    });
    assert.equal(forbiddenRes.status, 403);

    // Doctor missing patientId -> 400
    const missingRes = await fetch(`${apiBaseUrl}/api/ai/soap-brief`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${doctorUser.token}`
      },
      body: JSON.stringify({})
    });
    assert.equal(missingRes.status, 400);

    // Doctor valid request -> 200
    const okRes = await fetch(`${apiBaseUrl}/api/ai/soap-brief`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${doctorUser.token}`
      },
      body: JSON.stringify({ patientId: String(patientA.user._id) })
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.success, true);
    assert.ok(okJson.data.soap.subjective);
    assert.equal(lastAiPayload.body.doctor_id, String(doctorUser.user._id));

    // AI service returns 404 -> mapped cleanly to 404
    nextAiResponse = { status: 404, payload: { detail: 'Patient not found' } };
    const notFoundRes = await fetch(`${apiBaseUrl}/api/ai/soap-brief`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminUser.token}`
      },
      body: JSON.stringify({ patientId: String(new mongoose.Types.ObjectId()) })
    });
    assert.equal(notFoundRes.status, 404);

    // AI service down -> 503
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:59998';
    const downRes = await fetch(`${apiBaseUrl}/api/ai/soap-brief`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${doctorUser.token}`
      },
      body: JSON.stringify({ patientId: String(patientA.user._id) })
    });
    assert.equal(downRes.status, 503);
    const downJson = await downRes.json();
    assert.equal(downJson.code, 'AI_SERVICE_UNAVAILABLE');
    process.env.AI_SERVICE_URL = mockAiBaseUrl;
  });

  it('GET /api/ai/eval-summary proxies evaluation metrics and POST /api/ai/triage forwards critical alerts to doctor', async () => {
    process.env.AI_SERVICE_URL = mockAiBaseUrl;
    const evalRes = await fetch(`${apiBaseUrl}/api/ai/eval-summary`);
    assert.equal(evalRes.status, 200);
    const evalJson = await evalRes.json();
    assert.equal(evalJson.success, true);
    assert.equal(evalJson.data.vector_store, 'cloudflare_vectorize');

    nextAiResponse = {
      status: 200,
      payload: {
        response: 'EMERGENCY ALERT: Call 108 immediately.',
        language: 'en',
        urgency: 'emergency',
        red_flag: true,
        red_flag_reasons: ['Chest pain reported'],
        escalation: { required: true, action: 'Call 108', emergency_number: '108' },
        citations: [{ id: 'KB-RES-01', title: 'Acute Chest Pain', category: 'cardiopulmonary', score: 0.95 }],
        patient_context_used: { has_vitals: false, active_medications: [], recent_consultations_count: 0 },
        mode: 'groq',
        trace: { trace_id: 'mock-emerg-1', latency_ms: 15.0, spans: [] }
      }
    };

    const triageRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patientA.token}`
      },
      body: JSON.stringify({ query: 'I have severe chest pain' })
    });
    assert.equal(triageRes.status, 200);
    const triageJson = await triageRes.json();
    assert.equal(triageJson.data.doctor_forwarded, true);
    assert.ok(triageJson.data.forwarded_doctor?.name);
    assert.ok(triageJson.data.alert_id);

    const Alert = require('../models/Alert');
    const HealthData = require('../models/HealthData');
    await Alert.deleteMany({ _id: triageJson.data.alert_id });
    await HealthData.deleteMany({ patient: patientA.user._id, deviceId: 'ai-triage-escalation' });
  });

  it('POST /api/auth/guest-login provisions showcase patient/doctor/pharmacist with records', async () => {
    const badRes = await fetch(`${apiBaseUrl}/api/auth/guest-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'hacker' })
    });
    assert.equal(badRes.status, 400);

    const patRes = await fetch(`${apiBaseUrl}/api/auth/guest-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'patient' })
    });
    assert.equal(patRes.status, 200);
    const patJson = await patRes.json();
    assert.ok(patJson.token);
    assert.equal(patJson.user.role, 'patient');
    assert.ok(patJson.showcase?.patientId);

    const docRes = await fetch(`${apiBaseUrl}/api/auth/guest-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'doctor' })
    });
    assert.equal(docRes.status, 200);
    const docJson = await docRes.json();
    assert.equal(docJson.user.role, 'doctor');

    const pharmRes = await fetch(`${apiBaseUrl}/api/auth/guest-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'pharmacist' })
    });
    assert.equal(pharmRes.status, 200);
    const pharmJson = await pharmRes.json();
    assert.equal(pharmJson.user.role, 'pharmacist');
  });
});
