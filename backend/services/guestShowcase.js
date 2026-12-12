const User = require('../models/User');
const HealthData = require('../models/HealthData');
const Prescription = require('../models/Prescription');
const Consultation = require('../models/Consultation');
const Appointment = require('../models/Appointment');
const Pharmacy = require('../models/Pharmacy');
const Stock = require('../models/Stock');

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

async function upsertShowcaseUser(spec) {
  let user = await User.findOne({
    $or: [{ email: spec.email }, { phone: spec.phone }]
  });
  if (!user) {
    user = new User(spec);
    await user.save();
  } else if (!user.isVerified) {
    user.isVerified = true;
    await user.save();
  }
  return user;
}

async function ensurePharmacyAndStockSeeded() {
  const pharmacyCount = await Pharmacy.countDocuments();
  if (pharmacyCount === 0) {
    await Pharmacy.insertMany([
      {
        name: 'King Pharmacy',
        address: 'Circular Road, Nabha, Punjab 147201',
        phone: '073553 22221',
        status: 'Open',
        hours: 'Open 24 hours',
        services: ['Prescription Medicines', 'OTC Drugs', 'Generic Substitutes', 'Home Delivery'],
        rating: 4.7,
        isOpen24Hours: true
      },
      {
        name: 'Jan Aushadhi Store',
        address: 'Civil Hospital Campus, Nabha, Punjab 147201',
        phone: '090418 39490',
        status: 'Open',
        hours: '8:00 AM - 8:00 PM',
        services: ['Generic Medicines', 'Essential Drugs'],
        rating: 4.6,
        isOpen24Hours: false
      }
    ]);
  }

  const stockCount = await Stock.countDocuments();
  if (stockCount === 0) {
    await Stock.insertMany([
      {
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
      }
    ]);
  }
}

async function ensureShowcaseDataForPatient(patientUser, doctorUser) {
  const existingVitals = await HealthData.countDocuments({ patient: patientUser._id });
  if (existingVitals === 0) {
    const now = Date.now();
    await HealthData.insertMany([
      {
        patient: patientUser._id,
        timestamp: new Date(now - 48 * 3600 * 1000),
        heartRate: 84,
        temperature: 99.1,
        oxygenSaturation: 96,
        bloodPressure: { systolic: 138, diastolic: 88 },
        deviceId: 'nabha-clinic-monitor'
      },
      {
        patient: patientUser._id,
        timestamp: new Date(now - 24 * 3600 * 1000),
        heartRate: 96,
        temperature: 100.6,
        oxygenSaturation: 94,
        bloodPressure: { systolic: 146, diastolic: 92 },
        deviceId: 'nabha-clinic-monitor'
      },
      {
        patient: patientUser._id,
        timestamp: new Date(now - 2 * 3600 * 1000),
        heartRate: 104,
        temperature: 101.4,
        oxygenSaturation: 93,
        bloodPressure: { systolic: 150, diastolic: 94 },
        deviceId: 'nabha-clinic-monitor'
      }
    ]);
  }

  let appointment = await Appointment.findOne({
    patient: patientUser._id,
    doctor: doctorUser._id
  });
  if (!appointment) {
    appointment = await Appointment.create({
      patient: patientUser._id,
      doctor: doctorUser._id,
      date: new Date(Date.now() + 2 * 3600 * 1000),
      time: '11:30 AM',
      type: 'video',
      status: 'scheduled',
      symptoms: '2-day fever (101.4°F), mild dizziness, elevated BP (150/94)'
    });
  }

  const existingRx = await Prescription.countDocuments({ patient: patientUser._id });
  if (existingRx === 0) {
    await Prescription.create({
      patient: patientUser._id,
      doctor: doctorUser._id,
      appointment: appointment._id,
      diagnosis: 'Type 2 Diabetes, Essential Hypertension & Acute Viral Fever',
      medicines: [
        {
          name: 'Metformin',
          dosage: '500mg',
          frequency: 'Twice daily',
          duration: '30 days',
          quantity: 60,
          instructions: 'After meals'
        },
        {
          name: 'Losartan',
          dosage: '50mg',
          frequency: 'Once daily',
          duration: '30 days',
          quantity: 30,
          instructions: 'Morning with water'
        },
        {
          name: 'Paracetamol',
          dosage: '500mg',
          frequency: 'As needed (SOS)',
          duration: '5 days',
          quantity: 10,
          instructions: 'For fever > 100°F; max 3 tablets/day'
        }
      ],
      notes: 'Monitor blood pressure and temperature twice daily; avoid self-medicating NSAIDs.',
      status: 'active'
    });
  }

  const existingConsults = await Consultation.countDocuments({ patient: patientUser._id });
  if (existingConsults === 0) {
    await Consultation.create({
      patient: patientUser._id,
      doctor: doctorUser._id,
      description: 'Feeling mild fever and weakness for 2 days; occasional dizziness on standing.',
      reply: 'Stay hydrated with ORS, monitor temperature and BP, and join scheduled video consult.',
      hasReply: true,
      isRead: false
    });
  }
}

async function ensureShowcaseEnvironment(role) {
  const [patientUser, doctorUser, pharmacistUser] = await Promise.all([
    upsertShowcaseUser(SHOWCASE_ACCOUNTS.patient),
    upsertShowcaseUser(SHOWCASE_ACCOUNTS.doctor),
    upsertShowcaseUser(SHOWCASE_ACCOUNTS.pharmacist)
  ]);

  await Promise.all([
    ensureShowcaseDataForPatient(patientUser, doctorUser),
    ensurePharmacyAndStockSeeded()
  ]);

  const activeUser =
    role === 'doctor'
      ? doctorUser
      : role === 'pharmacist'
      ? pharmacistUser
      : patientUser;

  return {
    activeUser,
    showcasePatientId: String(patientUser._id),
    showcaseDoctorId: String(doctorUser._id)
  };
}

module.exports = {
  SHOWCASE_ACCOUNTS,
  ensureShowcaseEnvironment
};
