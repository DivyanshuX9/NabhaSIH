const mongoose = require('mongoose');
const Stock = require('../models/Stock');
const Pharmacy = require('../models/Pharmacy');

const NABHA_PHARMACY_MAP = {
  '1': 'King Pharmacy',
  '2': 'King Medicos',
  '3': 'Munish Med Hall',
  '4': 'Mittal Medicos',
  '5': 'Punjab Medical Store',
  '6': 'Channo Health Care',
  '7': 'M/S Gupta Pharmaceuticals',
  '8': 'Dhanjal Medical Hall',
  '9': 'Jagdish Medical Hall',
  '10': 'JP Pharmacy',
  '11': 'Goyal Pharmacy',
  '12': 'Gurpreet Medical Hall',
  '13': 'Bakshi Healthcare',
  '14': 'Deep Medical Hall',
  '15': 'Dhir Pharmacy Nabha',
  '16': 'Ganda Medical Hall',
  '17': 'Shakti Medical Agency',
  '18': 'Diamond Medicos',
  '19': 'Jan Aushadhi Store',
  '20': 'Manjit Medical Hall'
};

const GENERIC_EQUIVALENTS = {
  paracetamol: ['crocin', 'dolo', 'dolo 650', 'calpol', 'acetaminophen'],
  crocin: ['paracetamol'],
  dolo: ['paracetamol'],
  'dolo 650': ['paracetamol'],
  calpol: ['paracetamol'],
  amoxicillin: ['augmentin', 'mox', 'amoxil'],
  augmentin: ['amoxicillin'],
  mox: ['amoxicillin'],
  aspirin: ['disprin', 'ecosprin'],
  disprin: ['aspirin'],
  ecosprin: ['aspirin'],
  ibuprofen: ['combiflam', 'brufen'],
  combiflam: ['ibuprofen', 'paracetamol'],
  brufen: ['ibuprofen'],
  azithromycin: ['azithral', 'azee'],
  azithral: ['azithromycin'],
  omeprazole: ['omez', 'pan-d', 'pantoprazole'],
  omez: ['omeprazole'],
  'pan-d': ['omeprazole', 'pantoprazole'],
  metformin: ['glycomet', 'glucophage'],
  glycomet: ['metformin'],
  atorvastatin: ['atorva', 'lipitor'],
  atorva: ['atorvastatin'],
  losartan: ['losar', 'cozaar'],
  losar: ['losartan'],
  'vitamin d': ['vitamin d3', 'cholecalciferol', 'shelcal'],
  'vitamin d3': ['vitamin d', 'cholecalciferol'],
  insulin: ['insulin injection', 'huminsulin', 'lantus'],
  'insulin injection': ['insulin'],
  'cough syrup': ['benadryl', 'ascoril', 'grilinctus']
};

const FORM_PREFIX_RE = /^(?:rx[:.\s-]*|(?:\d+[.)]\s*))?(?:tab(?:let)?s?|cap(?:sule)?s?|syr(?:up)?|inj(?:ection)?|oint(?:ment)?|cream|drops?|susp(?:ension)?)\.?\s+/i;
const DOSAGE_RE = /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%))\b/i;
const FREQUENCY_RE = /\b(OD|BD|TDS|QID|SOS|HS|PRN|once daily|twice daily|thrice daily|at bedtime|1-0-1|1-1-1|0-0-1|1-0-0)\b/i;
const DURATION_RE = /\b(?:x|for)?\s*(\d+\s*(?:days?|weeks?|months?))\b/i;
const PAREN_QTY_RE = /\((\d+)\)\s*$/;
const QTY_WORD_RE = /\b(?:qty|quantity|nos?|tabs?|caps?)[:.\s-]*(\d+)\b/i;

const KNOWN_MEDICINE_TOKENS = [
  'paracetamol',
  'crocin',
  'dolo',
  'calpol',
  'aspirin',
  'disprin',
  'ecosprin',
  'ibuprofen',
  'combiflam',
  'brufen',
  'amoxicillin',
  'augmentin',
  'azithromycin',
  'azithral',
  'omeprazole',
  'omez',
  'pan-d',
  'pantoprazole',
  'metformin',
  'glycomet',
  'atorvastatin',
  'atorva',
  'losartan',
  'losar',
  'cough syrup',
  'vitamin d',
  'vitamin d3',
  'iron tablets',
  'antiseptic cream',
  'eye drops',
  'insulin',
  'cetirizine',
  'ors'
];

function normalizeName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(FORM_PREFIX_RE, '')
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePrescriptionLines(ocrText) {
  const lines = String(ocrText || '')
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter(Boolean);

  const extracted = [];
  const seen = new Set();

  for (const rawLine of lines) {
    // Skip obvious non-medicine header lines unless they mention a medicine
    const lower = rawLine.toLowerCase();
    const hasFormPrefix = FORM_PREFIX_RE.test(rawLine);
    const hasDosage = DOSAGE_RE.test(rawLine);
    const hasKnownMed = KNOWN_MEDICINE_TOKENS.some((tok) => lower.includes(tok));

    if (!hasFormPrefix && !hasDosage && !hasKnownMed) {
      continue;
    }

    let clean = rawLine
      .replace(/^(?:rx[:.\s-]*|\d+[.)]\s*)/i, '')
      .replace(PAREN_QTY_RE, '')
      .replace(QTY_WORD_RE, '')
      .trim();

    const dosageMatch = clean.match(DOSAGE_RE);
    const dosage = dosageMatch ? dosageMatch[1].replace(/\s+/g, '') : '';

    const freqMatch = clean.match(FREQUENCY_RE);
    const frequency = freqMatch ? freqMatch[1] : '';

    const durMatch = clean.match(DURATION_RE);
    const duration = durMatch ? durMatch[1] : '';

    const parenQty = rawLine.match(PAREN_QTY_RE);
    const wordQty = rawLine.match(QTY_WORD_RE);
    let quantity = 1;
    if (parenQty) {
      quantity = parseInt(parenQty[1], 10);
    } else if (wordQty) {
      quantity = parseInt(wordQty[1], 10);
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      quantity = 1;
    }

    // Build clean medicine name before frequency/duration metadata
    let namePart = clean;
    if (freqMatch && typeof freqMatch.index === 'number') {
      namePart = namePart.slice(0, freqMatch.index);
    } else if (durMatch && typeof durMatch.index === 'number') {
      namePart = namePart.slice(0, durMatch.index);
    }
    namePart = namePart
      .replace(FORM_PREFIX_RE, '')
      .replace(/[-–,\s]+$/, '')
      .trim();

    if (!namePart || namePart.length < 2) {
      continue;
    }

    const dedupeKey = namePart.toLowerCase();
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    extracted.push({
      name: namePart,
      extractedRaw: rawLine,
      dosage,
      frequency,
      duration,
      quantity
    });
  }

  return extracted;
}

function resolveAvailability(stockDoc) {
  if (!stockDoc) {
    return 'Not Available';
  }
  if (stockDoc.isAvailable === false || stockDoc.quantity <= 0) {
    return 'Out of Stock';
  }
  const minLevel = Number.isFinite(stockDoc.minStockLevel) ? stockDoc.minStockLevel : 10;
  if (stockDoc.quantity <= minLevel) {
    return 'Limited Stock';
  }
  return 'In Stock';
}

function buildPharmacyResolver(pharmacies) {
  const byId = new Map();
  for (const p of pharmacies) {
    byId.set(String(p._id), p.name);
  }
  return (pharmacyRef) => {
    if (!pharmacyRef) return null;
    const key = String(pharmacyRef);
    return byId.get(key) || NABHA_PHARMACY_MAP[key] || `Pharmacy ${key}`;
  };
}

function matchStockRecord(medName, allStocks, preferredPharmacyId) {
  const targetFull = medName.toLowerCase().trim();
  const targetNorm = normalizeName(medName);

  const scored = [];
  for (const s of allStocks) {
    const stockFull = String(s.medicineName || '').toLowerCase().trim();
    const stockNorm = normalizeName(s.medicineName);

    let score = 0;
    if (stockFull === targetFull) score = 100;
    else if (stockNorm && stockNorm === targetNorm) score = 90;
    else if (targetNorm && stockNorm && (stockNorm.includes(targetNorm) || targetNorm.includes(stockNorm))) score = 70;

    if (score > 0) {
      const isAvail = s.isAvailable !== false && s.quantity > 0;
      const prefBoost = preferredPharmacyId && String(s.pharmacy) === String(preferredPharmacyId) ? 20 : 0;
      const availBoost = isAvail ? 15 : 0;
      scored.push({ stock: s, totalScore: score + prefBoost + availBoost, isAvail });
    }
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.totalScore - a.totalScore || (b.stock.quantity || 0) - (a.stock.quantity || 0));
  return scored[0].stock;
}

function findSubstitutes(medName, allStocks, resolvePharmacyName, excludeStockId) {
  const targetNorm = normalizeName(medName);
  const candidateNames = new Set();

  if (GENERIC_EQUIVALENTS[targetNorm]) {
    for (const eq of GENERIC_EQUIVALENTS[targetNorm]) {
      candidateNames.add(eq);
    }
  }
  for (const [key, equivalents] of Object.entries(GENERIC_EQUIVALENTS)) {
    if (equivalents.includes(targetNorm) || targetNorm.includes(key)) {
      candidateNames.add(key);
      for (const eq of equivalents) {
        candidateNames.add(eq);
      }
    }
  }
  if (targetNorm) {
    candidateNames.add(targetNorm);
  }

  const substitutes = [];
  const seen = new Set();

  for (const s of allStocks) {
    if (excludeStockId && String(s._id) === String(excludeStockId)) continue;
    if (s.isAvailable === false || s.quantity <= 0) continue;

    const stockNorm = normalizeName(s.medicineName);
    const stockLower = String(s.medicineName || '').toLowerCase();
    const matchesEquivalent = Array.from(candidateNames).some(
      (cand) => stockNorm === cand || stockLower.includes(cand) || cand.includes(stockNorm)
    );

    if (matchesEquivalent) {
      const key = `${s.medicineName}|${s.pharmacy}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const pharmacyName = resolvePharmacyName(s.pharmacy);
      substitutes.push({
        medicine_name: s.medicineName,
        unit_price: s.unitPrice,
        price_display: `₹${Number(s.unitPrice).toFixed(2)}`,
        quantity: s.quantity,
        pharmacy_id: String(s.pharmacy),
        pharmacy_name: pharmacyName,
        reason: `Generic / therapeutic equivalent available at ${pharmacyName}`
      });
    }
  }

  substitutes.sort((a, b) => a.unit_price - b.unit_price);
  return substitutes.slice(0, 5);
}

async function extractAndMatchFromMongo(ocrText, { pharmacyId = null } = {}) {
  const parsed = parsePrescriptionLines(ocrText);

  if (mongoose.connection.readyState !== 1) {
    const medicines = parsed.map((med) => ({
      name: med.name,
      extractedRaw: med.extractedRaw,
      dosage: med.dosage,
      frequency: med.frequency,
      duration: med.duration,
      quantity: med.quantity,
      unitPrice: null,
      price: 'Unavailable',
      availability: 'Not Available',
      pharmacyName: null,
      pharmacyId: null,
      stockQuantity: 0,
      substitutes: []
    }));
    return {
      medicines,
      summary: {
        total_extracted: medicines.length,
        in_stock_count: 0,
        out_of_stock_count: medicines.length,
        estimated_total_inr: 0
      },
      mode: 'node_mongo_fallback'
    };
  }

  const [allStocks, pharmacies] = await Promise.all([
    Stock.find({}).lean(),
    Pharmacy.find({}).select('_id name').lean()
  ]);

  const resolvePharmacyName = buildPharmacyResolver(pharmacies);
  let inStockCount = 0;
  let outOfStockCount = 0;
  let estimatedTotalInr = 0;

  const medicines = parsed.map((med) => {
    const matched = matchStockRecord(med.name, allStocks, pharmacyId);
    const availability = resolveAvailability(matched);
    const isBuyable = availability === 'In Stock' || availability === 'Limited Stock';

    let unitPrice = null;
    let price = 'Unavailable';
    let pharmacyName = null;
    let resolvedPharmacyId = null;
    let stockQuantity = 0;
    let substitutes = [];

    if (matched && isBuyable) {
      unitPrice = Number(matched.unitPrice);
      price = `₹${unitPrice.toFixed(2)}`;
      resolvedPharmacyId = String(matched.pharmacy);
      pharmacyName = resolvePharmacyName(matched.pharmacy);
      stockQuantity = matched.quantity;
      inStockCount += 1;
      estimatedTotalInr += unitPrice * (med.quantity || 1);
    } else {
      outOfStockCount += 1;
      if (matched) {
        resolvedPharmacyId = String(matched.pharmacy);
        pharmacyName = resolvePharmacyName(matched.pharmacy);
        stockQuantity = matched.quantity || 0;
      }
      substitutes = findSubstitutes(
        med.name,
        allStocks,
        resolvePharmacyName,
        matched ? matched._id : null
      );
    }

    return {
      name: med.name,
      extractedRaw: med.extractedRaw,
      dosage: med.dosage,
      frequency: med.frequency,
      duration: med.duration,
      quantity: med.quantity,
      unitPrice,
      price,
      availability,
      pharmacyName,
      pharmacyId: resolvedPharmacyId,
      stockQuantity,
      substitutes
    };
  });

  return {
    medicines,
    summary: {
      total_extracted: medicines.length,
      in_stock_count: inStockCount,
      out_of_stock_count: outOfStockCount,
      estimated_total_inr: Number(estimatedTotalInr.toFixed(2))
    },
    mode: 'node_mongo_fallback'
  };
}

module.exports = {
  extractAndMatchFromMongo,
  parsePrescriptionLines,
  normalizeName,
  resolveAvailability,
  NABHA_PHARMACY_MAP
};
