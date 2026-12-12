import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { retrieveClinicalDocs, toCitations } from "./kb";
import { invokeGroqStructured } from "./llm";
import type { PatientContextPayload, WorkerEnv } from "./types";

const SoapSchema = z.object({
  subjective: z.string(),
  objective_summary: z.string(),
  assessment: z.string(),
  plan: z.array(z.string()),
});

export async function handleSoapBrief(
  env: WorkerEnv,
  body: { patient_id: string; patient_context?: PatientContextPayload | null }
) {
  const started = Date.now();
  const ctx = body.patient_context || {};
  const patient = ctx.patient || {};
  const patientName = patient.name || `${patient.firstName || ""} ${patient.lastName || ""}`.trim() || "Patient";

  const health = ctx.health_data || [];
  const latest = health[0] || null;
  const rxs = ctx.prescriptions || [];
  const consults = ctx.consultations || [];
  const onlineRxs = ctx.online_prescriptions || [];
  const appts = ctx.appointments || [];

  const abnormalFlags: string[] = [];
  if (latest) {
    if (typeof latest.temperature === "number" && latest.temperature > 100.4) abnormalFlags.push(`HIGH_TEMPERATURE (${latest.temperature}°F)`);
    if (typeof latest.oxygenSaturation === "number" && latest.oxygenSaturation < 90) abnormalFlags.push(`LOW_OXYGEN (${latest.oxygenSaturation}%)`);
    if (typeof latest.heartRate === "number" && latest.heartRate > 120) abnormalFlags.push(`HIGH_HEART_RATE (${latest.heartRate} bpm)`);
    if ((latest.bloodPressure?.systolic || 0) > 140 || (latest.bloodPressure?.diastolic || 0) > 90) {
      abnormalFlags.push(`HIGH_BLOOD_PRESSURE (${latest.bloodPressure?.systolic}/${latest.bloodPressure?.diastolic} mmHg)`);
    }
  }

  const meds: string[] = [];
  for (const rx of rxs) {
    for (const m of rx.medicines || []) {
      const label = [m.name, m.dosage].filter(Boolean).join(" ").trim();
      if (label && !meds.includes(label)) meds.push(label);
    }
  }

  const querySeed = [
    appts[0]?.symptoms || "",
    consults[0]?.description || "",
    rxs[0]?.diagnosis || "",
    abnormalFlags.join(" "),
  ]
    .filter(Boolean)
    .join(" ") || "primary care consultation";

  const hits = await retrieveClinicalDocs(env, querySeed, {
    k: 3,
    patientAge: typeof patient.age === "number" ? patient.age : null,
    patientGender: patient.gender || null,
    minScore: 0.1,
  });
  const citations = toCitations(hits);

  const urgency: "routine" | "urgent" | "emergency" =
    (latest?.oxygenSaturation != null && latest.oxygenSaturation < 90) ||
    (latest?.temperature != null && latest.temperature >= 102) ||
    (latest?.bloodPressure?.systolic != null && latest.bloodPressure.systolic >= 180)
      ? "emergency"
      : abnormalFlags.length > 0
        ? "urgent"
        : "routine";

  let subjective = consults.map((c) => c.description).filter(Boolean).join(" | ") || appts[0]?.symptoms || "No subjective complaints documented.";
  let objectiveSummary = latest
    ? `Latest vitals: HR ${latest.heartRate ?? "--"} bpm, Temp ${latest.temperature ?? "--"}°F, SpO2 ${latest.oxygenSaturation ?? "--"}%, BP ${latest.bloodPressure?.systolic ?? "--"}/${latest.bloodPressure?.diastolic ?? "--"} mmHg.${abnormalFlags.length ? ` Flagged: ${abnormalFlags.join(", ")}.` : ""}`
    : "No vitals recorded on file.";
  let assessment = `Pre-consultation synthesis for ${patientName} (${urgency.toUpperCase()}).`;
  let plan = [
    "Verify current symptoms, vitals trend, and medication adherence.",
    "Order targeted primary-care labs as clinically indicated.",
  ];
  let mode: "groq" | "local_fallback" = "local_fallback";
  let llmCalls = 0;

  if ((env.GROQ_API_KEY || "").trim()) {
    try {
      const res = await invokeGroqStructured(env, SoapSchema, [
        new SystemMessage("Generate a concise clinical pre-consultation SOAP brief grounded strictly in the provided patient records and KB citations."),
        new HumanMessage(
          `Patient: ${patientName}, Age: ${patient.age ?? "unknown"}, Gender: ${patient.gender ?? "unknown"}\nHealth Data: ${JSON.stringify(health.slice(0, 3))}\nPrescriptions: ${JSON.stringify(rxs)}\nConsultations: ${JSON.stringify(consults)}\nAppointments: ${JSON.stringify(appts)}\nAbnormal Flags: ${JSON.stringify(abnormalFlags)}\nKB Citations: ${hits.map((h) => `[${h.doc.id}] ${h.doc.title}: ${h.doc.clinical_guidance}`).join("\n")}`
        ),
      ]);
      subjective = res.data.subjective;
      objectiveSummary = res.data.objective_summary;
      assessment = res.data.assessment;
      plan = res.data.plan;
      mode = "groq";
      llmCalls = 1;
    } catch {
      // Deterministic fallback above
    }
  }

  return {
    patient: {
      id: body.patient_id,
      name: patientName,
      age: patient.age ?? null,
      gender: patient.gender ?? null,
      village: patient.village ?? null,
    },
    soap: {
      subjective,
      objective: {
        summary: objectiveSummary,
        latest_vitals: latest,
        abnormal_flags: abnormalFlags,
        active_medications: meds,
      },
      assessment,
      plan,
    },
    urgency,
    citations,
    records_summary: {
      health_data_count: health.length,
      prescriptions_count: rxs.length,
      consultations_count: consults.length,
      online_prescriptions_count: onlineRxs.length,
      appointments_count: appts.length,
    },
    mode,
    trace: {
      trace_id: crypto.randomUUID(),
      workflow: "doctor_soap_brief",
      mode,
      latency_ms: Date.now() - started,
      spans: [],
      llm_calls: llmCalls,
      tool_calls: 0,
      red_flag: urgency !== "routine",
    },
  };
}
