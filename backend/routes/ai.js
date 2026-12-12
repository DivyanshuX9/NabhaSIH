const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const HealthData = require('../models/HealthData');
const Prescription = require('../models/Prescription');
const Consultation = require('../models/Consultation');
const OnlinePrescription = require('../models/OnlinePrescription');
const Alert = require('../models/Alert');
const Appointment = require('../models/Appointment');
const { auth, authorize } = require('../middleware/auth');
const { getJwtSecret } = require('../config/env');
const aiClient = require('../services/aiClient');
const showcaseStore = require('../services/showcaseStore');

const router = express.Router();

const EMERGENCY_KEYWORDS = [
  'chest pain',
  'shortness of breath',
  'difficulty breathing',
  'can\'t breathe',
  'cannot breathe',
  'unconscious',
  'seizure',
  'severe bleeding',
  'stroke',
  'heart attack',
  'सीने में दर्द',
  'सांस लेने में तकलीफ',
  'ਛਾਤੀ ਵਿੱਚ ਦਰਦ',
  'ਸਾਹ ਲੈਣ ਵਿੱਚ ਤਕਲੀਫ਼'
];

function isEmergencyFallbackQuery(query) {
  const lowered = String(query || '').toLowerCase();
  return EMERGENCY_KEYWORDS.some((kw) => lowered.includes(kw));
}

async function optionalStrictAuth(req, res, next) {
  const authHeader = req.header('Authorization');
  if (authHeader === undefined) {
    req.user = null;
    return next();
  }

  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : authHeader.trim();

  if (!token) {
    return res.status(401).json({ success: false, message: 'Token is not valid' });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    const user = showcaseStore.isDatabaseConnected()
      ? await User.findById(decoded.userId).select('-password')
      : showcaseStore.findUserById(decoded.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Token is not valid' });
    }
    req.user = user;
    return next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Token is not valid' });
  }
}

async function buildPatientContext(patientId) {
  if (!patientId || !mongoose.Types.ObjectId.isValid(patientId)) return null;
  if (!showcaseStore.isDatabaseConnected()) {
    return showcaseStore.buildPatientContext(patientId);
  }
  try {
    const patient = await User.findById(patientId).select('firstName lastName age gender village').lean();
    if (!patient) return null;
    const [health_data, prescriptions, consultations, online_prescriptions, appointments] = await Promise.all([
      HealthData.find({ patient: patientId }).sort({ timestamp: -1, createdAt: -1 }).limit(5).lean(),
      Prescription.find({ patient: patientId }).sort({ createdAt: -1 }).limit(5).lean(),
      Consultation.find({ patient: patientId }).sort({ createdAt: -1 }).limit(5).lean(),
      OnlinePrescription.find({ patientId }).sort({ createdAt: -1 }).limit(5).lean(),
      Appointment.find({ patient: patientId }).sort({ createdAt: -1 }).limit(5).lean()
    ]);
    return { patient, health_data, prescriptions, consultations, online_prescriptions, appointments };
  } catch (err) {
    console.warn('Could not build patient context:', err.message);
    return null;
  }
}

async function forwardCriticalTriageToDoctors({ patientId, query, triageResult, io }) {
  if (!patientId || !triageResult?.red_flag) return null;
  if (!showcaseStore.isDatabaseConnected()) {
    return showcaseStore.createCriticalTriageAlert({ patientId, query, triageResult, io });
  }

  try {
    const patient = await User.findById(patientId).select('-password');
    if (!patient) return null;

    // Prioritize doctor from patient's recent/scheduled appointment
    const recentAppt = await Appointment.findOne({ patient: patient._id }).sort({ createdAt: -1 });
    let doctors = await User.find({ role: 'doctor' }).select('-password');
    if (!doctors.length) return null;

    if (recentAppt?.doctor) {
      const assigned = doctors.find((d) => String(d._id) === String(recentAppt.doctor));
      if (assigned) {
        doctors = [assigned, ...doctors.filter((d) => String(d._id) !== String(assigned._id))];
      }
    }

    let latestHealth = await HealthData.findOne({ patient: patient._id }).sort({ timestamp: -1, createdAt: -1 });
    const reported = triageResult?.clinical_checks?.reported_vitals || {};
    if (!latestHealth) {
      latestHealth = await HealthData.create({
        patient: patient._id,
        heartRate: Number(reported.heartRate || 105),
        temperature: Number(reported.temperature || 99.5),
        oxygenSaturation: Number(reported.oxygenSaturation || 95),
        bloodPressure: reported.bloodPressure || { systolic: 130, diastolic: 85 },
        deviceId: 'ai-triage-escalation'
      });
    }

    const patientName = `${patient.firstName || ''} ${patient.lastName || ''}`.trim() || 'Patient';
    const reasons = (triageResult.red_flag_reasons || []).join('; ') || 'Critical triage indicator';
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

    const primaryDoc = doctors[0];
    const alert = await Alert.create({
      patient: patient._id,
      doctor: primaryDoc._id,
      healthData: latestHealth._id,
      type: alertType,
      severity: triageResult.urgency === 'emergency' ? 'CRITICAL' : 'HIGH',
      message: `🚨 AI Triage (${String(triageResult.urgency).toUpperCase()}) — ${patientName}: ${reasons} | Query: "${String(query).slice(0, 120)}"`,
      value,
      threshold,
      status: 'ACTIVE'
    });

    if (io) {
      doctors.forEach((doc) => {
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
  } catch (err) {
    console.error('Critical triage forwarding error:', err.message);
    return null;
  }
}

router.get('/health', async (req, res) => {
  try {
    const health = await aiClient.checkHealth();
    return res.json({
      success: true,
      ...health
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      code: 'AI_SERVICE_UNAVAILABLE',
      status: 'unavailable',
      message: error.message
    });
  }
});

router.post('/triage', optionalStrictAuth, async (req, res) => {
  const rawQuery = req.body?.query;
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!query) {
    return res.status(400).json({ success: false, message: 'Query is required' });
  }

  let boundPatientId = null;
  if (req.user) {
    if (req.user.role === 'patient') {
      boundPatientId = String(req.user._id);
    } else if (req.user.role === 'doctor' || req.user.role === 'admin') {
      boundPatientId = req.body?.patientId ? String(req.body.patientId).trim() || null : null;
    }
  }

  try {
    const patientContext = await buildPatientContext(boundPatientId);
    const result = await aiClient.triage({
      patient_id: boundPatientId,
      query,
      language: typeof req.body?.language === 'string' ? req.body.language : 'auto',
      history: Array.isArray(req.body?.history) ? req.body.history : [],
      ...(patientContext ? { patient_context: patientContext } : {})
    });

    let forwarded = null;
    if (result?.red_flag && (result.urgency === 'emergency' || result.urgency === 'urgent') && boundPatientId) {
      forwarded = await forwardCriticalTriageToDoctors({
        patientId: boundPatientId,
        query,
        triageResult: result,
        io: req.app.get('io') || req.io
      });
    }

    return res.json({
      success: true,
      data: {
        ...result,
        doctor_forwarded: Boolean(forwarded),
        forwarded_doctor: forwarded ? forwarded.doctor : null,
        alert_id: forwarded ? forwarded.alertId : null
      }
    });
  } catch (error) {
    if (!error.isUnavailable) {
      return res.status(error.status || 400).json({
        success: false,
        message: error.message,
        details: error.details
      });
    }

    const emergency = isEmergencyFallbackQuery(query);
    return res.status(503).json({
      success: false,
      code: 'AI_SERVICE_UNAVAILABLE',
      message: 'Clinical triage service unavailable',
      fallback: {
        urgency: emergency ? 'emergency' : 'routine',
        emergency_number: '108',
        guidance: emergency
          ? 'Possible emergency symptoms detected. Please call 108 immediately or visit Nabha Civil Hospital Emergency.'
          : 'AI triage service is temporarily unavailable. Monitor symptoms, stay hydrated, and consult a Nabha doctor or call 108 if symptoms worsen.'
      }
    });
  }
});

router.post('/soap-brief', auth, authorize('doctor', 'admin'), async (req, res) => {
  const rawPatientId = req.body?.patientId;
  const patientId = typeof rawPatientId === 'string' ? rawPatientId.trim() : '';
  if (!patientId) {
    return res.status(400).json({ success: false, message: 'patientId is required' });
  }

  try {
    const patientContext = await buildPatientContext(patientId);
    const result = await aiClient.getSoapBrief({
      patient_id: patientId,
      appointment_id: req.body?.appointmentId ? String(req.body.appointmentId).trim() : null,
      doctor_id: String(req.user._id),
      ...(patientContext ? { patient_context: patientContext } : {})
    });

    return res.json({
      success: true,
      data: result
    });
  } catch (error) {
    if (!error.isUnavailable) {
      return res.status(error.status || 400).json({
        success: false,
        message: error.message,
        details: error.details
      });
    }

    return res.status(503).json({
      success: false,
      code: 'AI_SERVICE_UNAVAILABLE',
      message: 'SOAP brief service unavailable'
    });
  }
});

router.get('/eval-summary', async (req, res) => {
  try {
    const summary = await aiClient.getEvalSummary();
    return res.json({
      success: true,
      data: summary
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      code: 'AI_SERVICE_UNAVAILABLE',
      message: error.message || 'Evaluation summary unavailable'
    });
  }
});

module.exports = router;
