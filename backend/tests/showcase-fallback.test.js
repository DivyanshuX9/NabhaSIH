const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { app } = require('../server');
const { startExpressTestServer, startMockServer, closeServer } = require('./testHelpers');

describe('Showcase in-memory fallback when MongoDB is disconnected', () => {
  let apiServer;
  let apiBaseUrl;
  let mockAiServer;
  const originalAiUrl = process.env.AI_SERVICE_URL;

  before(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }

    const started = await startExpressTestServer(app);
    apiServer = started.server;
    apiBaseUrl = started.baseUrl;

    const mockStarted = await startMockServer((req, res, body) => {
      if (req.method === 'POST' && req.url === '/triage') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            response: 'Emergency red flag detected. Call 108 immediately.',
            language: 'en',
            urgency: 'emergency',
            red_flag: true,
            red_flag_reasons: ['Chest pain reported'],
            escalation: { required: true, action: 'Call 108', emergency_number: '108' },
            citations: [{ id: 'KB-CARD-01', title: 'Acute Chest Pain', category: 'cardiac', score: 0.96 }],
            patient_context_used: {
              has_vitals: Boolean(body?.patient_context?.health_data?.length),
              active_medications: ['Metformin', 'Losartan'],
              recent_consultations_count: body?.patient_context?.consultations?.length || 0
            },
            clinical_checks: { triage_stage: 'concluding', reported_vitals: { oxygenSaturation: 89 } },
            mode: 'groq'
          })
        );
      }
      if (req.method === 'POST' && req.url === '/soap-brief') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            patient: { id: body.patient_id, name: 'Harpreet Singh' },
            soap: {
              subjective: '2-day fever and elevated BP',
              objective: {
                summary: 'HR 104, Temp 101.4, SpO2 93%',
                latest_vitals: body?.patient_context?.health_data?.[0] || null,
                abnormal_flags: ['SpO2 93%'],
                active_medications: ['Metformin 500mg']
              },
              assessment: 'Acute febrile illness with underlying DM2/HTN',
              plan: ['Evaluate closely']
            },
            urgency: 'urgent',
            citations: [],
            records_summary: {
              health_data_count: body?.patient_context?.health_data?.length || 0,
              prescriptions_count: body?.patient_context?.prescriptions?.length || 0,
              consultations_count: body?.patient_context?.consultations?.length || 0
            },
            mode: 'groq'
          })
        );
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    });
    mockAiServer = mockStarted.server;
    process.env.AI_SERVICE_URL = mockStarted.baseUrl;
  });

  after(async () => {
    process.env.AI_SERVICE_URL = originalAiUrl;
    await closeServer(mockAiServer);
    await closeServer(apiServer);
  });

  it('supports guest-login, vitals retrieval, critical forwarding to doctor, and doctor SOAP brief offline from MongoDB', async () => {
    const patLogin = await fetch(`${apiBaseUrl}/api/auth/guest-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'patient' })
    });
    assert.equal(patLogin.status, 200);
    const patJson = await patLogin.json();
    assert.ok(patJson.token);
    assert.equal(patJson.user.role, 'patient');

    const vitalsRes = await fetch(`${apiBaseUrl}/api/health-data/${patJson.user._id}`, {
      headers: { Authorization: `Bearer ${patJson.token}` }
    });
    assert.equal(vitalsRes.status, 200);
    const vitalsJson = await vitalsRes.json();
    assert.ok(vitalsJson.data.length >= 3);

    const triageRes = await fetch(`${apiBaseUrl}/api/ai/triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patJson.token}`
      },
      body: JSON.stringify({ query: 'severe chest pain and dizziness' })
    });
    assert.equal(triageRes.status, 200);
    const triageJson = await triageRes.json();
    assert.equal(triageJson.data.doctor_forwarded, true);
    assert.ok(triageJson.data.alert_id);

    const docLogin = await fetch(`${apiBaseUrl}/api/auth/guest-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'doctor' })
    });
    assert.equal(docLogin.status, 200);
    const docJson = await docLogin.json();

    const alertsRes = await fetch(`${apiBaseUrl}/api/health-data/alerts/doctor`, {
      headers: { Authorization: `Bearer ${docJson.token}` }
    });
    assert.equal(alertsRes.status, 200);
    const alertsJson = await alertsRes.json();
    assert.ok(alertsJson.data.some((a) => String(a._id) === String(triageJson.data.alert_id)));

    const soapRes = await fetch(`${apiBaseUrl}/api/ai/soap-brief`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${docJson.token}`
      },
      body: JSON.stringify({ patientId: patJson.user._id })
    });
    assert.equal(soapRes.status, 200);
    const soapJson = await soapRes.json();
    assert.ok(soapJson.data.records_summary.health_data_count >= 3);
  });

  it('audits pharmacy formulary for missing medicines, places restock order, and tops up stock on receive', async () => {
    const auditBefore = await fetch(`${apiBaseUrl}/api/stock/formulary/1`);
    assert.equal(auditBefore.status, 200);
    const beforeJson = await auditBefore.json();
    assert.ok(beforeJson.data.summary.missingCount >= 1);
    const missingItem = beforeJson.data.records.find((r) => r.stockStatus === 'missing');
    assert.ok(missingItem);

    const createOrderRes = await fetch(`${apiBaseUrl}/api/stock/restock-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pharmacy: '1',
        supplier: 'Punjab Jan Aushadhi Depot',
        items: [
          {
            medicineName: missingItem.medicineName,
            category: missingItem.category,
            quantity: missingItem.shortfall,
            wholesalePrice: missingItem.wholesalePrice,
            manufacturer: missingItem.manufacturer
          }
        ]
      })
    });
    assert.equal(createOrderRes.status, 201);
    const orderJson = await createOrderRes.json();
    assert.equal(orderJson.data.status, 'ordered');

    const receiveRes = await fetch(
      `${apiBaseUrl}/api/stock/restock-orders/${orderJson.data._id}/receive`,
      { method: 'PATCH' }
    );
    assert.equal(receiveRes.status, 200);
    const receivedJson = await receiveRes.json();
    assert.equal(receivedJson.data.status, 'received');

    const auditAfter = await fetch(`${apiBaseUrl}/api/stock/formulary/1`);
    const afterJson = await auditAfter.json();
    const updatedItem = afterJson.data.records.find(
      (r) => r.medicineName === missingItem.medicineName
    );
    assert.equal(updatedItem.stockStatus, 'healthy');
    assert.equal(updatedItem.quantity, missingItem.shortfall);
  });

  it('supports doctor-to-patient video call lifecycle offline from MongoDB', async () => {
    const [, patRes] = await Promise.all([
      Promise.resolve(),
      fetch(`${apiBaseUrl}/api/auth/guest-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'patient' })
      })
    ]);
    const patJson = await patRes.json();

    const docRes = await fetch(`${apiBaseUrl}/api/auth/guest-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'doctor' })
    });
    const docJson = await docRes.json();

    const listPatients = await fetch(`${apiBaseUrl}/api/video-calls/patients`, {
      headers: { Authorization: `Bearer ${docJson.token}` }
    });
    assert.equal(listPatients.status, 200);
    const patientsJson = await listPatients.json();
    assert.ok(patientsJson.patients.length >= 1);

    const startRes = await fetch(`${apiBaseUrl}/api/video-calls/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${docJson.token}`
      },
      body: JSON.stringify({ patientPhone: patJson.user.phone })
    });
    assert.equal(startRes.status, 200);
    const startJson = await startRes.json();
    assert.ok(startJson.callId);
    assert.ok(startJson.roomId);

    const pendingRes = await fetch(`${apiBaseUrl}/api/video-calls/pending`, {
      headers: { Authorization: `Bearer ${patJson.token}` }
    });
    assert.equal(pendingRes.status, 200);
    const pendingJson = await pendingRes.json();
    assert.equal(pendingJson.call.callId, startJson.callId);

    const respondRes = await fetch(`${apiBaseUrl}/api/video-calls/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patJson.token}`
      },
      body: JSON.stringify({ callId: startJson.callId, response: 'accept' })
    });
    assert.equal(respondRes.status, 200);

    const endRes = await fetch(`${apiBaseUrl}/api/video-calls/end`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${docJson.token}`
      },
      body: JSON.stringify({ callId: startJson.callId })
    });
    assert.equal(endRes.status, 200);
  });
});
