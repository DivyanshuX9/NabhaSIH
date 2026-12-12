import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import pharmaciesJson from "./data/nabha_pharmacies.json";
import { invokeGroqStructured } from "./llm";
import type { WorkerEnv } from "./types";

const ExtractedSchema = z.object({
  medicines: z.array(
    z.object({
      name: z.string(),
      strength: z.string().nullable().optional(),
      dosage_form: z.string().nullable().optional(),
      frequency: z.string().nullable().optional(),
      duration: z.string().nullable().optional(),
      quantity: z.number().int().min(1).default(1),
      extracted_raw: z.string().nullable().optional(),
    })
  ),
});

const GENERIC_MAP: Record<string, [string, string]> = {
  crocin: ["paracetamol", "Same active ingredient (Paracetamol)"],
  dolo: ["paracetamol", "Same active ingredient (Paracetamol)"],
  "dolo 650": ["paracetamol", "Same active ingredient (Paracetamol)"],
  calpol: ["paracetamol", "Same active ingredient (Paracetamol)"],
  augmentin: ["amoxicillin", "Contains Amoxicillin (beta-lactam equivalent)"],
  mox: ["amoxicillin", "Same active ingredient (Amoxicillin)"],
  ecosprin: ["aspirin", "Same active ingredient (Aspirin)"],
  disprin: ["aspirin", "Same active ingredient (Aspirin)"],
  brufen: ["ibuprofen", "Same active ingredient (Ibuprofen)"],
  combiflam: ["ibuprofen", "NSAID analgesic equivalent"],
  glycomet: ["metformin", "Same active ingredient (Metformin)"],
  losar: ["losartan", "Same active ingredient (Losartan)"],
  paracetamol: ["ibuprofen", "Alternative analgesic/antipyretic (Ibuprofen)"],
  ibuprofen: ["paracetamol", "Alternative analgesic/antipyretic (Paracetamol)"],
};

const PHARMACY_DIR = new Map<string, { name: string }>(
  (pharmaciesJson as Array<{ _id: string; name: string }>).map((p) => [String(p._id), p])
);

function normalizeMol(name: string): string {
  return (name || "")
    .replace(/^(?:tab\.?|tablet|cap\.?|capsule|syp\.?|syrup|inj\.?|injection)\s+/i, "")
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units|%)\b/gi, "")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function deterministicParse(ocrText: string) {
  const lines = (ocrText || "").split(/[\r\n;]+/).map((s) => s.trim()).filter(Boolean);
  const meds: Array<{ name: string; strength?: string | null; dosage_form?: string | null; frequency?: string | null; duration?: string | null; quantity: number; extracted_raw: string }> = [];
  for (const raw of lines) {
    const line = raw.replace(/^\s*(?:\d+[.)]\s*|[-•*]\s*)/, "").trim();
    if (line.length < 3 || /^(rx|patient|name|age|date|dr\.?|doctor|diagnosis)\b/i.test(line)) continue;
    const strength = line.match(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu)\b/i)?.[0] || null;
    const name = line
      .replace(/^(?:tab\.?|tablet|cap\.?|capsule|syp\.?|syrup|inj\.?|injection)\s+/i, "")
      .replace(/\b(?:od|bd|bid|tds|tid|qid|sos|1-0-1|1-1-1)\b.*/i, "")
      .replace(/(?:x|for)\s*\d+\s*(?:days?|weeks?).*/i, "")
      .trim();
    if (!normalizeMol(name)) continue;
    meds.push({ name, strength, dosage_form: null, frequency: null, duration: null, quantity: 1, extracted_raw: raw });
  }
  return meds;
}

export interface StockRow {
  pharmacy?: string;
  medicineName?: string;
  quantity?: number;
  unitPrice?: number;
  minStockLevel?: number;
  isAvailable?: boolean;
}

export async function handlePrescriptionMatch(
  env: WorkerEnv,
  body: {
    ocr_text: string;
    pharmacy_id?: string | null;
    stock_items?: StockRow[];
    pharmacies?: Array<{ _id: string; name: string }>;
  }
) {
  const started = Date.now();
  let extracted = deterministicParse(body.ocr_text);
  let mode: "groq" | "local_fallback" = "local_fallback";
  let llmCalls = 0;

  if ((env.GROQ_API_KEY || "").trim()) {
    try {
      const res = await invokeGroqStructured(env, ExtractedSchema, [
        new SystemMessage("Extract every medicine from the OCR prescription text accurately. Do not invent prices."),
        new HumanMessage(body.ocr_text),
      ]);
      if (res.data.medicines?.length) {
        extracted = res.data.medicines.map((m) => ({
          ...m,
          extracted_raw: m.extracted_raw || m.name,
        }));
        mode = "groq";
        llmCalls = 1;
      }
    } catch {
      // Fallback already populated
    }
  }

  const pharmMap = new Map(PHARMACY_DIR);
  for (const p of body.pharmacies || []) {
    if (p._id) pharmMap.set(String(p._id), p);
  }
  const stock = Array.isArray(body.stock_items) ? body.stock_items : [];
  const prefPid = (body.pharmacy_id || "").trim();

  let inStockCount = 0;
  let outOfStockCount = 0;
  let estimatedTotal = 0;

  const matched = extracted.map((item) => {
    const norm = normalizeMol(item.name);
    const candidates = stock.filter((row) => {
      const dbNorm = normalizeMol(row.medicineName || "");
      return dbNorm === norm || (norm.length >= 4 && (dbNorm.includes(norm) || norm.includes(dbNorm)));
    });
    candidates.sort((a, b) => {
      const pa = prefPid && String(a.pharmacy) === prefPid ? 0 : 1;
      const pb = prefPid && String(b.pharmacy) === prefPid ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (b.quantity || 0) - (a.quantity || 0);
    });

    const top = candidates[0] || null;
    const qty = Number(top?.quantity || 0);
    const avail =
      !top ? "Not Available" : top.isAvailable === false || qty <= 0 ? "Out of Stock" : qty <= (top.minStockLevel ?? 10) ? "Limited Stock" : "In Stock";

    const pid = top?.pharmacy ? String(top.pharmacy) : null;
    const pharmName = pid ? pharmMap.get(pid)?.name || `Pharmacy ${pid}` : null;

    if ((avail === "In Stock" || avail === "Limited Stock") && top?.unitPrice != null) {
      inStockCount += 1;
      const unitPrice = Number(top.unitPrice);
      estimatedTotal += unitPrice * Math.max(1, item.quantity || 1);
      return {
        name: item.name,
        extracted_raw: item.extracted_raw || item.name,
        dosage: item.strength || null,
        frequency: item.frequency || null,
        duration: item.duration || null,
        quantity: Math.max(1, item.quantity || 1),
        availability: avail,
        unit_price: unitPrice,
        price_display: `₹${unitPrice.toFixed(2)}`,
        pharmacy_id: pid,
        pharmacy_name: pharmName,
        stock_quantity: qty,
        substitutes: [],
      };
    }

    outOfStockCount += 1;
    const subTarget = GENERIC_MAP[norm];
    const substitutes = subTarget
      ? stock
          .filter((row) => {
            const rq = Number(row.quantity || 0);
            const dbNorm = normalizeMol(row.medicineName || "");
            return row.isAvailable !== false && rq > 0 && dbNorm.includes(subTarget[0]);
          })
          .slice(0, 3)
          .map((row) => {
            const rpid = String(row.pharmacy || "1");
            const up = Number(row.unitPrice || 0);
            return {
              medicine_name: row.medicineName || subTarget[0],
              unit_price: up,
              price_display: `₹${up.toFixed(2)}`,
              quantity: Number(row.quantity || 0),
              pharmacy_id: rpid,
              pharmacy_name: pharmMap.get(rpid)?.name || `Pharmacy ${rpid}`,
              reason: subTarget[1],
            };
          })
      : [];

    return {
      name: item.name,
      extracted_raw: item.extracted_raw || item.name,
      dosage: item.strength || null,
      frequency: item.frequency || null,
      duration: item.duration || null,
      quantity: Math.max(1, item.quantity || 1),
      availability: avail,
      unit_price: null,
      price_display: "Unavailable",
      pharmacy_id: pid,
      pharmacy_name: pharmName,
      stock_quantity: 0,
      substitutes,
    };
  });

  return {
    medicines: matched,
    summary: {
      total_extracted: matched.length,
      in_stock_count: inStockCount,
      out_of_stock_count: outOfStockCount,
      estimated_total_inr: Number(estimatedTotal.toFixed(2)),
    },
    mode,
    trace: {
      trace_id: crypto.randomUUID(),
      workflow: "prescription_extract_and_match",
      mode,
      latency_ms: Date.now() - started,
      spans: [],
      llm_calls: llmCalls,
      tool_calls: matched.length,
    },
  };
}
