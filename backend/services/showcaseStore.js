const mongoose = require('mongoose');
const crypto = require('crypto');

const SHOWCASE_IDS = {
  patient: '65f000000000000000000101',
  doctor: '65f000000000000000000102',
  pharmacist: '65f000000000000000000103'
};

const SHOWCASE_ACCOUNTS = {
  patient: {
    firstName: 'Harpreet',
    lastName: 'Singh',
    email: 'guest-patient@nabha.demo',
    phone: '+919876500001',
    password: 'GuestShowcaseUser!2026',
    role: 'patient',
    village: 'Nabha',
    age: 48,
    gender: 'male',
    isVerified: true
  },
  doctor: {
    firstName: 'Gurpreet',
    lastName: 'Kaur',
    email: 'guest-doctor@nabha.demo',
    phone: '+919876500002',
    password: 'GuestShowcaseUser!2026',
    role: 'doctor',
    village: 'Nabha',
    license: 'PMC-NABHA-2025',
    specialization: 'General Medicine',
    hospital: 'Nabha Civil Hospital',
    availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    consultationFee: 0,
    isVerified: true
  },
  pharmacist: {
    firstName: 'Rajinder',
    lastName: 'Kumar',
    email: 'guest-pharmacist@nabha.demo',
    phone: '+919876500003',
    password: 'GuestShowcaseUser!2026',
    role: 'pharmacist',
    village: 'Nabha',
    selectedPharmacy: '1',
    pharmacyName: 'King Pharmacy',
    pharmacyAddress: 'Circular Road, Nabha',
    license: 'PB-PHARM-101',
    isVerified: true
  }
};

function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

function makeObjectId(prefix = '65f') {
  return prefix + crypto.randomBytes(11).toString('hex').slice(0, 24 - prefix.length);
}

function attachUserHelpers(user) {
  if (!user) return null;
  const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim();
  return {
    ...user,
    id: String(user._id),
    fullName,
    toObject() {
      return { ...this };
    }
  };
}

const state = {
  seeded: false,
  users: [],
  pharmacies: [],
  stocks: [],
  healthData: [],
  appointments: [],
  prescriptions: [],
  consultations: [],
  onlinePrescriptions: [],
  alerts: [],
  orders: [],
  restockOrders: [],
  videoCalls: []
};

function ensureShowcaseSeeded() {
  if (state.seeded) return state;

  const now = Date.now();
  const patientId = SHOWCASE_IDS.patient;
  const doctorId = SHOWCASE_IDS.doctor;
  const pharmacistId = SHOWCASE_IDS.pharmacist;

  state.users = [
    attachUserHelpers({ _id: patientId, ...SHOWCASE_ACCOUNTS.patient, createdAt: new Date(now - 30 * 86400000) }),
    attachUserHelpers({ _id: doctorId, ...SHOWCASE_ACCOUNTS.doctor, createdAt: new Date(now - 60 * 86400000) }),
    attachUserHelpers({ _id: pharmacistId, ...SHOWCASE_ACCOUNTS.pharmacist, createdAt: new Date(now - 60 * 86400000) })
  ];

  state.pharmacies = [
    {
      _id: '1',
      name: 'King Pharmacy',
      address: 'Circular Road, Nabha, Punjab 147201',
      phone: '073553 22221',
      status: 'Open 24 hours',
      hours: '24/7',
      notes: '24/7 Emergency Stock & Generic Substitutes',
      services: ['Prescription Medicines', 'OTC Drugs', 'Generic Substitutes', 'Home Delivery'],
      rating: 4.7,
      isOpen24Hours: true
    },
    {
      _id: '2',
      name: 'Jan Aushadhi Store',
      address: 'Civil Hospital Campus, Nabha, Punjab 147201',
      phone: '090418 39490',
      status: 'Open',
      hours: '8:00 AM - 8:00 PM',
      notes: 'Government subsidized generic medicines',
      services: ['Generic Medicines', 'Essential Drugs'],
      rating: 4.6,
      isOpen24Hours: false
    }
  ];

  state.stocks = [
    {
      _id: '65f000000000000000000301',
      pharmacy: '1',
      medicineName: 'Paracetamol 500mg',
      category: 'tablet',
      quantity: 120,
      unitPrice: 2.5,
      expiryDate: new Date('2027-12-31'),
      batchNumber: 'PCM001',
      manufacturer: 'Sun Pharma',
      minStockLevel: 20,
      isAvailable: true
    },
    {
      _id: '65f000000000000000000302',
      pharmacy: '1',
      medicineName: 'Amoxicillin 250mg',
      category: 'capsule',
      quantity: 60,
      unitPrice: 8.0,
      expiryDate: new Date('2027-08-15'),
      batchNumber: 'AMX002',
      manufacturer: 'Cipla',
      minStockLevel: 15,
      isAvailable: true
    },
    {
      _id: '65f000000000000000000303',
      pharmacy: '1',
      medicineName: 'Metformin 500mg',
      category: 'tablet',
      quantity: 90,
      unitPrice: 3.2,
      expiryDate: new Date('2027-10-30'),
      batchNumber: 'MET005',
      manufacturer: 'USV',
      minStockLevel: 20,
      isAvailable: true
    },
    {
      _id: '65f000000000000000000304',
      pharmacy: '1',
      medicineName: 'Losartan 50mg',
      category: 'tablet',
      quantity: 45,
      unitPrice: 6.5,
      expiryDate: new Date('2027-09-20'),
      batchNumber: 'LOS009',
      manufacturer: 'Torrent',
      minStockLevel: 15,
      isAvailable: true
    },
    {
      _id: '65f000000000000000000305',
      pharmacy: '1',
      medicineName: 'Aspirin 75mg',
      category: 'tablet',
      quantity: 5,
      unitPrice: 1.5,
      expiryDate: new Date('2027-11-30'),
      batchNumber: 'ASP008',
      manufacturer: 'Bayer',
      minStockLevel: 20,
      isAvailable: true
    },
    {
      _id: '65f000000000000000000306',
      pharmacy: '2',
      medicineName: 'ORS Rehydration Salts',
      category: 'powder',
      quantity: 200,
      unitPrice: 18.0,
      expiryDate: new Date('2027-12-31'),
      batchNumber: 'ORS101',
      manufacturer: 'Jan Aushadhi',
      minStockLevel: 30,
      isAvailable: true
    }
  ];

  state.healthData = [
    {
      _id: '65f000000000000000000403',
      patient: patientId,
      timestamp: new Date(now - 2 * 3600 * 1000),
      heartRate: 104,
      temperature: 101.4,
      oxygenSaturation: 93,
      bloodPressure: { systolic: 150, diastolic: 94 },
      isAbnormal: true,
      deviceId: 'nabha-clinic-monitor'
    },
    {
      _id: '65f000000000000000000402',
      patient: patientId,
      timestamp: new Date(now - 24 * 3600 * 1000),
      heartRate: 96,
      temperature: 100.6,
      oxygenSaturation: 94,
      bloodPressure: { systolic: 146, diastolic: 92 },
      isAbnormal: true,
      deviceId: 'nabha-clinic-monitor'
    },
    {
      _id: '65f000000000000000000401',
      patient: patientId,
      timestamp: new Date(now - 48 * 3600 * 1000),
      heartRate: 84,
      temperature: 99.1,
      oxygenSaturation: 96,
      bloodPressure: { systolic: 138, diastolic: 88 },
      isAbnormal: false,
      deviceId: 'nabha-clinic-monitor'
    }
  ];

  const appointmentId = '65f000000000000000000501';
  state.appointments = [
    {
      _id: appointmentId,
      patient: patientId,
      doctor: doctorId,
      date: new Date(now + 2 * 3600 * 1000),
      time: '11:30 AM',
      type: 'video',
      status: 'scheduled',
      symptoms: '2-day fever (101.4°F), mild dizziness, elevated BP (150/94)',
      createdAt: new Date(now - 4 * 3600 * 1000)
    }
  ];

  state.prescriptions = [
    {
      _id: '65f000000000000000000601',
      patient: patientId,
      doctor: doctorId,
      appointment: appointmentId,
      diagnosis: 'Type 2 Diabetes, Essential Hypertension & Acute Viral Fever',
      medicines: [
        { name: 'Metformin', dosage: '500mg', frequency: 'Twice daily', duration: '30 days', quantity: 60, instructions: 'After meals' },
        { name: 'Losartan', dosage: '50mg', frequency: 'Once daily', duration: '30 days', quantity: 30, instructions: 'Morning with water' },
        { name: 'Paracetamol', dosage: '500mg', frequency: 'As needed (SOS)', duration: '5 days', quantity: 10, instructions: 'For fever > 100°F; max 3 tablets/day' }
      ],
      notes: 'Monitor blood pressure and temperature twice daily; avoid self-medicating NSAIDs.',
      status: 'active',
      createdAt: new Date(now - 7 * 86400000)
    }
  ];

  state.consultations = [
    {
      _id: '65f000000000000000000701',
      patient: patientId,
      doctor: doctorId,
      description: 'Feeling mild fever and weakness for 2 days; occasional dizziness on standing.',
      reply: 'Stay hydrated with ORS, monitor temperature and BP, and join scheduled video consult.',
      hasReply: true,
      hasNewReply: true,
      isRead: false,
      createdAt: new Date(now - 6 * 3600 * 1000)
    }
  ];

  state.onlinePrescriptions = [];

  state.orders = [
    {
      _id: '65f000000000000000000801',
      patientId,
      pharmacyId: '1',
      medicines: [
        { name: 'Paracetamol 500mg', dosage: '500mg', quantity: 10, price: 25 },
        { name: 'Metformin 500mg', dosage: '500mg', quantity: 30, price: 96 }
      ],
      deliveryAddress: 'Village Bhadson Road, Nabha, Punjab',
      totalAmount: 121,
      status: 'pending',
      createdAt: new Date(now - 3600 * 1000)
    }
  ];

  state.seeded = true;
  return state;
}

function findUserById(id) {
  ensureShowcaseSeeded();
  return state.users.find((u) => String(u._id) === String(id)) || null;
}

function findUserByContactAndRole(contact, role) {
  ensureShowcaseSeeded();
  const normalized = String(contact || '').trim().toLowerCase();
  return state.users.find((u) => {
    const matchesRole = !role || u.role === role;
    const matchesContact = String(u.email || '').toLowerCase() === normalized || String(u.phone || '') === String(contact || '').trim();
    return matchesRole && matchesContact;
  }) || null;
}

function registerFallbackUser(userData) {
  ensureShowcaseSeeded();
  const existing = state.users.find(
    (u) => u.phone === userData.phone || (userData.email && u.email === userData.email)
  );
  if (existing) return { conflict: 'User already exists with this phone or email' };

  const created = attachUserHelpers({
    _id: makeObjectId('65f9'),
    isVerified: userData.role !== 'pharmacist',
    ...userData,
    createdAt: new Date()
  });
  state.users.push(created);
  return { user: created };
}

function ensureShowcaseEnvironment(role) {
  ensureShowcaseSeeded();
  const patientUser = findUserById(SHOWCASE_IDS.patient);
  const doctorUser = findUserById(SHOWCASE_IDS.doctor);
  const pharmacistUser = findUserById(SHOWCASE_IDS.pharmacist);
  const activeUser =
    role === 'doctor' ? doctorUser : role === 'pharmacist' ? pharmacistUser : patientUser;
  return { patientUser, doctorUser, pharmacistUser, activeUser };
}

function buildPatientContext(patientId) {
  ensureShowcaseSeeded();
  const patient = findUserById(patientId);
  if (!patient) return null;
  const pid = String(patient._id);
  return {
    patient: {
      _id: patient._id,
      firstName: patient.firstName,
      lastName: patient.lastName,
      age: patient.age,
      gender: patient.gender,
      village: patient.village
    },
    health_data: state.healthData.filter((h) => String(h.patient) === pid).slice(0, 5),
    prescriptions: state.prescriptions.filter((p) => String(p.patient) === pid).slice(0, 5),
    consultations: state.consultations.filter((c) => String(c.patient) === pid).slice(0, 5),
    online_prescriptions: state.onlinePrescriptions.filter((o) => String(o.patientId) === pid).slice(0, 5),
    appointments: state.appointments.filter((a) => String(a.patient) === pid).slice(0, 5)
  };
}

function createCriticalTriageAlert({ patientId, query, triageResult, io }) {
  ensureShowcaseSeeded();
  const patient = findUserById(patientId);
  if (!patient) return null;

  const doctors = state.users.filter((u) => u.role === 'doctor');
  if (!doctors.length) return null;

  const recentAppt = state.appointments.find((a) => String(a.patient) === String(patient._id));
  const orderedDoctors = recentAppt?.doctor
    ? [
        ...doctors.filter((d) => String(d._id) === String(recentAppt.doctor)),
        ...doctors.filter((d) => String(d._id) !== String(recentAppt.doctor))
      ]
    : doctors;

  const primaryDoc = orderedDoctors[0];
  let latestHealth = state.healthData.find((h) => String(h.patient) === String(patient._id));
  const reported = triageResult?.clinical_checks?.reported_vitals || {};
  if (!latestHealth) {
    latestHealth = {
      _id: makeObjectId('65f4'),
      patient: patient._id,
      timestamp: new Date(),
      heartRate: Number(reported.heartRate || 105),
      temperature: Number(reported.temperature || 99.5),
      oxygenSaturation: Number(reported.oxygenSaturation || 95),
      bloodPressure: reported.bloodPressure || { systolic: 130, diastolic: 85 },
      deviceId: 'ai-triage-escalation'
    };
    state.healthData.unshift(latestHealth);
  }

  const spo2 = reported.oxygenSaturation ?? latestHealth.oxygenSaturation;
  const temp = reported.temperature ?? latestHealth.temperature;
  const sysBp = reported.bloodPressure?.systolic ?? latestHealth.bloodPressure?.systolic;
  let alertType = 'HIGH_HEART_RATE';
  let value = latestHealth.heartRate || 110;
  let threshold = 120;
  if (typeof spo2 === 'number' && spo2 < 90) {
    alertType = 'LOW_OXYGEN';
    value = spo2;
    threshold = 90;
  } else if (typeof temp === 'number' && temp > 100.4) {
    alertType = 'HIGH_TEMPERATURE';
    value = temp;
    threshold = 100.4;
  } else if (typeof sysBp === 'number' && sysBp > 140) {
    alertType = 'HIGH_BLOOD_PRESSURE';
    value = sysBp;
    threshold = 140;
  }

  const patientName = `${patient.firstName || ''} ${patient.lastName || ''}`.trim() || 'Patient';
  const reasons = (triageResult.red_flag_reasons || []).join('; ') || 'Critical triage indicator';
  const alert = {
    _id: makeObjectId('65f7'),
    patient: patient._id,
    doctor: primaryDoc._id,
    healthData: latestHealth._id,
    type: alertType,
    severity: triageResult.urgency === 'emergency' ? 'CRITICAL' : 'HIGH',
    message: `🚨 AI Triage (${String(triageResult.urgency).toUpperCase()}) — ${patientName}: ${reasons} | Query: "${String(query).slice(0, 120)}"`,
    value,
    threshold,
    status: 'ACTIVE',
    createdAt: new Date()
  };
  state.alerts.unshift(alert);

  if (io) {
    orderedDoctors.forEach((doc) => {
      io.to(`doctor_${doc._id}`).emit('newAlert', {
        alert,
        patient,
        healthData: latestHealth,
        source: 'ai_triage',
        triageUrgency: triageResult.urgency,
        redFlagReasons: triageResult.red_flag_reasons || []
      });
    });
  }

  return {
    alertId: String(alert._id),
    doctor: {
      id: String(primaryDoc._id),
      name: `Dr. ${primaryDoc.firstName || ''} ${primaryDoc.lastName || ''}`.trim(),
      specialization: primaryDoc.specialization || 'General Medicine',
      hospital: primaryDoc.hospital || 'Nabha Civil Hospital'
    }
  };
}

function listDoctorAlerts(doctorId) {
  ensureShowcaseSeeded();
  return state.alerts
    .filter((a) => String(a.doctor) === String(doctorId) && a.status === 'ACTIVE')
    .map((a) => {
      const p = findUserById(a.patient);
      const hd = state.healthData.find((h) => String(h._id) === String(a.healthData)) || null;
      return {
        ...a,
        patient: p ? { _id: p._id, firstName: p.firstName, lastName: p.lastName, village: p.village, phone: p.phone } : null,
        healthData: hd
      };
    });
}

function acknowledgeAlert(alertId) {
  ensureShowcaseSeeded();
  const alert = state.alerts.find((a) => String(a._id) === String(alertId));
  if (!alert) return null;
  alert.status = 'ACKNOWLEDGED';
  alert.acknowledgedAt = new Date();
  const p = findUserById(alert.patient);
  return {
    ...alert,
    patient: p ? { _id: p._id, firstName: p.firstName, lastName: p.lastName } : null
  };
}

function getHealthData(patientId) {
  ensureShowcaseSeeded();
  return state.healthData
    .filter((h) => String(h.patient) === String(patientId))
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

function recordHealthData(payload, io) {
  ensureShowcaseSeeded();
  const entry = {
    _id: makeObjectId('65f4'),
    patient: payload.patientId,
    heartRate: Number(payload.heartRate),
    temperature: Number(payload.temperature),
    oxygenSaturation: Number(payload.oxygenSaturation),
    bloodPressure: payload.bloodPressure,
    isAbnormal:
      Number(payload.heartRate) > 120 ||
      Number(payload.heartRate) < 50 ||
      Number(payload.temperature) > 100.4 ||
      Number(payload.oxygenSaturation) < 90 ||
      Number(payload.bloodPressure?.systolic) > 140,
    timestamp: payload.timestamp ? new Date(payload.timestamp) : new Date()
  };
  state.healthData.unshift(entry);
  let alertsCreated = 0;
  if (entry.isAbnormal) {
    const doc = findUserById(SHOWCASE_IDS.doctor);
    const p = findUserById(payload.patientId);
    if (doc && p) {
      const alert = {
        _id: makeObjectId('65f7'),
        patient: p._id,
        doctor: doc._id,
        healthData: entry._id,
        type: entry.oxygenSaturation < 90 ? 'LOW_OXYGEN' : 'HIGH_TEMPERATURE',
        severity: 'HIGH',
        message: `Abnormal vitals recorded for ${p.firstName} ${p.lastName}`,
        value: entry.oxygenSaturation < 90 ? entry.oxygenSaturation : entry.temperature,
        threshold: entry.oxygenSaturation < 90 ? 90 : 100.4,
        status: 'ACTIVE',
        createdAt: new Date()
      };
      state.alerts.unshift(alert);
      alertsCreated = 1;
      if (io) {
        io.to(`doctor_${doc._id}`).emit('newAlert', { alert, patient: p, healthData: entry });
      }
    }
  }
  return { entry, alertsCreated };
}

function listAppointments(user) {
  ensureShowcaseSeeded();
  return state.appointments
    .filter((a) => {
      if (user.role === 'patient') return String(a.patient) === String(user._id);
      if (user.role === 'doctor') return String(a.doctor) === String(user._id);
      return true;
    })
    .map((a) => {
      const p = findUserById(a.patient);
      const d = findUserById(a.doctor);
      return {
        ...a,
        patient: p ? { _id: p._id, firstName: p.firstName, lastName: p.lastName, phone: p.phone, village: p.village } : a.patient,
        doctor: d ? { _id: d._id, firstName: d.firstName, lastName: d.lastName, specialization: d.specialization, hospital: d.hospital } : a.doctor
      };
    });
}

function listDoctors(verifiedFilter) {
  ensureShowcaseSeeded();
  return state.users
    .filter((u) => {
      if (u.role !== 'doctor') return false;
      if (verifiedFilter === 'true') return u.isVerified === true;
      if (verifiedFilter === 'false') return u.isVerified === false;
      return true;
    })
    .map((d) => ({
      _id: d._id,
      firstName: d.firstName,
      lastName: d.lastName,
      specialization: d.specialization,
      hospital: d.hospital,
      consultationFee: d.consultationFee,
      availableDays: d.availableDays,
      isVerified: d.isVerified
    }));
}

function getDoctorQueue(doctorId) {
  ensureShowcaseSeeded();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const queue = {};
  state.appointments
    .filter(
      (a) =>
        String(a.doctor) === String(doctorId) &&
        new Date(a.date) >= today &&
        ['scheduled', 'in-progress'].includes(a.status)
    )
    .forEach((a) => {
      const p = findUserById(a.patient);
      const dateKey = new Date(a.date).toISOString().split('T')[0];
      if (!queue[dateKey]) queue[dateKey] = [];
      queue[dateKey].push({
        ...a,
        patient: p ? { _id: p._id, firstName: p.firstName, lastName: p.lastName, phone: p.phone, village: p.village, age: p.age, gender: p.gender } : a.patient
      });
    });
  return queue;
}

function listPrescriptions(user, queryPatientId) {
  ensureShowcaseSeeded();
  return state.prescriptions
    .filter((rx) => {
      if (user.role === 'patient') return String(rx.patient) === String(user._id);
      if (user.role === 'doctor') return String(rx.doctor) === String(user._id);
      if (user.role === 'admin') return !queryPatientId || String(rx.patient) === String(queryPatientId);
      return false;
    })
    .map((rx) => {
      const p = findUserById(rx.patient);
      const d = findUserById(rx.doctor);
      return {
        ...rx,
        patient: p ? { _id: p._id, firstName: p.firstName, lastName: p.lastName, phone: p.phone, village: p.village } : rx.patient,
        doctor: d ? { _id: d._id, firstName: d.firstName, lastName: d.lastName, specialization: d.specialization, hospital: d.hospital } : rx.doctor
      };
    });
}

function saveFallbackPrescription(doc) {
  ensureShowcaseSeeded();
  const entry = { _id: makeObjectId('65f6'), ...doc, createdAt: new Date() };
  state.prescriptions.unshift(entry);
  return entry;
}

function listConsultations(role, userId) {
  ensureShowcaseSeeded();
  if (role === 'doctor') {
    return state.consultations
      .filter((c) => String(c.doctor) === String(userId))
      .map((c) => {
        const p = findUserById(c.patient);
        const name = p ? `${p.firstName} ${p.lastName}`.trim() : 'Patient';
        return { ...c, patientName: name, patient: p ? { _id: p._id, firstName: p.firstName, lastName: p.lastName } : c.patient };
      });
  }
  return state.consultations
    .filter((c) => String(c.patient) === String(userId))
    .map((c) => {
      const d = findUserById(c.doctor);
      const name = d ? `${d.firstName} ${d.lastName}`.trim() : 'Doctor';
      return { ...c, doctorName: name, doctor: d ? { _id: d._id, firstName: d.firstName, lastName: d.lastName, specialization: d.specialization } : c.doctor };
    });
}

function createConsultation({ patientId, doctorId, description, photoUrl }) {
  ensureShowcaseSeeded();
  const docId = doctorId || SHOWCASE_IDS.doctor;
  const entry = {
    _id: makeObjectId('65f5'),
    patient: patientId,
    doctor: docId,
    description,
    photoUrl: photoUrl || null,
    reply: '',
    hasReply: false,
    hasNewReply: false,
    isRead: false,
    createdAt: new Date()
  };
  state.consultations.unshift(entry);
  return entry;
}

function replyConsultation(id, doctorId, reply) {
  ensureShowcaseSeeded();
  const c = state.consultations.find((item) => String(item._id) === String(id) && String(item.doctor) === String(doctorId));
  if (!c) return null;
  c.reply = reply;
  c.hasReply = true;
  c.hasNewReply = true;
  return c;
}

function listPharmacies() {
  ensureShowcaseSeeded();
  return [...state.pharmacies].sort((a, b) => (b.rating || 0) - (a.rating || 0));
}

function listStock(pharmacyId) {
  ensureShowcaseSeeded();
  return state.stocks
    .filter((s) => String(s.pharmacy) === String(pharmacyId))
    .sort((a, b) => a.medicineName.localeCompare(b.medicineName));
}

function getStockAndPharmacies() {
  ensureShowcaseSeeded();
  return { stock_items: [...state.stocks], pharmacies: [...state.pharmacies] };
}

function upsertStock(payload) {
  ensureShowcaseSeeded();
  const existing = state.stocks.find(
    (s) => String(s.pharmacy) === String(payload.pharmacy) && s.medicineName === payload.medicineName
  );
  if (existing) {
    existing.quantity += Number(payload.quantity || 0);
    existing.unitPrice = payload.unitPrice;
    existing.expiryDate = payload.expiryDate;
    existing.batchNumber = payload.batchNumber;
    existing.manufacturer = payload.manufacturer;
    return existing;
  }
  const created = {
    _id: makeObjectId('65f3'),
    isAvailable: true,
    minStockLevel: payload.minStockLevel || 20,
    ...payload
  };
  state.stocks.push(created);
  return created;
}

function listRestockOrders(pharmacyId) {
  ensureShowcaseSeeded();
  return state.restockOrders
    .filter((o) => String(o.pharmacy) === String(pharmacyId))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function createRestockOrder({ pharmacy, supplier, items, notes }) {
  ensureShowcaseSeeded();
  const normalizedItems = (items || [])
    .filter((i) => i && i.medicineName && Number(i.quantity) > 0)
    .map((i) => ({
      medicineName: String(i.medicineName).trim(),
      category: i.category || 'tablet',
      quantity: Number(i.quantity),
      wholesalePrice: Number(i.wholesalePrice || 5),
      unitPrice: Number(i.unitPrice || Number(i.wholesalePrice || 5) * 1.25),
      manufacturer: i.manufacturer || 'Jan Aushadhi Wholesale'
    }));

  const totalCost = Number(
    normalizedItems.reduce((sum, i) => sum + i.quantity * i.wholesalePrice, 0).toFixed(2)
  );

  const order = {
    _id: makeObjectId('65fa'),
    pharmacy: String(pharmacy || '1'),
    supplier: supplier || 'Punjab Jan Aushadhi & Medical Depot',
    items: normalizedItems,
    totalCost,
    status: 'ordered',
    notes: notes || '',
    createdAt: new Date()
  };
  state.restockOrders.unshift(order);
  return order;
}

function receiveRestockOrder(orderId) {
  ensureShowcaseSeeded();
  const order = state.restockOrders.find((o) => String(o._id) === String(orderId));
  if (!order) return null;
  if (order.status === 'received') return order;

  order.status = 'received';
  order.receivedAt = new Date();
  const expiryDefault = new Date(Date.now() + 365 * 86400 * 1000);
  order.items.forEach((item) => {
    upsertStock({
      pharmacy: order.pharmacy,
      medicineName: item.medicineName,
      category: item.category || 'tablet',
      quantity: item.quantity,
      unitPrice: item.unitPrice || Number((item.wholesalePrice * 1.25).toFixed(2)),
      expiryDate: expiryDefault,
      batchNumber: `RST-${String(Date.now()).slice(-4)}`,
      manufacturer: item.manufacturer || 'Jan Aushadhi Wholesale',
      minStockLevel: 20
    });
  });
  return order;
}

function listPatientsForVideoCall() {
  ensureShowcaseSeeded();
  return state.users
    .filter((u) => u.role === 'patient')
    .slice(0, 20)
    .map((p) => ({
      name: `${p.firstName} ${p.lastName}`.trim(),
      phone: p.phone,
      village: p.village
    }));
}

function findPatientByPhone(patientPhone) {
  ensureShowcaseSeeded();
  const normalized = String(patientPhone || '').replace(/\D/g, '');
  const patients = state.users.filter((u) => u.role === 'patient');
  let match = patients.find((p) => p.phone === patientPhone || p.phone === normalized);
  if (!match && normalized.length >= 10) {
    const last10 = normalized.slice(-10);
    match = patients.find((p) => String(p.phone || '').replace(/\D/g, '').endsWith(last10));
  }
  return match || null;
}

function createVideoCall({ doctorId, patientPhone, io }) {
  ensureShowcaseSeeded();
  const doctor = findUserById(doctorId);
  if (!doctor || doctor.role !== 'doctor') {
    return { error: 'Only doctors can start calls', status: 403 };
  }
  const patient = findPatientByPhone(patientPhone);
  if (!patient) {
    return { error: 'Patient not found with this phone number', status: 404 };
  }

  const roomId = crypto.randomUUID();
  const call = {
    _id: makeObjectId('65fb'),
    doctorId: doctor._id,
    patientId: patient._id,
    roomId,
    status: 'pending',
    createdAt: new Date()
  };
  state.videoCalls.unshift(call);

  const callData = {
    callId: call._id,
    roomId,
    doctor: {
      name: `${doctor.firstName} ${doctor.lastName}`.trim(),
      specialization: doctor.specialization || 'General Medicine'
    }
  };
  if (io) {
    io.to(`patient_${patient._id}`).emit('incomingCall', callData);
  }

  return {
    call,
    patient: { name: `${patient.firstName} ${patient.lastName}`.trim(), phone: patient.phone }
  };
}

function getPendingVideoCallForPatient(patientId) {
  ensureShowcaseSeeded();
  const call = state.videoCalls.find(
    (c) => String(c.patientId) === String(patientId) && c.status === 'pending'
  );
  if (!call) return null;
  const doctor = findUserById(call.doctorId);
  return {
    callId: call._id,
    roomId: call.roomId,
    doctor: {
      name: doctor ? `${doctor.firstName} ${doctor.lastName}`.trim() : 'Nabha Doctor',
      specialization: doctor?.specialization || 'General Medicine'
    }
  };
}

function respondVideoCall({ callId, patientId, response, io }) {
  ensureShowcaseSeeded();
  const call = state.videoCalls.find((c) => String(c._id) === String(callId));
  if (!call) return { error: 'Call not found', status: 404 };
  if (String(call.patientId) !== String(patientId)) {
    return { error: 'Unauthorized - not your call', status: 403 };
  }
  if (response === 'accept') {
    call.status = 'active';
    call.startTime = new Date();
  } else {
    call.status = 'rejected';
  }
  if (io) {
    io.to(`doctor_${call.doctorId}`).emit('callResponse', {
      callId: call._id,
      response,
      roomId: call.roomId
    });
  }
  return { call };
}

function endVideoCall({ callId, userId, io }) {
  ensureShowcaseSeeded();
  const call = state.videoCalls.find((c) => String(c._id) === String(callId));
  if (!call) return { error: 'Call not found', status: 404 };
  if (String(call.doctorId) !== String(userId) && String(call.patientId) !== String(userId)) {
    return { error: 'Unauthorized', status: 403 };
  }
  call.status = 'ended';
  call.endTime = new Date();
  const otherUserId = String(call.doctorId) === String(userId) ? call.patientId : call.doctorId;
  const userType = String(call.doctorId) === String(userId) ? 'patient' : 'doctor';
  if (io) {
    io.to(`${userType}_${otherUserId}`).emit('callEnded', { callId: call._id });
  }
  return { call };
}

function updateStock(stockId, patch) {
  ensureShowcaseSeeded();
  const item = state.stocks.find((s) => String(s._id) === String(stockId));
  if (!item) return null;
  if (patch.quantity !== undefined) item.quantity = patch.quantity;
  if (patch.unitPrice !== undefined) item.unitPrice = patch.unitPrice;
  if (patch.isAvailable !== undefined) item.isAvailable = patch.isAvailable;
  return item;
}

function listOrders(user) {
  ensureShowcaseSeeded();
  return state.orders
    .filter((o) => {
      if (user.role === 'pharmacist') return o.status === 'pending' || String(o.acceptedBy) === String(user._id);
      if (user.role === 'patient') return String(o.patientId) === String(user._id);
      return o.status === 'pending';
    })
    .map((o) => {
      const p = findUserById(o.patientId);
      return {
        ...o,
        patientId: p ? { _id: p._id, name: p.fullName, phone: p.phone } : o.patientId
      };
    });
}

function createOrder(payload, io) {
  ensureShowcaseSeeded();
  const order = {
    _id: makeObjectId('65f8'),
    ...payload,
    status: 'pending',
    createdAt: new Date()
  };
  state.orders.unshift(order);
  const p = findUserById(payload.patientId);
  const populated = {
    ...order,
    patientId: p ? { _id: p._id, name: p.fullName, phone: p.phone } : payload.patientId
  };
  if (io) io.emit('newOrder', populated);
  return populated;
}

function updateOrderStatus(orderId, status, pharmacistId, io) {
  ensureShowcaseSeeded();
  const order = state.orders.find((o) => String(o._id) === String(orderId));
  if (!order) return null;
  order.status = status;
  if (pharmacistId && status === 'accepted') {
    order.acceptedBy = pharmacistId;
    order.acceptedAt = new Date();
  }
  const p = findUserById(order.patientId);
  const populated = {
    ...order,
    patientId: p ? { _id: p._id, name: p.fullName, phone: p.phone } : order.patientId
  };
  if (io) io.emit('orderStatusUpdated', populated);
  return populated;
}

function deleteStock(stockId) {
  ensureShowcaseSeeded();
  const idx = state.stocks.findIndex((s) => String(s._id) === String(stockId));
  if (idx === -1) return false;
  state.stocks.splice(idx, 1);
  return true;
}

module.exports = {
  SHOWCASE_IDS,
  SHOWCASE_ACCOUNTS,
  isDatabaseConnected,
  ensureShowcaseSeeded,
  ensureShowcaseEnvironment,
  findUserById,
  findUserByContactAndRole,
  registerFallbackUser,
  buildPatientContext,
  createCriticalTriageAlert,
  listDoctorAlerts,
  acknowledgeAlert,
  getHealthData,
  recordHealthData,
  listAppointments,
  listDoctors,
  getDoctorQueue,
  listPrescriptions,
  saveFallbackPrescription,
  listConsultations,
  createConsultation,
  replyConsultation,
  listPharmacies,
  listStock,
  getStockAndPharmacies,
  upsertStock,
  updateStock,
  deleteStock,
  listRestockOrders,
  createRestockOrder,
  receiveRestockOrder,
  listPatientsForVideoCall,
  createVideoCall,
  getPendingVideoCallForPatient,
  respondVideoCall,
  endVideoCall,
  listOrders,
  createOrder,
  updateOrderStatus
};
