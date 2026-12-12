const express = require('express');
const router = express.Router();
const VideoCall = require('../models/VideoCall');
const User = require('../models/User');
const { auth } = require('../middleware/auth');
const showcaseStore = require('../services/showcaseStore');
const crypto = require('crypto');

// Get available patients
router.get('/patients', auth, async (req, res) => {
  try {
    if (!showcaseStore.isDatabaseConnected()) {
      return res.json({ success: true, patients: showcaseStore.listPatientsForVideoCall() });
    }

    const patients = await User.find({ role: 'patient' })
      .select('firstName lastName phone village')
      .limit(20);

    res.json({
      success: true,
      patients: patients.map((p) => ({
        name: `${p.firstName} ${p.lastName}`,
        phone: p.phone,
        village: p.village
      }))
    });
  } catch (error) {
    console.error('Error fetching patients:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get latest pending incoming call for logged-in patient (low-bandwidth polling fallback)
router.get('/pending', auth, async (req, res) => {
  try {
    if (!showcaseStore.isDatabaseConnected()) {
      const pending = showcaseStore.getPendingVideoCallForPatient(req.user._id);
      return res.json({ success: true, call: pending });
    }

    const call = await VideoCall.findOne({ patientId: req.user._id, status: 'pending' })
      .sort({ createdAt: -1 })
      .populate('doctorId', 'firstName lastName specialization');

    if (!call) {
      return res.json({ success: true, call: null });
    }

    return res.json({
      success: true,
      call: {
        callId: call._id,
        roomId: call.roomId,
        doctor: {
          name: call.doctorId
            ? `${call.doctorId.firstName} ${call.doctorId.lastName}`
            : 'Nabha Doctor',
          specialization: call.doctorId?.specialization || 'General Medicine'
        }
      }
    });
  } catch (error) {
    console.error('Error checking pending call:', error);
    return res.status(500).json({ message: 'Server error' });
  }
});

// Start a video call
router.post('/start', auth, async (req, res) => {
  try {
    const { patientPhone } = req.body;
    if (!patientPhone) {
      return res.status(400).json({ message: 'Patient phone number is required' });
    }

    const io = req.app.get('io');
    if (!showcaseStore.isDatabaseConnected()) {
      const result = showcaseStore.createVideoCall({
        doctorId: req.user._id,
        patientPhone,
        io
      });
      if (result.error) {
        return res.status(result.status || 400).json({ message: result.error });
      }
      return res.json({
        success: true,
        callId: result.call._id,
        roomId: result.call.roomId,
        patient: result.patient
      });
    }

    const doctorId = req.user._id;
    const doctor = await User.findById(doctorId);
    if (!doctor || doctor.role !== 'doctor') {
      return res.status(403).json({ message: 'Only doctors can start calls' });
    }

    const normalizedPhone = patientPhone.replace(/\D/g, '');
    let patient = await User.findOne({
      phone: { $in: [patientPhone, normalizedPhone] },
      role: 'patient'
    });

    if (!patient && normalizedPhone.length >= 10) {
      const last10Digits = normalizedPhone.slice(-10);
      patient = await User.findOne({
        phone: { $regex: last10Digits + '$' },
        role: 'patient'
      });
    }

    if (!patient) {
      return res.status(404).json({ message: 'Patient not found with this phone number' });
    }

    const roomId = crypto.randomUUID();
    const videoCall = new VideoCall({
      doctorId,
      patientId: patient._id,
      roomId,
      status: 'pending'
    });
    await videoCall.save();

    const callData = {
      callId: videoCall._id,
      roomId,
      doctor: {
        name: `${doctor.firstName} ${doctor.lastName}`,
        specialization: doctor.specialization
      }
    };

    if (io) {
      io.to(`patient_${patient._id}`).emit('incomingCall', callData);
    }

    res.json({
      success: true,
      callId: videoCall._id,
      roomId,
      patient: {
        name: `${patient.firstName} ${patient.lastName}`,
        phone: patient.phone
      }
    });
  } catch (error) {
    console.error('Error starting video call:', error);
    res.status(500).json({ message: error.message || 'Server error' });
  }
});

// Accept/Reject call
router.post('/respond', auth, async (req, res) => {
  try {
    const { callId, response } = req.body;
    const patientId = req.user._id;
    const io = req.app.get('io');

    if (!showcaseStore.isDatabaseConnected()) {
      const result = showcaseStore.respondVideoCall({ callId, patientId, response, io });
      if (result.error) {
        return res.status(result.status || 400).json({ message: result.error });
      }
      return res.json({ success: true, roomId: result.call.roomId });
    }

    const videoCall = await VideoCall.findById(callId).populate('doctorId');
    if (!videoCall) {
      return res.status(404).json({ message: 'Call not found' });
    }

    if (String(videoCall.patientId) !== String(patientId)) {
      return res.status(403).json({ message: 'Unauthorized - not your call' });
    }

    if (response === 'accept') {
      videoCall.status = 'active';
      videoCall.startTime = new Date();
    } else {
      videoCall.status = 'rejected';
    }
    await videoCall.save();

    if (io && videoCall.doctorId) {
      io.to(`doctor_${videoCall.doctorId._id}`).emit('callResponse', {
        callId,
        response,
        roomId: videoCall.roomId
      });
    }

    res.json({ success: true, roomId: videoCall.roomId });
  } catch (error) {
    console.error('Error responding to call:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// End call
router.post('/end', auth, async (req, res) => {
  try {
    const { callId } = req.body;
    const userId = String(req.user._id);
    const io = req.app.get('io');

    if (!showcaseStore.isDatabaseConnected()) {
      const result = showcaseStore.endVideoCall({ callId, userId, io });
      if (result.error) {
        return res.status(result.status || 400).json({ message: result.error });
      }
      return res.json({ success: true });
    }

    const videoCall = await VideoCall.findById(callId);
    if (!videoCall) {
      return res.status(404).json({ message: 'Call not found' });
    }

    if (String(videoCall.doctorId) !== userId && String(videoCall.patientId) !== userId) {
      return res.status(403).json({ message: 'Unauthorized' });
    }

    videoCall.status = 'ended';
    videoCall.endTime = new Date();
    await videoCall.save();

    const otherUserId = String(videoCall.doctorId) === userId ? videoCall.patientId : videoCall.doctorId;
    const userType = String(videoCall.doctorId) === userId ? 'patient' : 'doctor';
    if (io) {
      io.to(`${userType}_${otherUserId}`).emit('callEnded', { callId });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Error ending call:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
