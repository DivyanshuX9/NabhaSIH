const mongoose = require('mongoose');

const medicineSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },
  dosage: {
    type: String
  },
  frequency: {
    type: String
  },
  duration: {
    type: String
  },
  quantity: {
    type: Number,
    default: 1
  },
  instructions: String,
  unitPrice: {
    type: Number,
    default: null
  },
  availability: String,
  pharmacyName: String,
  pharmacyId: String,
  substitutes: [mongoose.Schema.Types.Mixed]
});

const prescriptionSchema = new mongoose.Schema({
  patient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  source: {
    type: String,
    enum: ['consultation', 'ocr_upload', 'doctor_direct'],
    default: 'consultation'
  },
  doctor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: function () {
      return this.source !== 'ocr_upload';
    }
  },
  appointment: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Appointment',
    required: function () {
      return this.source !== 'ocr_upload' && this.source !== 'doctor_direct';
    }
  },
  medicines: [medicineSchema],
  diagnosis: {
    type: String,
    required: true
  },
  notes: String,
  status: {
    type: String,
    enum: ['active', 'completed', 'cancelled'],
    default: 'active'
  },
  imageUrl: String,
  extractedText: String,
  matchedMedicines: [mongoose.Schema.Types.Mixed]
}, {
  timestamps: true
});

module.exports = mongoose.model('Prescription', prescriptionSchema);
