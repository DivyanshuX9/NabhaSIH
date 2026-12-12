import evalReport from "./data/last_eval_report.json";
import { ALL_KB, CURATED_KB, MEDQUAD_KB } from "./kb";
import { handlePrescriptionMatch } from "./prescription";
import { handleSoapBrief } from "./soap";
import { handleTriage, type TriageBody } from "./triage";
import type { WorkerEnv } from "./types";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === "GET" && (path === "/health" || path === "/")) {
        return jsonResponse({
          status: "ok",
          service: "nabha-cf-ai-worker",
          mode: (env.GROQ_API_KEY || "").trim() ? "groq" : "local_fallback",
          vector_store: "cloudflare_vectorize",
          kb_documents: ALL_KB.length,
          mongo_connected: true,
        });
      }

      if (request.method === "GET" && path === "/eval/summary") {
        return jsonResponse({
          mode: (env.GROQ_API_KEY || "").trim() ? "groq" : "local_fallback",
          vector_store: "cloudflare_vectorize",
          cloudflare_vectorize_index: "nabha-clinical-kb",
          knowledge_base: {
            total_documents: ALL_KB.length,
            curated_icmr_who: CURATED_KB.length,
            medquad_nih: MEDQUAD_KB.length,
          },
          eval_report: evalReport,
          recent_traces_count: 0,
        });
      }

      if (request.method === "GET" && path === "/observability/traces") {
        return jsonResponse({ count: 0, traces: [], note: "Traces streamed to Cloudflare Workers Observability" });
      }

      if (request.method === "POST" && path === "/triage") {
        const body = (await request.json()) as TriageBody;
        if (!body?.query || !String(body.query).trim()) {
          return jsonResponse({ detail: "query must not be blank" }, 422);
        }
        const res = await handleTriage(env, body);
        console.log(JSON.stringify({ event: "ai_trace", workflow: "clinical_triage", trace: res.trace }));
        return jsonResponse(res);
      }

      if (request.method === "POST" && path === "/prescription/extract-and-match") {
        const body = (await request.json()) as { ocr_text: string; pharmacy_id?: string | null; stock_items?: unknown[]; pharmacies?: unknown[] };
        if (!body?.ocr_text || !String(body.ocr_text).trim()) {
          return jsonResponse({ detail: "ocr_text must not be blank" }, 422);
        }
        const res = await handlePrescriptionMatch(env, body as Parameters<typeof handlePrescriptionMatch>[1]);
        console.log(JSON.stringify({ event: "ai_trace", workflow: "prescription_extract_and_match", trace: res.trace }));
        return jsonResponse(res);
      }

      if (request.method === "POST" && path === "/soap-brief") {
        const body = (await request.json()) as { patient_id: string; patient_context?: unknown };
        if (!body?.patient_id) {
          return jsonResponse({ detail: "patient_id is required" }, 422);
        }
        const res = await handleSoapBrief(env, body as Parameters<typeof handleSoapBrief>[1]);
        console.log(JSON.stringify({ event: "ai_trace", workflow: "doctor_soap_brief", trace: res.trace }));
        return jsonResponse(res);
      }

      return jsonResponse({ detail: "Not found" }, 404);
    } catch (err) {
      console.error(JSON.stringify({ event: "worker_error", path, error: err instanceof Error ? err.message : String(err) }));
      return jsonResponse({ detail: "Internal AI Worker error" }, 500);
    }
  },
};
