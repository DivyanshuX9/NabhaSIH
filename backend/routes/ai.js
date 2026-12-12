const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { auth, authorize } = require('../middleware/auth');
const { getJwtSecret } = require('../config/env');
const aiClient = require('../services/aiClient');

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
    const user = await User.findById(decoded.userId).select('-password');
    if (!user) {
      return res.status(401).json({ success: false, message: 'Token is not valid' });
    }
    req.user = user;
    return next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Token is not valid' });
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
    const result = await aiClient.triage({
      patient_id: boundPatientId,
      query,
      language: typeof req.body?.language === 'string' ? req.body.language : 'auto',
      history: Array.isArray(req.body?.history) ? req.body.history : []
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
    const result = await aiClient.getSoapBrief({
      patient_id: patientId,
      appointment_id: req.body?.appointmentId ? String(req.body.appointmentId).trim() : null,
      doctor_id: String(req.user._id)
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

module.exports = router;
