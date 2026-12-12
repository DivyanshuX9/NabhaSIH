import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { normalizeClinicalQuery, retrieveClinicalDocs, toCitations } from "./kb";
import { invokeGroqChat } from "./llm";
import type { PatientContextPayload, SpanSummary, WorkerEnv } from "./types";

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const GURMUKHI_RE = /[\u0A00-\u0A7F]/;
const ROMAN_PA_RE = /\b(?:mainu|menu|taap|saah|dhid|dhidd|vich|haiga|haigi|pichle|dinan|ton|chhati|chhaati|khangh|khangan|pishab)\b/i;
const ROMAN_HI_RE = /\b(?:mereko|mujhe|mujhko|bukhar|bukhaar|khansi|khaansi|zukam|zukaam|dard|saans|chakkar|ulti|dast|dinn|din|dinon|hai|ho\s+raha|ho\s+rahi|raha\s+hai|rahi\s+hai|kya\s+karu|dawai|dava|gala|pet|seene|thandi|kampkampi|kamzori|kamjori|peshab|badan|sir|sar)\b/i;
const PEDIATRIC_RE = /\b(?:baby|infant|newborn|toddler|child|children|kid|kids|son|daughter|months?\s+old|bacha|bachcha|bache|bachche|bachi|shishu|beta|beti|ਬੱਚਾ|ਬੱਚੇ|बच्चा|बच्चे|शिशु)\b/i;
const OBSTETRIC_RE = /\b(?:pregnant|pregnancy|trimester|labor|labour|miscarriage|vaginal\s+bleeding|garbhvati|pet\s+se|गर्भवती|गर्भावस्था|ਗਰਭਵਤੀ)\b/i;
const CONCLUDE_RE = /\b(?:nothing\s+else|no\s+other|no\s+more|that'?s\s+all|aur\s+kuch\s+nahi|kuch\s+aur\s+nahi|bas\s+yahi|bas\s+itna|hor\s+kujh\s+nahi|hor\s+kuch\s+nahi|conclude|what\s+should\s+i\s+do|kya\s+karu|kya\s+karein)\b/i;

const EMERGENCY_RULES: Array<[string, string[]]> = [
  ["Chest pain or cardiac discomfort reported", ["chest pain", "chest tightness", "heart attack", "angina", "seene me dard", "seene mein dard", "chhati me dard", "chhati vich dard", "dil da dard", "सीने में दर्द", "ਛਾਤੀ ਵਿੱਚ ਦਰਦ"]],
  ["Shortness of breath / respiratory distress reported", ["shortness of breath", "difficulty breathing", "can't breathe", "cannot breathe", "breathless", "saans lene me takleef", "saans phoolna", "saah lain ch takleef", "सांस लेने में तकलीफ", "ਸਾਹ ਲੈਣ ਵਿੱਚ ਤਕਲੀਫ਼"]],
  ["Severe bleeding / hemorrhage reported", ["severe bleeding", "heavy bleeding", "coughing blood", "vomiting blood", "tez khoon", "khoon behna", "तेज खून", "ਖੂਨ ਵਗਣਾ"]],
  ["Loss of consciousness or active seizure reported", ["unconscious", "unresponsive", "fainted", "seizure", "convulsion", "behosh", "behoshi", "daura", "बेहोश", "ਬੇਹੋਸ਼"]],
  ["Acute stroke signs reported", ["stroke", "face drooping", "slurred speech", "one sided weakness", "paralysis", "lakwa", "lakva", "लकवा", "ਲਕਵਾ"]],
  ["Self-harm or suicidal ideation reported", ["suicide", "suicidal", "kill myself", "end my life", "self harm", "self-harm", "aatmahatya", "khudkushi", "आत्महत्या", "ਖੁਦਕੁਸ਼ੀ"]],
  ["Snakebite or acute poisoning reported", ["snakebite", "snake bite", "pesticide", "poisoning", "saamp ne kata", "sapp ne dang", "zeher", "सांप ने काटा", "ਸੱਪ ਨੇ ਡੰਗ"]],
];

export interface TriageBody {
  patient_id?: string | null;
  query: string;
  language?: "auto" | "en" | "hi" | "pa";
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  patient_context?: PatientContextPayload | null;
}

function detectLanguage(query: string, requested = "auto"): { lang: "en" | "hi" | "pa"; style: string } {
  const q = query || "";
  const hasGurmukhi = GURMUKHI_RE.test(q);
  const hasDevanagari = DEVANAGARI_RE.test(q);
  const hasRomanPa = ROMAN_PA_RE.test(q);
  const hasRomanHi = ROMAN_HI_RE.test(q);

  if (requested === "pa") return { lang: "pa", style: !hasGurmukhi && hasRomanPa ? "pa_roman" : "pa_gurmukhi" };
  if (requested === "hi") return { lang: "hi", style: !hasDevanagari && hasRomanHi ? "hi_roman" : "hi_devanagari" };
  if (requested === "en") return { lang: "en", style: "en" };

  if (hasGurmukhi) return { lang: "pa", style: "pa_gurmukhi" };
  if (hasDevanagari) return { lang: "hi", style: "hi_devanagari" };
  if (hasRomanPa) return { lang: "pa", style: "pa_roman" };
  if (hasRomanHi) return { lang: "hi", style: "hi_roman" };
  return { lang: "en", style: "en" };
}

function extractEntities(query: string, history: Array<{ role: string; content: string }>) {
  const priorUser = history.filter((h) => h.role === "user").map((h) => h.content);
  const combined = [...priorUser, query].join(" ").trim();
  const { normalizedQuery, symptoms } = normalizeClinicalQuery(combined);

  let durationDays: number | null = null;
  const wkMatch = combined.match(/\b(\d+)\s*(?:weeks?|wks?|hafte|hafton|ਹਫ਼ਤੇ)\b/i);
  const dayMatch = combined.match(/\b(\d+)\s*(?:days?|dinn?|din|dinon|dinan|ਦਿਨ|दिन)\b/i);
  if (wkMatch) durationDays = Number(wkMatch[1]) * 7;
  else if (dayMatch) durationDays = Number(dayMatch[1]);
  else if (/\b(?:yesterday|kal\s+se|ਕੱਲ੍ਹ\s+ਤੋਂ|कल\s+से)\b/i.test(combined)) durationDays = 1;

  const reportedVitals: Record<string, unknown> = {};
  const tempF = combined.match(/\b(9[6-9](?:\.\d+)?|10[0-8](?:\.\d+)?)\s*(?:°?\s*f|deg|degree|fever|bukhar|bukhaar)?\b/i);
  if (tempF && /(fever|bukhar|bukhaar|temp|°f| f|deg|taap)/i.test(combined)) {
    const val = Number(tempF[1]);
    if (val >= 95 && val <= 108) reportedVitals.temperature = val;
  }
  const tempC = combined.match(/\b(3[6-9](?:\.\d+)?|4[0-3](?:\.\d+)?)\s*°?\s*c\b/i);
  if (tempC) {
    reportedVitals.temperature = Number(((Number(tempC[1]) * 9) / 5 + 32).toFixed(1));
  }
  const spo2 = combined.match(/\b(?:spo2|oxygen|o2)\s*(?:is|at|:|=)?\s*(\d{2,3})\s*%?\b/i);
  if (spo2) {
    const val = Number(spo2[1]);
    if (val >= 40 && val <= 100) reportedVitals.oxygenSaturation = val;
  }
  const bp = combined.match(/\b(\d{2,3})\s*\/\s*(\d{2,3})\b/);
  if (bp) {
    const s = Number(bp[1]);
    const d = Number(bp[2]);
    if (s >= 60 && s <= 260 && d >= 30 && d <= 160) {
      reportedVitals.bloodPressure = { systolic: s, diastolic: d };
    }
  }

  return {
    normalizedQuery,
    symptoms,
    durationDays,
    reportedVitals,
    includePediatric: PEDIATRIC_RE.test(combined),
    includeObstetric: OBSTETRIC_RE.test(combined),
    priorUserTurns: priorUser.length,
    explicitConclude: CONCLUDE_RE.test(query || ""),
  };
}

function evaluateRisk(
  normQuery: string,
  latestVitals: Record<string, unknown> | null,
  reportedVitals: Record<string, unknown>,
  durationDays: number | null,
  symptoms: string[],
  patientAge: number | null
) {
  const reasons: string[] = [];
  let critical = false;
  let urgent = false;
  const qLower = normQuery.toLowerCase();

  for (const [reason, kws] of EMERGENCY_RULES) {
    if (kws.some((kw) => qLower.includes(kw))) {
      reasons.push(reason);
      critical = true;
    }
  }

  const checkVitals = (v: Record<string, unknown> | null, prefix: string) => {
    if (!v) return;
    if (typeof v.oxygenSaturation === "number" && v.oxygenSaturation < 90) {
      reasons.push(`${prefix}Oxygen saturation ${v.oxygenSaturation}% (< 90%)`);
      critical = true;
    }
    if (typeof v.temperature === "number") {
      if (v.temperature >= 102) {
        reasons.push(`${prefix}Critical fever ${v.temperature}°F (>= 102°F)`);
        critical = true;
      } else if (v.temperature > 100.4) {
        reasons.push(`${prefix}Elevated temperature ${v.temperature}°F (> 100.4°F)`);
        urgent = true;
      }
    }
    if (typeof v.heartRate === "number") {
      if (v.heartRate > 140 || v.heartRate < 45) {
        reasons.push(`${prefix}Critical heart rate ${v.heartRate} bpm`);
        critical = true;
      } else if (v.heartRate > 120) {
        reasons.push(`${prefix}Elevated heart rate ${v.heartRate} bpm`);
        urgent = true;
      }
    }
    const bp = v.bloodPressure as { systolic?: number; diastolic?: number } | undefined;
    if (bp && typeof bp.systolic === "number") {
      if (bp.systolic >= 180 || bp.systolic < 85) {
        reasons.push(`${prefix}Critical systolic BP ${bp.systolic} mmHg`);
        critical = true;
      } else if (bp.systolic > 140) {
        reasons.push(`${prefix}Elevated systolic BP ${bp.systolic} mmHg (> 140)`);
        urgent = true;
      }
    }
    if (bp && typeof bp.diastolic === "number") {
      if (bp.diastolic >= 120) {
        reasons.push(`${prefix}Critical diastolic BP ${bp.diastolic} mmHg`);
        critical = true;
      } else if (bp.diastolic > 90) {
        reasons.push(`${prefix}Elevated diastolic BP ${bp.diastolic} mmHg (> 90)`);
        urgent = true;
      }
    }
  };

  checkVitals(latestVitals, "");
  checkVitals(reportedVitals, "Reported ");

  if (durationDays != null) {
    if (durationDays >= 3 && symptoms.some((s) => s === "fever" || s === "high fever")) {
      reasons.push(`Fever persisting ${durationDays} days (requires Dengue/Malaria/Typhoid panel)`);
      urgent = true;
    }
    if (durationDays >= 14 && symptoms.includes("cough")) {
      reasons.push(`Cough persisting ${durationDays} days (requires NTEP TB screening)`);
      urgent = true;
    }
  }

  if (patientAge != null && patientAge >= 65 && symptoms.some((s) => s === "fever" || s === "dizziness")) {
    reasons.push(`Older adult profile (age ${patientAge}) with systemic symptoms`);
    urgent = true;
  }

  const urgency: "routine" | "urgent" | "emergency" = critical ? "emergency" : urgent ? "urgent" : "routine";
  return { redFlag: critical || urgent, urgency, reasons };
}

function buildFollowUps(
  style: string,
  symptoms: string[],
  reportedVitals: Record<string, unknown>,
  durationDays: number | null
): string[] {
  const hasFever = symptoms.some((s) => s === "fever" || s === "high fever");
  const hasWeak = symptoms.some((s) => s === "weakness" || s === "dizziness");

  if (style === "hi_roman") {
    if (hasWeak && !hasFever) {
      const qs: string[] = [];
      if (durationDays == null) qs.push("Yeh kamzori kitne din se hai — achanak shuru hui ya dheere-dheere?");
      qs.push("Kya iske saath chakkar, pasina, bukhar, saans phoolna, ya ulti/dast jaisa kuch aur bhi hua hai?");
      qs.push("Kya haal mein khana-peena kam liya hai, ya sugar/BP ki koi dawai chal rahi hai?");
      return qs.slice(0, 3);
    }
    const qs: string[] = [];
    if (hasFever && reportedVitals.temperature == null) qs.push("Thermometer par bukhar kitna °F aa raha hai?");
    if (hasFever) qs.push("Kya thandi/kampkampi, badan dard, sar dard, rash ya kuch aur bhi hua hai?");
    return qs.length ? qs.slice(0, 3) : ["Yeh lakshan kitne din se hain aur kya iske alawa kuch aur bhi hua hai?"];
  }
  if (style === "hi_devanagari") {
    return [
      "ये लक्षण कितने दिनों से हैं?",
      "क्या इसके साथ बुखार, चक्कर, सांस फूलना या कोई और लक्षण भी हुआ है?",
    ];
  }
  if (style === "pa_roman" || style === "pa_gurmukhi") {
    return style === "pa_roman"
      ? ["Eh takleef kinne dinan ton hai?", "Ki naal bukhar, chakkar, ya hor koi lakshan vi hoya hai?"]
      : ["ਇਹ ਲੱਛਣ ਕਿੰਨੇ ਦਿਨਾਂ ਤੋਂ ਹਨ?", "ਕੀ ਨਾਲ ਬੁਖਾਰ, ਚੱਕਰ ਜਾਂ ਹੋਰ ਕੋਈ ਤਕਲੀਫ਼ ਵੀ ਹੋਈ ਹੈ?"];
  }
  return [
    "How many days have these symptoms lasted?",
    "Have you noticed anything else such as fever, dizziness, rash, or breathing difficulty?",
  ];
}

export async function handleTriage(env: WorkerEnv, body: TriageBody) {
  const started = Date.now();
  const traceId = crypto.randomUUID();
  const spans: SpanSummary[] = [];

  const query = (body.query || "").trim();
  const history = Array.isArray(body.history) ? body.history : [];
  const { lang, style } = detectLanguage(query, body.language || "auto");
  const ent = extractEntities(query, history);

  spans.push({
    name: "language_and_entity_extraction",
    duration_ms: 1,
    status: "ok",
    metadata: { language: lang, style, symptoms: ent.symptoms, duration_days: ent.durationDays },
  });

  const ctxPayload = body.patient_context || {};
  const patient = ctxPayload.patient || null;
  const patientAge = typeof patient?.age === "number" ? patient.age : null;
  const patientGender = patient?.gender || null;
  const patientName =
    patient?.name || `${patient?.firstName || ""} ${patient?.lastName || ""}`.trim();

  const healthData = Array.isArray(ctxPayload.health_data) ? ctxPayload.health_data : [];
  const latestVitals = healthData[0] || null;
  const vitalsTrend: string[] = [];
  if (healthData.length >= 2) {
    const [n, o] = healthData;
    if (typeof n.temperature === "number" && typeof o.temperature === "number" && n.temperature - o.temperature >= 1.0) {
      vitalsTrend.push(`Rising temperature trend (${o.temperature}°F -> ${n.temperature}°F)`);
    }
    if (typeof n.oxygenSaturation === "number" && typeof o.oxygenSaturation === "number" && o.oxygenSaturation - n.oxygenSaturation >= 2) {
      vitalsTrend.push(`Declining SpO2 trend (${o.oxygenSaturation}% -> ${n.oxygenSaturation}%)`);
    }
    if ((n.bloodPressure?.systolic || 0) > 140 && (o.bloodPressure?.systolic || 0) > 140) {
      vitalsTrend.push(`Persistently elevated systolic BP (${o.bloodPressure?.systolic} -> ${n.bloodPressure?.systolic} mmHg)`);
    }
  }

  const meds: string[] = [];
  const seenMeds = new Set<string>();
  for (const rx of ctxPayload.prescriptions || []) {
    for (const m of rx.medicines || []) {
      const label = [m.name, m.dosage].filter(Boolean).join(" ").trim();
      if (label && !seenMeds.has(label.toLowerCase())) {
        seenMeds.add(label.toLowerCase());
        meds.push(label);
      }
    }
  }
  const medsJoined = meds.join(" | ").toLowerCase();
  const medAlerts: string[] = [];
  const hasFever = ent.symptoms.some((s) => s === "fever" || s === "high fever");
  if (hasFever && /(aspirin|ibuprofen|combiflam|diclofenac)/.test(medsJoined)) {
    medAlerts.push("Patient is on an NSAID/Aspirin; avoid extra NSAIDs until dengue is ruled out [KB-INF-01]");
  }
  if (hasFever && /(paracetamol|crocin|dolo)/.test(medsJoined)) {
    medAlerts.push("Active Paracetamol prescription found; avoid stacking overlapping brands [KB-PHARM-01]");
  }
  if (ent.symptoms.some((s) => s === "dizziness" || s === "weakness") && /(metformin|insulin)/.test(medsJoined)) {
    medAlerts.push("Patient takes diabetes medication; check blood glucose promptly for hypoglycemia [KB-ENDO-01]");
  }
  if (ent.symptoms.includes("dizziness") && /(losartan|amlodipine|telmisartan)/.test(medsJoined)) {
    medAlerts.push("Patient takes antihypertensive medication; check BP before next dose [KB-CARD-03]");
  }

  const tRetrieveStart = Date.now();
  const hits = await retrieveClinicalDocs(env, ent.normalizedQuery, {
    k: 4,
    patientAge,
    patientGender,
    includePediatric: ent.includePediatric,
    includeObstetric: ent.includeObstetric,
    minScore: 0.14,
  });
  const citations = toCitations(hits);
  spans.push({
    name: "cloudflare_vectorize_rag_retrieval",
    duration_ms: Date.now() - tRetrieveStart,
    status: "ok",
    metadata: { citations_count: citations.length, top_id: citations[0]?.id || null },
  });

  const { redFlag, urgency, reasons } = evaluateRisk(
    ent.normalizedQuery,
    latestVitals,
    ent.reportedVitals,
    ent.durationDays,
    ent.symptoms,
    patientAge
  );

  let triageStage: "clarifying" | "concluding" = "clarifying";
  if (redFlag) triageStage = "concluding";
  else if (ent.priorUserTurns >= 2) triageStage = "concluding";
  else if (ent.priorUserTurns >= 1 && (ent.explicitConclude || ent.durationDays != null || ent.symptoms.length >= 2 || Object.keys(ent.reportedVitals).length > 0)) triageStage = "concluding";
  else if (ent.explicitConclude && (ent.symptoms.length >= 1 || ent.durationDays != null)) triageStage = "concluding";
  else if (ent.priorUserTurns === 0 && ent.durationDays != null && (ent.symptoms.length >= 2 || Object.keys(ent.reportedVitals).length > 0)) triageStage = "concluding";

  const followUps = buildFollowUps(style, ent.symptoms, ent.reportedVitals, ent.durationDays);
  const checksPerformed = [
    "Language & Romanized HI/PA normalization",
    "Text + MongoDB vital thresholds & trend check",
    "Symptom duration & demographic risk check",
    "Active prescription interaction screen",
    `Multi-turn intake completeness gate (${triageStage})`,
  ];

  let responseText = "";
  let mode: "groq" | "local_fallback" = "local_fallback";
  let llmCalls = 0;

  if ((env.GROQ_API_KEY || "").trim()) {
    const styleInstruction =
      {
        en: "Reply in clear, warm English.",
        hi_devanagari: "Reply strictly in Hindi (Devanagari script).",
        hi_roman: "Reply in natural, easy-to-read Hinglish (Romanized Hindi matching the patient's style).",
        pa_gurmukhi: "Reply strictly in Punjabi (Gurmukhi script).",
        pa_roman: "Reply in natural Romanized Punjabi matching the patient's style.",
      }[style] || "Reply in clear English.";

    const kbBlock = hits
      .map(
        ({ doc }) =>
          `- [${doc.id}] ${doc.title} (${doc.urgency_level || "routine"}): ${doc.summary || ""} | Guidance: ${doc.clinical_guidance || ""}`
      )
      .join("\n");

    const sysPrompt =
      triageStage === "clarifying" && !redFlag
        ? `You are NabhaSIH Rural Primary-Care Clinical Triage Assistant.\n${styleInstruction}\nCURRENT STAGE: SYMPTOM VERIFICATION (INTAKE) — Do NOT conclude with a diagnosis yet.\n1) Warmly acknowledge symptoms in 1 sentence (note relevant vitals/meds ONLY if directly relevant).\n2) Ask 3 concise numbered verification questions checking duration, severity, and whether anything else happened.\n3) End in 1 sentence saying once they reply you will provide a full conclusion (and remind 108 for emergencies). Include one inline KB tag like [KB-GEN-01]. Under 120 words.`
        : `You are NabhaSIH Rural Primary-Care Clinical Triage Assistant.\n${styleInstruction}\nCURRENT STAGE: VERIFIED CONCLUSION — Synthesize all symptoms from conversation + patient records.\nGround advice ONLY in provided KB entries and patient context with inline [KB-...] citations.\nNever give infant/breastfeeding advice to adults.\nIf red_flag is True or urgency is emergency/urgent, prominently advise calling 108 and consulting a doctor.\nKeep concise (~120-160 words).`;

    const humanPrompt = `Patient Query: ${query}
Normalized Symptoms: ${JSON.stringify(ent.symptoms)}
History: ${history.slice(-6).map((h) => `${h.role}: ${h.content}`).join("\n") || "None"}
Patient Context: Name=${patientName || "Guest"}, Age=${patientAge ?? "unknown"}, Gender=${patientGender ?? "unknown"}
Latest DB Vitals: ${JSON.stringify(latestVitals)}
Vitals Trends: ${JSON.stringify(vitalsTrend)}
Reported Vitals: ${JSON.stringify(ent.reportedVitals)}
Active Medications: ${JSON.stringify(meds)}
Medication Alerts: ${JSON.stringify(medAlerts)}
Red Flags: ${redFlag} (${urgency}) — ${reasons.join("; ")}
Suggested Questions: ${JSON.stringify(followUps)}
Retrieved Clinical KB:\n${kbBlock}`;

    const llmStart = Date.now();
    try {
      const llmRes = await invokeGroqChat(env, [
        new SystemMessage(sysPrompt),
        new HumanMessage(humanPrompt),
      ]);
      responseText = llmRes.text;
      mode = "groq";
      llmCalls = 1;
      spans.push({
        name: "langchain_groq_synthesis",
        duration_ms: Date.now() - llmStart,
        status: "ok",
        metadata: { model: llmRes.modelUsed },
      });
    } catch (err) {
      spans.push({
        name: "langchain_groq_synthesis",
        duration_ms: Date.now() - llmStart,
        status: "warning",
        metadata: { error: err instanceof Error ? err.message : "Groq failed" },
      });
    }
  }

  if (!responseText) {
    const topCite = citations[0] ? ` [${citations[0].id}]` : "";
    if (triageStage === "clarifying" && !redFlag) {
      responseText =
        style === "hi_roman"
          ? `Samajh gaya — aapne bataya hai (${query.slice(0, 80)}). Sahi conclusion dene se pehle yeh verify karein:${topCite}\n\n${followUps.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n\nKya iske alawa kuch aur bhi hua hai? Jawab ke baad main proper clinical conclusion dunga. (Emergency mein 108 call karein.)`
          : `I understand you're experiencing ${query.slice(0, 80)}. Before concluding, please verify:${topCite}\n\n${followUps.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n\nPlease share if anything else happened so I can provide a tailored conclusion. (Call 108 for emergencies.)`;
    } else if (redFlag) {
      responseText = `EMERGENCY / URGENT ALERT: ${reasons.join("; ")}. Call 108 immediately or visit Nabha Civil Hospital Emergency.${topCite}`;
    } else {
      const topDoc = hits[0]?.doc;
      responseText = `Clinical Conclusion${topCite}: ${topDoc?.clinical_guidance || "Monitor symptoms, stay hydrated, and consult a Nabha doctor if symptoms persist."}${medAlerts.length ? `\n\nMedication Alert: ${medAlerts.join(" ")}` : ""}`;
    }
  }

  const actionMap = {
    emergency: {
      en: "Call 108 immediately or visit Nabha Civil Hospital Emergency",
      hi: "तुरंत 108 पर कॉल करें या नाभा सिविल अस्पताल इमरजेंसी जाएं",
      pa: "ਤੁਰੰਤ 108 'ਤੇ ਕਾਲ ਕਰੋ ਜਾਂ ਨਾਭਾ ਸਿਵਲ ਹਸਪਤਾਲ ਐਮਰਜੈਂਸੀ ਜਾਓ",
    },
    urgent: {
      en: "Consult a doctor today; call 108 if symptoms worsen",
      hi: "आज ही डॉक्टर से परामर्श लें; लक्षण बिगड़ने पर 108 पर कॉल करें",
      pa: "ਅੱਜ ਹੀ ਡਾਕਟਰ ਨਾਲ ਸਲਾਹ ਕਰੋ; ਲੱਛਣ ਵਧਣ 'ਤੇ 108 'ਤੇ ਕਾਲ ਕਰੋ",
    },
    routine: {
      en: "Monitor symptoms and schedule a teleconsultation if persistent",
      hi: "लक्षणों पर नजर रखें और आराम न मिलने पर डॉक्टर से परामर्श लें",
      pa: "ਲੱਛਣਾਂ 'ਤੇ ਨਜ਼ਰ ਰੱਖੋ ਅਤੇ ਲੋੜ ਪੈਣ 'ਤੇ ਡਾਕਟਰ ਨਾਲ ਸਲਾਹ ਕਰੋ",
    },
  };

  return {
    response: responseText,
    language: lang,
    urgency,
    red_flag: redFlag,
    red_flag_reasons: reasons,
    escalation: {
      required: redFlag,
      action: actionMap[urgency][lang],
      emergency_number: "108",
    },
    citations,
    patient_context_used: {
      has_vitals: Boolean(latestVitals),
      latest_vitals: latestVitals,
      active_medications: meds.slice(0, 10),
      recent_consultations_count: (ctxPayload.consultations?.length || 0) + (ctxPayload.online_prescriptions?.length || 0),
    },
    clinical_checks: {
      triage_stage: triageStage,
      detected_language_style: style,
      normalized_symptoms: ent.symptoms,
      duration_days: ent.durationDays,
      reported_vitals: ent.reportedVitals,
      vitals_trend: vitalsTrend,
      medication_alerts: medAlerts,
      demographic_filters: ent.includePediatric ? [] : ["Excluded pediatric-only KB for adult query"],
      checks_performed: checksPerformed,
      follow_up_questions: followUps,
    },
    mode,
    trace: {
      trace_id: traceId,
      workflow: "clinical_triage",
      mode,
      latency_ms: Date.now() - started,
      spans,
      llm_calls: llmCalls,
      tool_calls: 0,
      red_flag: redFlag,
    },
  };
}
