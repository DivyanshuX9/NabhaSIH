const express = require("express");
const router = express.Router();
const Stock = require("../models/Stock");
const RestockOrder = require("../models/RestockOrder");
const showcaseStore = require("../services/showcaseStore");
const { auditPharmacyFormulary } = require("../services/formularyCatalog");

// Get stock for pharmacy
router.get("/pharmacy/:pharmacyId", async (req, res) => {
  try {
    if (!showcaseStore.isDatabaseConnected()) {
      return res.json({ success: true, data: showcaseStore.listStock(req.params.pharmacyId) });
    }
    const stock = await Stock.find({ pharmacy: req.params.pharmacyId }).sort({
      medicineName: 1,
    });
    res.json({ success: true, data: stock });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Add/update stock
router.post("/", async (req, res) => {
  try {
    const {
      pharmacy,
      medicineName,
      category,
      quantity,
      unitPrice,
      expiryDate,
      batchNumber,
      manufacturer,
    } = req.body;

    if (!showcaseStore.isDatabaseConnected()) {
      const saved = showcaseStore.upsertStock({
        pharmacy,
        medicineName,
        category,
        quantity,
        unitPrice,
        expiryDate,
        batchNumber,
        manufacturer,
      });
      return res.json({ success: true, data: saved });
    }

    const existingStock = await Stock.findOne({ pharmacy, medicineName });

    if (existingStock) {
      existingStock.quantity += quantity;
      existingStock.unitPrice = unitPrice;
      existingStock.expiryDate = expiryDate;
      existingStock.batchNumber = batchNumber;
      existingStock.manufacturer = manufacturer;
      await existingStock.save();
      res.json({ success: true, data: existingStock });
    } else {
      const newStock = new Stock({
        pharmacy,
        medicineName,
        category,
        quantity,
        unitPrice,
        expiryDate,
        batchNumber,
        manufacturer,
      });
      await newStock.save();
      res.json({ success: true, data: newStock });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Update stock quantity
router.patch("/:stockId", async (req, res) => {
  try {
    const { quantity, unitPrice, isAvailable } = req.body;

    if (!showcaseStore.isDatabaseConnected()) {
      return res.json({
        success: true,
        data: showcaseStore.updateStock(req.params.stockId, { quantity, unitPrice, isAvailable }),
      });
    }

    const stock = await Stock.findByIdAndUpdate(
      req.params.stockId,
      { quantity, unitPrice, isAvailable },
      { new: true }
    );

    res.json({ success: true, data: stock });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get full medicine formulary audit (stocked, low, missing, expiring) + restock orders
router.get("/formulary/:pharmacyId", async (req, res) => {
  try {
    const pharmacyId = String(req.params.pharmacyId || "1");
    if (!showcaseStore.isDatabaseConnected()) {
      const stock = showcaseStore.listStock(pharmacyId);
      const audit = auditPharmacyFormulary(stock);
      const restockOrders = showcaseStore.listRestockOrders(pharmacyId);
      return res.json({ success: true, data: { ...audit, restockOrders } });
    }
    const [stock, restockOrders] = await Promise.all([
      Stock.find({ pharmacy: pharmacyId }).sort({ medicineName: 1 }).lean(),
      RestockOrder.find({ pharmacy: pharmacyId }).sort({ createdAt: -1 }).limit(20).lean()
    ]);
    const audit = auditPharmacyFormulary(stock);
    return res.json({ success: true, data: { ...audit, restockOrders } });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Create a supplier restock order for missing / low-stock medicines
router.post("/restock-orders", async (req, res) => {
  try {
    const pharmacy = String(req.body?.pharmacy || "1");
    const supplier = req.body?.supplier || "Punjab Jan Aushadhi & Medical Depot";
    const notes = req.body?.notes || "";
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const validItems = items.filter((i) => i && i.medicineName && Number(i.quantity) > 0);

    if (!validItems.length) {
      return res.status(400).json({
        success: false,
        message: "Select at least one medicine with a positive order quantity."
      });
    }

    if (!showcaseStore.isDatabaseConnected()) {
      const order = showcaseStore.createRestockOrder({ pharmacy, supplier, items: validItems, notes });
      return res.status(201).json({ success: true, data: order });
    }

    const normalized = validItems.map((i) => ({
      medicineName: String(i.medicineName).trim(),
      category: ["tablet", "syrup", "injection", "capsule", "ointment", "drops"].includes(i.category)
        ? i.category
        : "tablet",
      quantity: Number(i.quantity),
      wholesalePrice: Number(i.wholesalePrice || 5),
      manufacturer: i.manufacturer || supplier
    }));
    const totalCost = Number(
      normalized.reduce((sum, i) => sum + i.quantity * i.wholesalePrice, 0).toFixed(2)
    );
    const order = await RestockOrder.create({
      pharmacy,
      supplier,
      items: normalized,
      totalCost,
      status: "ordered",
      notes
    });
    return res.status(201).json({ success: true, data: order });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Mark supplier restock order as received and automatically top up live pharmacy stock
router.patch("/restock-orders/:orderId/receive", async (req, res) => {
  try {
    if (!showcaseStore.isDatabaseConnected()) {
      const order = showcaseStore.receiveRestockOrder(req.params.orderId);
      if (!order) {
        return res.status(404).json({ success: false, message: "Restock order not found" });
      }
      return res.json({ success: true, data: order });
    }

    const order = await RestockOrder.findById(req.params.orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: "Restock order not found" });
    }
    if (order.status !== "received") {
      order.status = "received";
      order.receivedAt = new Date();
      await order.save();

      const expiryDefault = new Date(Date.now() + 365 * 86400 * 1000);
      for (const item of order.items) {
        const existing = await Stock.findOne({
          pharmacy: order.pharmacy,
          medicineName: item.medicineName
        });
        if (existing) {
          existing.quantity += item.quantity;
          existing.isAvailable = true;
          await existing.save();
        } else {
          await Stock.create({
            pharmacy: order.pharmacy,
            medicineName: item.medicineName,
            category: item.category || "tablet",
            quantity: item.quantity,
            unitPrice: Number((item.wholesalePrice * 1.25).toFixed(2)),
            expiryDate: expiryDefault,
            batchNumber: `RST-${String(Date.now()).slice(-4)}`,
            manufacturer: item.manufacturer || "Jan Aushadhi Wholesale",
            minStockLevel: 20,
            isAvailable: true
          });
        }
      }
    }
    return res.json({ success: true, data: order });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete stock item
router.delete("/:stockId", async (req, res) => {
  try {
    if (!showcaseStore.isDatabaseConnected()) {
      showcaseStore.deleteStock(req.params.stockId);
      return res.json({ success: true, message: "Stock item deleted" });
    }
    await Stock.findByIdAndDelete(req.params.stockId);
    res.json({ success: true, message: "Stock item deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Reduce stock after order
router.post("/reduce", async (req, res) => {
  try {
    const { items, pharmacyId } = req.body;

    for (const item of items) {
      await Stock.findOneAndUpdate(
        {
          pharmacy: pharmacyId,
          medicineName: item.medicineName,
        },
        { $inc: { quantity: -item.quantity } },
        { new: true }
      );
    }

    res.json({ success: true, message: "Stock updated successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
