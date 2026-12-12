const mongoose = require('mongoose');

const restockItemSchema = new mongoose.Schema(
  {
    medicineName: { type: String, required: true },
    category: {
      type: String,
      enum: ['tablet', 'syrup', 'injection', 'capsule', 'ointment', 'drops'],
      default: 'tablet'
    },
    quantity: { type: Number, required: true, min: 1 },
    wholesalePrice: { type: Number, required: true, min: 0 },
    manufacturer: { type: String, default: 'Jan Aushadhi Wholesale' }
  },
  { _id: false }
);

const restockOrderSchema = new mongoose.Schema(
  {
    pharmacy: { type: String, required: true },
    supplier: { type: String, default: 'Punjab Jan Aushadhi & Medical Depot' },
    items: [restockItemSchema],
    totalCost: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ['ordered', 'dispatched', 'received'],
      default: 'ordered'
    },
    notes: { type: String, default: '' },
    receivedAt: { type: Date }
  },
  { timestamps: true }
);

module.exports = mongoose.model('RestockOrder', restockOrderSchema);
