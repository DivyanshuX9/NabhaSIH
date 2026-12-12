const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const sharp = require('sharp');
const { app } = require('../server');
const User = require('../models/User');
const Stock = require('../models/Stock');
const Appointment = require('../models/Appointment');
const Prescription = require('../models/Prescription');
const ocrService = require('../services/ocrService');
const {
  ensureDbConnected,
  startExpressTestServer,
  startMockServer,
  closeServer,
  createTestUser
} = require('./testHelpers');

describe('Prescriptions, Offline OCR & Seeded Stock Matching', () => {
  let apiServer;
  let apiBaseUrl;
  let mockAiServer;
  let mockAiBaseUrl;

  const createdUserIds = [];
  const createdStockIds = [];
  const createdAppointmentIds = [];
  const createdPrescriptionIds = [];

  let patientA;
  let patientB;
  let doctorUser;
  let otherDoctorUser;
  let pharmacistUser;
  const originalAiUrl = process.env.AI_SERVICE_URL;

  before(async () => {
    await ensureDbConnected();
    const started = await startExpressTestServer(app);
    apiServer = started.server;
    apiBaseUrl = started.baseUrl;

    const mockStarted = await startMockServer((req, res, body) => {
      if (req.method === 'POST' && req.url === '/prescription/extract-and-match') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          medicines: [
            {
              name: 'Paracetamol 500mg',
              extracted_raw: body.ocr_text,
              dosage: '500mg',
              frequency: 'BD',
              duration: '5 days',
              quantity: 10,
              availability: 'In Stock',
              unit_price: 2.0,
              price_display: '₹2.00',
              pharmacy_id: '1',
              pharmacy_name: 'King Pharmacy',
              stock_quantity: 50,
              substitutes: []
            }
          ],
          summary: {
            total_extracted: 1,
            in_stock_count: 1,
            out_of_stock_count: 0,
            estimated_total_inr: 20.0
          },
          mode: 'local_fallback',
          trace: { trace_id: 'mock-rx-1', latency_ms: 15, spans: [] }
        }));
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Not found' }));
    });
    mockAiServer = mockStarted.server;
    mockAiBaseUrl = mockStarted.baseUrl;

    patientA = await createTestUser({ role: 'patient' });
    patientB = await createTestUser({ role: 'patient' });
    doctorUser = await createTestUser({ role: 'doctor' });
    otherDoctorUser = await createTestUser({ role: 'doctor' });
    pharmacistUser = await createTestUser({ role: 'pharmacist', selectedPharmacy: '1' });
    createdUserIds.push(
      patientA.user._id,
      patientB.user._id,
      doctorUser.user._id,
      otherDoctorUser.user._id,
      pharmacistUser.user._id
    );

    // Insert an explicitly out-of-stock brand entry (Crocin) so fallback substitute logic can be verified against seeded Paracetamol
    const oosStock = await Stock.create({
      pharmacy: '1',
      medicineName: 'Crocin 500mg',
      category: 'tablet',
      quantity: 0,
      unitPrice: 4,
      expiryDate: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
      manufacturer: 'GSK',
      minStockLevel: 10,
      isAvailable: false
    });
    createdStockIds.push(oosStock._id);
  });

  after(async () => {
    process.env.AI_SERVICE_URL = originalAiUrl;
    await Prescription.deleteMany({ _id: { $in: createdPrescriptionIds } });
    await Appointment.deleteMany({ _id: { $in: createdAppointmentIds } });
    await Stock.deleteMany({ _id: { $in: createdStockIds } });
    await User.deleteMany({ _id: { $in: createdUserIds } });
    await closeServer(mockAiServer);
    await closeServer(apiServer);
    await mongoose.disconnect();
  });

  it('ocrService extracts text offline using local backend/eng.traineddata without CDN calls', async () => {
    const svg = `
      <svg width="640" height="160" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="#ffffff"/>
        <text x="24" y="90" font-family="Arial, Helvetica, sans-serif" font-size="38" fill="#000000">
          Paracetamol 500mg
        </text>
      </svg>
    `;
    const pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
    const text = await ocrService.extractText(pngBuffer);
    assert.equal(typeof text, 'string');
    assert.ok(text.toLowerCase().includes('paracetamol'), `Expected OCR text to include "paracetamol", got: "${text}"`);
  });

  it('POST /api/prescriptions/extract-text returns JSON 400 on invalid file type or empty request', async () => {
    // Empty body -> 400
    const emptyRes = await fetch(`${apiBaseUrl}/api/prescriptions/extract-text`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patientA.token}`
      },
      body: JSON.stringify({})
    });
    assert.equal(emptyRes.status, 400);
    const emptyJson = await emptyRes.json();
    assert.equal(emptyJson.success, false);

    // Non-image upload -> JSON 400 from multer error handler
    const form = new FormData();
    form.append('image', new Blob(['not an image'], { type: 'text/plain' }), 'notes.txt');
    const badFileRes = await fetch(`${apiBaseUrl}/api/prescriptions/extract-text`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${patientA.token}` },
      body: form
    });
    assert.equal(badFileRes.status, 400);
    const badFileJson = await badFileRes.json();
    assert.equal(badFileJson.success, false);
    assert.match(badFileJson.message, /image/i);
  });

  it('POST /api/prescriptions/extract-text falls back to seeded MongoDB stock without fake ₹50/In Stock placeholders', async () => {
    // Force AI service unreachable to exercise MongoDB-backed Node fallback
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:59998';

    const ocrText = [
      'Tab Paracetamol 500mg BD x 5 days (10)',
      'Tab Crocin 500mg SOS (4)',
      'Cap ZyxNonExistentMed 250mg OD (5)'
    ].join('\n');

    const res = await fetch(`${apiBaseUrl}/api/prescriptions/extract-text`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patientA.token}`
      },
      body: JSON.stringify({ ocrText })
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.mode, 'node_mongo_fallback');

    if (body.data.prescriptionId) {
      createdPrescriptionIds.push(body.data.prescriptionId);
    }

    const meds = body.data.medicines;
    assert.equal(meds.length, 3);

    const paracetamol = meds.find((m) => m.name.toLowerCase().includes('paracetamol'));
    assert.ok(paracetamol);
    assert.ok(['In Stock', 'Limited Stock'].includes(paracetamol.availability));
    assert.equal(typeof paracetamol.unitPrice, 'number');
    assert.notEqual(paracetamol.price, '₹50');
    assert.ok(paracetamol.pharmacyName);

    const crocin = meds.find((m) => m.name.toLowerCase().includes('crocin'));
    assert.ok(crocin);
    assert.equal(crocin.availability, 'Out of Stock');
    assert.equal(crocin.unitPrice, null);
    assert.equal(crocin.price, 'Unavailable');
    assert.ok(Array.isArray(crocin.substitutes) && crocin.substitutes.length > 0);
    assert.ok(
      crocin.substitutes.some((sub) => sub.medicine_name.toLowerCase().includes('paracetamol')),
      'Expected Paracetamol substitute for out-of-stock Crocin'
    );

    const missing = meds.find((m) => m.name.toLowerCase().includes('zyxnonexistentmed'));
    assert.ok(missing);
    assert.equal(missing.availability, 'Not Available');
    assert.equal(missing.unitPrice, null);
    assert.equal(missing.price, 'Unavailable');
    assert.notEqual(missing.price, '₹50');
    assert.notEqual(missing.availability, 'In Stock');

    // Verify saved Prescription has source='ocr_upload' and no fake doctor/appointment
    const savedRx = await Prescription.findById(body.data.prescriptionId).lean();
    assert.ok(savedRx);
    assert.equal(savedRx.source, 'ocr_upload');
    assert.equal(String(savedRx.patient), String(patientA.user._id));
    assert.equal(savedRx.doctor, undefined);
    assert.equal(savedRx.appointment, undefined);
  });

  it('POST /api/prescriptions/extract-text proxies to AI service when available and handles multipart image OCR', async () => {
    process.env.AI_SERVICE_URL = mockAiBaseUrl;

    const svg = `
      <svg width="640" height="160" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="#ffffff"/>
        <text x="24" y="90" font-family="Arial, Helvetica, sans-serif" font-size="36" fill="#000000">
          Tab Paracetamol 500mg
        </text>
      </svg>
    `;
    const pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();

    const form = new FormData();
    form.append('image', new Blob([pngBuffer], { type: 'image/png' }), 'rx.png');

    const res = await fetch(`${apiBaseUrl}/api/prescriptions/extract-text`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${patientA.token}` },
      body: form
    });

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    if (json.data.prescriptionId) {
      createdPrescriptionIds.push(json.data.prescriptionId);
    }
    assert.ok(json.data.extractedText.toLowerCase().includes('paracetamol'));
    assert.equal(json.data.medicines[0].pharmacyName, 'King Pharmacy');
    assert.equal(json.data.medicines[0].unitPrice, 2);
  });

  it('GET /api/prescriptions, GET /api/prescriptions/:id, POST /api/prescriptions enforce RBAC, direct doctor creation & ownership', async () => {
    const appointment = await Appointment.create({
      patient: patientA.user._id,
      doctor: doctorUser.user._id,
      date: new Date(),
      time: '10:30 AM',
      symptoms: 'High fever'
    });
    createdAppointmentIds.push(appointment._id);

    // Pharmacist cannot enumerate all prescriptions -> 403
    const pharmListRes = await fetch(`${apiBaseUrl}/api/prescriptions`, {
      headers: { Authorization: `Bearer ${pharmacistUser.token}` }
    });
    assert.equal(pharmListRes.status, 403);

    // Patient cannot create prescription -> 403
    const forbiddenCreate = await fetch(`${apiBaseUrl}/api/prescriptions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patientA.token}`
      },
      body: JSON.stringify({
        patientId: String(patientA.user._id),
        diagnosis: 'Viral Fever',
        medicines: [{ name: 'Paracetamol', dosage: '500mg', quantity: 10 }]
      })
    });
    assert.equal(forbiddenCreate.status, 403);

    // Doctor creates direct prescription without appointmentId (HospitalDashboard flow) -> 201
    const directRes = await fetch(`${apiBaseUrl}/api/prescriptions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${doctorUser.token}`
      },
      body: JSON.stringify({
        patient: String(patientA.user._id),
        diagnosis: 'Acute Gastritis',
        notes: 'Take after meals',
        medicines: [{ name: 'Omeprazole', dosage: '20mg', frequency: 'OD', duration: '5 days', quantity: 5 }]
      })
    });
    assert.equal(directRes.status, 201);
    const directJson = await directRes.json();
    assert.equal(directJson.success, true);
    assert.equal(directJson.data.source, 'doctor_direct');
    assert.equal(directJson.data.appointment, undefined);
    createdPrescriptionIds.push(directJson.data._id);

    // Other doctor cannot attach prescription to another doctor's appointment -> 403
    const otherDocRes = await fetch(`${apiBaseUrl}/api/prescriptions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${otherDoctorUser.token}`
      },
      body: JSON.stringify({
        patientId: String(patientA.user._id),
        appointmentId: String(appointment._id),
        diagnosis: 'Viral Fever',
        medicines: [{ name: 'Paracetamol', dosage: '500mg', quantity: 10 }]
      })
    });
    assert.equal(otherDocRes.status, 403);

    // Owning doctor creates consultation prescription with appointmentId -> 201
    const createRes = await fetch(`${apiBaseUrl}/api/prescriptions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${doctorUser.token}`
      },
      body: JSON.stringify({
        patientId: String(patientA.user._id),
        appointmentId: String(appointment._id),
        diagnosis: 'Viral Fever',
        medicines: [{ name: 'Paracetamol', dosage: '500mg', quantity: 10 }]
      })
    });
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    assert.equal(createdJson.data.source, 'consultation');
    const rxId = createdJson.data._id;
    createdPrescriptionIds.push(rxId);

    // Patient A lists prescriptions -> includes created Rx with populated doctor
    const listRes = await fetch(`${apiBaseUrl}/api/prescriptions`, {
      headers: { Authorization: `Bearer ${patientA.token}` }
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.ok(Array.isArray(listJson));
    const found = listJson.find((p) => String(p._id) === String(rxId));
    assert.ok(found);
    assert.equal(found.doctor.firstName, doctorUser.user.firstName);

    // Patient A can get single prescription
    const getOwnRes = await fetch(`${apiBaseUrl}/api/prescriptions/${rxId}`, {
      headers: { Authorization: `Bearer ${patientA.token}` }
    });
    assert.equal(getOwnRes.status, 200);

    // Patient B gets 403 on Patient A's prescription
    const getOtherRes = await fetch(`${apiBaseUrl}/api/prescriptions/${rxId}`, {
      headers: { Authorization: `Bearer ${patientB.token}` }
    });
    assert.equal(getOtherRes.status, 403);
  });

  it('POST /api/prescriptions/test-upload handles missing Cloudinary gracefully', async () => {
    const pngBuffer = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 255, g: 255, b: 255 } }
    }).png().toBuffer();

    const form = new FormData();
    form.append('image', new Blob([pngBuffer], { type: 'image/png' }), 'test.png');

    const res = await fetch(`${apiBaseUrl}/api/prescriptions/test-upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${patientA.token}` },
      body: form
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
  });
});
