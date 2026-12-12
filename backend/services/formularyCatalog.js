/**
 * Standard Rural Primary-Care Essential Medicine Formulary for Nabha pharmacies.
 * Used to audit live stock records, surface missing or low-stock medicines,
 * and generate pre-filled supplier restock orders.
 */
const ESSENTIAL_MEDICINE_CATALOG = [
  {
    medicineName: 'Paracetamol 500mg',
    category: 'tablet',
    recommendedStock: 120,
    minStockLevel: 25,
    wholesalePrice: 2.0,
    unitPrice: 2.5,
    manufacturer: 'Sun Pharma',
    essentialFor: 'Fever & pain management'
  },
  {
    medicineName: 'Amoxicillin 250mg',
    category: 'capsule',
    recommendedStock: 80,
    minStockLevel: 20,
    wholesalePrice: 6.4,
    unitPrice: 8.0,
    manufacturer: 'Cipla',
    essentialFor: 'Bacterial respiratory & UTI infections'
  },
  {
    medicineName: 'Metformin 500mg',
    category: 'tablet',
    recommendedStock: 120,
    minStockLevel: 30,
    wholesalePrice: 2.6,
    unitPrice: 3.2,
    manufacturer: 'USV',
    essentialFor: 'Type 2 Diabetes maintenance'
  },
  {
    medicineName: 'Losartan 50mg',
    category: 'tablet',
    recommendedStock: 90,
    minStockLevel: 25,
    wholesalePrice: 5.2,
    unitPrice: 6.5,
    manufacturer: 'Torrent',
    essentialFor: 'Hypertension control'
  },
  {
    medicineName: 'Aspirin 75mg',
    category: 'tablet',
    recommendedStock: 100,
    minStockLevel: 25,
    wholesalePrice: 1.1,
    unitPrice: 1.5,
    manufacturer: 'Bayer',
    essentialFor: 'Cardiac secondary prevention'
  },
  {
    medicineName: 'Azithromycin 500mg',
    category: 'tablet',
    recommendedStock: 60,
    minStockLevel: 15,
    wholesalePrice: 14.0,
    unitPrice: 18.0,
    manufacturer: 'Alembic',
    essentialFor: 'Community respiratory infections'
  },
  {
    medicineName: 'Omeprazole 20mg',
    category: 'capsule',
    recommendedStock: 90,
    minStockLevel: 20,
    wholesalePrice: 3.0,
    unitPrice: 4.0,
    manufacturer: 'Dr. Reddy',
    essentialFor: 'Gastritis & ulcer protection'
  },
  {
    medicineName: 'Cetirizine 10mg',
    category: 'tablet',
    recommendedStock: 100,
    minStockLevel: 25,
    wholesalePrice: 1.5,
    unitPrice: 2.0,
    manufacturer: 'Cipla',
    essentialFor: 'Allergy & seasonal rhinitis'
  },
  {
    medicineName: 'Ciprofloxacin 500mg',
    category: 'tablet',
    recommendedStock: 60,
    minStockLevel: 15,
    wholesalePrice: 6.8,
    unitPrice: 9.0,
    manufacturer: 'Ranbaxy',
    essentialFor: 'Acute GI & urinary tract infection'
  },
  {
    medicineName: 'Salbutamol Syrup',
    category: 'syrup',
    recommendedStock: 40,
    minStockLevel: 12,
    wholesalePrice: 28.0,
    unitPrice: 36.0,
    manufacturer: 'Cipla',
    essentialFor: 'Wheezing & pediatric bronchospasm'
  },
  {
    medicineName: 'Chloroquine / ORS Kit',
    category: 'drops',
    recommendedStock: 80,
    minStockLevel: 20,
    wholesalePrice: 14.0,
    unitPrice: 18.0,
    manufacturer: 'Jan Aushadhi',
    essentialFor: 'Dehydration & febrile outbreak kit'
  },
  {
    medicineName: 'Povidone-Iodine Ointment',
    category: 'ointment',
    recommendedStock: 35,
    minStockLevel: 10,
    wholesalePrice: 32.0,
    unitPrice: 42.0,
    manufacturer: 'Win-Medicare',
    essentialFor: 'First-aid wound & trauma dressing'
  }
];

function normalizeName(name) {
  return String(name || '').trim().toLowerCase();
}

/**
 * Audit a pharmacy's current stock against the essential formulary plus any extra SKUs.
 */
function auditPharmacyFormulary(stockItems = []) {
  const stockByName = new Map();
  stockItems.forEach((item) => {
    stockByName.set(normalizeName(item.medicineName), item);
  });

  const now = Date.now();
  const sixtyDaysMs = 60 * 86400 * 1000;
  const records = [];
  const seen = new Set();

  for (const catalogItem of ESSENTIAL_MEDICINE_CATALOG) {
    const key = normalizeName(catalogItem.medicineName);
    seen.add(key);
    const live = stockByName.get(key);
    const quantity = live ? Number(live.quantity || 0) : 0;
    const minStockLevel = live?.minStockLevel || catalogItem.minStockLevel;
    const recommendedStock = Math.max(catalogItem.recommendedStock, minStockLevel * 2);
    const expiryMs = live?.expiryDate ? new Date(live.expiryDate).getTime() : null;
    const expiringSoon = Boolean(expiryMs && expiryMs - now <= sixtyDaysMs);

    let stockStatus = 'healthy';
    if (!live || quantity === 0) {
      stockStatus = 'missing';
    } else if (quantity <= minStockLevel) {
      stockStatus = 'low';
    } else if (expiringSoon) {
      stockStatus = 'expiring_soon';
    }

    const shortfall = Math.max(0, recommendedStock - quantity);
    records.push({
      _id: live?._id || null,
      medicineName: live?.medicineName || catalogItem.medicineName,
      category: live?.category || catalogItem.category,
      quantity,
      minStockLevel,
      recommendedStock,
      shortfall,
      unitPrice: live?.unitPrice ?? catalogItem.unitPrice,
      wholesalePrice: catalogItem.wholesalePrice,
      manufacturer: live?.manufacturer || catalogItem.manufacturer,
      batchNumber: live?.batchNumber || '—',
      expiryDate: live?.expiryDate || null,
      essentialFor: catalogItem.essentialFor,
      inFormulary: true,
      stockStatus
    });
  }

  // Include non-catalog pharmacy stock items
  for (const live of stockItems) {
    const key = normalizeName(live.medicineName);
    if (seen.has(key)) continue;
    const quantity = Number(live.quantity || 0);
    const minStockLevel = Number(live.minStockLevel || 15);
    const recommendedStock = Math.max(minStockLevel * 3, 60);
    const expiryMs = live.expiryDate ? new Date(live.expiryDate).getTime() : null;
    const expiringSoon = Boolean(expiryMs && expiryMs - now <= sixtyDaysMs);

    let stockStatus = 'healthy';
    if (quantity === 0) stockStatus = 'missing';
    else if (quantity <= minStockLevel) stockStatus = 'low';
    else if (expiringSoon) stockStatus = 'expiring_soon';

    records.push({
      _id: live._id,
      medicineName: live.medicineName,
      category: live.category || 'tablet',
      quantity,
      minStockLevel,
      recommendedStock,
      shortfall: Math.max(0, recommendedStock - quantity),
      unitPrice: Number(live.unitPrice || 10),
      wholesalePrice: Number((Number(live.unitPrice || 10) * 0.78).toFixed(2)),
      manufacturer: live.manufacturer || 'Generic Supplier',
      batchNumber: live.batchNumber || '—',
      expiryDate: live.expiryDate || null,
      essentialFor: 'Custom pharmacy inventory',
      inFormulary: false,
      stockStatus
    });
  }

  const missingCount = records.filter((r) => r.stockStatus === 'missing').length;
  const lowStockCount = records.filter((r) => r.stockStatus === 'low').length;
  const expiringSoonCount = records.filter((r) => r.stockStatus === 'expiring_soon').length;
  const healthyCount = records.filter((r) => r.stockStatus === 'healthy').length;
  const restockEstimatedCost = Number(
    records
      .filter((r) => r.stockStatus === 'missing' || r.stockStatus === 'low')
      .reduce((sum, r) => sum + r.shortfall * r.wholesalePrice, 0)
      .toFixed(2)
  );

  return {
    records,
    summary: {
      totalRecords: records.length,
      missingCount,
      lowStockCount,
      expiringSoonCount,
      healthyCount,
      restockEstimatedCost
    }
  };
}

module.exports = {
  ESSENTIAL_MEDICINE_CATALOG,
  auditPharmacyFormulary
};
