const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const router = express.Router();
const { auth, authorize } = require('../middleware/auth');
const Prescription = require('../models/Prescription');
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const ocrService = require('../services/ocrService');
const aiClient = require('../services/aiClient');
const { extractAndMatchFromMongo } = require('../services/prescriptionStockFallback');
const showcaseStore = require('../services/showcaseStore');

require('dotenv').config();

function isCloudinaryConfigured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
}

if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'), false);
    }
  }
});

function handleImageUpload(req, res, next) {
  upload.single('image')(req, res, (err) => {
    if (err) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'Image file is too large (maximum 5MB)'
          : err.message || 'Invalid image upload';
      return res.status(400).json({ success: false, message });
    }
    return next();
  });
}

const uploadToCloudinary = (buffer) => {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        resource_type: 'image',
        folder: 'prescriptions',
        transformation: [
          { width: 1000, height: 1000, crop: 'limit' },
          { quality: 'auto' }
        ]
      },
      (error, result) => {
        if (error) {
          reject(new Error(`Cloudinary upload failed: ${error.message}`));
        } else {
          resolve(result);
        }
      }
    );

    uploadStream.end(buffer);
  });
};

function mapAiMedicines(aiMedicines) {
  if (!Array.isArray(aiMedicines)) return [];
  return aiMedicines.map((m) => {
    const unitPrice =
      m.unit_price !== undefined && m.unit_price !== null && Number.isFinite(Number(m.unit_price))
        ? Number(m.unit_price)
        : null;
    const availability = m.availability || 'Not Available';
    const priceDisplay =
      m.price_display ||
      (unitPrice !== null ? `₹${unitPrice.toFixed(2)}` : 'Unavailable');

    return {
      name: m.name,
      extractedRaw: m.extracted_raw || m.name,
      dosage: m.dosage || '',
      frequency: m.frequency || '',
      duration: m.duration || '',
      quantity: Number.isFinite(Number(m.quantity)) && Number(m.quantity) > 0 ? Number(m.quantity) : 1,
      unitPrice,
      price: priceDisplay,
      availability,
      pharmacyName: m.pharmacy_name || null,
      pharmacyId: m.pharmacy_id != null ? String(m.pharmacy_id) : null,
      stockQuantity: Number.isFinite(Number(m.stock_quantity)) ? Number(m.stock_quantity) : 0,
      substitutes: Array.isArray(m.substitutes) ? m.substitutes : []
    };
  });
}

// Get prescriptions for current user
router.get('/', auth, async (req, res) => {
  try {
    if (!showcaseStore.isDatabaseConnected()) {
      return res.json(showcaseStore.listPrescriptions(req.user, req.query.patientId));
    }

    let query = {};
    if (req.user.role === 'patient') {
      query.patient = req.user._id;
    } else if (req.user.role === 'doctor') {
      query.doctor = req.user._id;
    } else if (req.user.role === 'admin') {
      if (req.query.patientId && mongoose.Types.ObjectId.isValid(req.query.patientId)) {
        query.patient = req.query.patientId;
      }
    } else {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const prescriptions = await Prescription.find(query)
      .populate('doctor', 'firstName lastName specialization hospital')
      .populate('patient', 'firstName lastName phone village')
      .sort({ createdAt: -1 });

    return res.json(prescriptions);
  } catch (error) {
    console.error('Get prescriptions error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get single prescription by ID
router.get('/:id', auth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid prescription ID' });
    }

    const prescription = await Prescription.findById(req.params.id)
      .populate('doctor', 'firstName lastName specialization hospital')
      .populate('patient', 'firstName lastName phone village');

    if (!prescription) {
      return res.status(404).json({ success: false, message: 'Prescription not found' });
    }

    const userId = String(req.user._id);
    const isPatient = prescription.patient && String(prescription.patient._id || prescription.patient) === userId;
    const isDoctor = prescription.doctor && String(prescription.doctor._id || prescription.doctor) === userId;
    const isAdmin = req.user.role === 'admin';

    if (!isPatient && !isDoctor && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    return res.json({ success: true, data: prescription });
  } catch (error) {
    console.error('Get prescription error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Create prescription (doctors and admins)
router.post('/', auth, authorize('doctor', 'admin'), async (req, res) => {
  try {
    const patientRef = req.body.patientId || req.body.patient;
    const appointmentRef = req.body.appointmentId || req.body.appointment;
    const { diagnosis, medicines, notes, status } = req.body;

    if (!patientRef || !mongoose.Types.ObjectId.isValid(patientRef)) {
      return res.status(400).json({ success: false, message: 'Valid patientId is required' });
    }
    if (typeof diagnosis !== 'string' || !diagnosis.trim()) {
      return res.status(400).json({ success: false, message: 'Diagnosis is required' });
    }
    if (!Array.isArray(medicines) || medicines.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one medicine is required' });
    }

    const patientUser = await User.findById(patientRef).select('_id');
    if (!patientUser) {
      return res.status(404).json({ success: false, message: 'Patient not found' });
    }

    let source = 'doctor_direct';
    let validAppointmentId;

    if (appointmentRef) {
      if (!mongoose.Types.ObjectId.isValid(appointmentRef)) {
        return res.status(400).json({ success: false, message: 'Invalid appointmentId' });
      }
      const appointment = await Appointment.findById(appointmentRef);
      if (!appointment) {
        return res.status(404).json({ success: false, message: 'Appointment not found' });
      }
      if (req.user.role !== 'admin' && String(appointment.doctor) !== String(req.user._id)) {
        return res.status(403).json({ success: false, message: 'Access denied for this appointment' });
      }
      if (String(appointment.patient) !== String(patientRef)) {
        return res.status(400).json({ success: false, message: 'Appointment does not match patientId' });
      }
      source = 'consultation';
      validAppointmentId = appointment._id;
    }

    const prescriptionData = {
      patient: patientRef,
      doctor: req.body.doctorId || req.user._id,
      source,
      diagnosis: diagnosis.trim(),
      medicines,
      notes,
      status: status || 'active'
    };
    if (validAppointmentId) {
      prescriptionData.appointment = validAppointmentId;
    }

    const prescription = new Prescription(prescriptionData);
    await prescription.save();

    const populated = await Prescription.findById(prescription._id)
      .populate('doctor', 'firstName lastName specialization hospital')
      .populate('patient', 'firstName lastName phone village');

    return res.status(201).json({
      success: true,
      message: 'Prescription created successfully',
      data: populated,
      prescription: populated
    });
  } catch (error) {
    console.error('Create prescription error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Extract text from uploaded prescription image or direct OCR text and match stock
router.post('/extract-text', auth, handleImageUpload, async (req, res) => {
  try {
    const bodyText =
      typeof req.body?.ocrText === 'string'
        ? req.body.ocrText.trim()
        : typeof req.body?.text === 'string'
          ? req.body.text.trim()
          : '';

    if (!req.file && !bodyText) {
      return res.status(400).json({
        success: false,
        message: 'No image file or ocrText provided'
      });
    }

    let imageUrl = null;
    let extractedText = '';

    if (req.file) {
      try {
        extractedText = await ocrService.extractText(req.file.buffer);
      } catch (ocrError) {
        console.error('Local OCR error:', ocrError.message);
        if (!bodyText) {
          return res.status(422).json({
            success: false,
            message: ocrError.message
          });
        }
      }

      if (isCloudinaryConfigured()) {
        try {
          const uploadResult = await uploadToCloudinary(req.file.buffer);
          imageUrl = uploadResult.secure_url;
        } catch (cloudError) {
          console.warn('Optional Cloudinary upload failed, continuing locally:', cloudError.message);
        }
      }
    }

    if (!extractedText && bodyText) {
      extractedText = bodyText;
    }

    let medicines = [];
    let summary = {
      total_extracted: 0,
      in_stock_count: 0,
      out_of_stock_count: 0,
      estimated_total_inr: 0
    };
    let mode = 'ocr_empty';
    let trace = null;

    if (extractedText.trim()) {
      try {
        let stock_items = [];
        let pharmacies = [];
        if (showcaseStore.isDatabaseConnected()) {
          const Stock = require('../models/Stock');
          const Pharmacy = require('../models/Pharmacy');
          [stock_items, pharmacies] = await Promise.all([
            Stock.find({}).lean(),
            Pharmacy.find({}).select('_id name address phone').lean()
          ]);
        } else {
          ({ stock_items, pharmacies } = showcaseStore.getStockAndPharmacies());
        }
        const aiResult = await aiClient.extractAndMatchPrescription({
          ocr_text: extractedText,
          patient_id: String(req.user._id),
          pharmacy_id: req.body?.pharmacyId ? String(req.body.pharmacyId) : null,
          stock_items,
          pharmacies
        });

        medicines = mapAiMedicines(aiResult.medicines);
        summary = aiResult.summary || {
          total_extracted: medicines.length,
          in_stock_count: medicines.filter(
            (m) => m.availability === 'In Stock' || m.availability === 'Limited Stock'
          ).length,
          out_of_stock_count: medicines.filter(
            (m) => m.availability === 'Out of Stock' || m.availability === 'Not Available'
          ).length,
          estimated_total_inr: Number(
            medicines
              .reduce((acc, m) => acc + (m.unitPrice != null ? m.unitPrice * (m.quantity || 1) : 0), 0)
              .toFixed(2)
          )
        };
        mode = aiResult.mode || 'ai_service';
        trace = aiResult.trace || null;
      } catch (aiError) {
        if (!aiError.isUnavailable) {
          return res.status(aiError.status || 400).json({
            success: false,
            message: aiError.message,
            details: aiError.details
          });
        }

        const fallbackResult = await extractAndMatchFromMongo(extractedText, {
          pharmacyId: req.body?.pharmacyId ? String(req.body.pharmacyId) : null
        });
        medicines = fallbackResult.medicines;
        summary = fallbackResult.summary;
        mode = fallbackResult.mode;
      }
    }

    let prescriptionId = null;
    try {
      const rxPayload = {
        patient: req.user._id,
        source: 'ocr_upload',
        medicines: medicines.map((med) => ({
          name: med.name,
          dosage: med.dosage,
          frequency: med.frequency,
          duration: med.duration,
          quantity: med.quantity || 1,
          unitPrice: med.unitPrice,
          availability: med.availability,
          pharmacyName: med.pharmacyName,
          pharmacyId: med.pharmacyId,
          substitutes: med.substitutes
        })),
        matchedMedicines: medicines,
        extractedText,
        diagnosis: 'Prescription from uploaded image',
        status: 'active',
        imageUrl
      };
      if (showcaseStore.isDatabaseConnected()) {
        const prescription = new Prescription(rxPayload);
        await prescription.save();
        prescriptionId = prescription._id;
      } else {
        const saved = showcaseStore.saveFallbackPrescription(rxPayload);
        prescriptionId = saved._id;
      }
    } catch (dbError) {
      console.error('Prescription save error:', dbError.message);
    }

    return res.json({
      success: true,
      data: {
        prescriptionId,
        extractedText,
        medicines,
        summary,
        imageUrl,
        trace,
        mode
      }
    });
  } catch (error) {
    console.error('Error in extract-text:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Test upload route (graceful when Cloudinary is unset)
router.post('/test-upload', auth, handleImageUpload, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image file provided' });
    }

    if (!isCloudinaryConfigured()) {
      return res.json({
        success: true,
        message: 'Cloudinary not configured; image validated locally',
        data: {
          url: null,
          public_id: null,
          localOnly: true,
          size: req.file.size,
          mimetype: req.file.mimetype
        }
      });
    }

    const uploadResult = await uploadToCloudinary(req.file.buffer);
    return res.json({
      success: true,
      message: 'Image uploaded successfully',
      data: {
        url: uploadResult.secure_url,
        public_id: uploadResult.public_id
      }
    });
  } catch (error) {
    console.error('Upload failed:', error);
    return res.status(500).json({
      success: false,
      message: 'Upload failed'
    });
  }
});

module.exports = router;
