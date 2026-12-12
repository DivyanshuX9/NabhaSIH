export interface KBDoc {
  id: string;
  title: string;
  category: string;
  urgency_level?: string;
  keywords?: string[];
  red_flags?: string[];
  summary?: string;
  clinical_guidance?: string;
  home_care_advice?: string;
  escalation_criteria?: string;
  multilingual_notes?: Record<string, string>;
  age_group?: string;
  sex_specific?: string;
  source?: string;
}

export interface PatientContextPayload {
  patient?: {
    id?: string;
    _id?: string;
    firstName?: string;
    lastName?: string;
    name?: string;
    age?: number;
    gender?: string;
    village?: string;
  } | null;
  health_data?: Array<{
    heartRate?: number;
    temperature?: number;
    oxygenSaturation?: number;
    bloodPressure?: { systolic?: number; diastolic?: number };
    timestamp?: string;
    createdAt?: string;
  }>;
  prescriptions?: Array<{
    diagnosis?: string;
    medicines?: Array<{ name?: string; dosage?: string; frequency?: string }>;
  }>;
  consultations?: Array<{ description?: string; reply?: string }>;
  online_prescriptions?: Array<{ title?: string; description?: string }>;
  appointments?: Array<{ symptoms?: string; date?: string; status?: string }>;
  target_appointment?: { symptoms?: string } | null;
}

export interface CitationItem {
  id: string;
  title: string;
  category: string;
  score: number;
}

export interface SpanSummary {
  name: string;
  duration_ms: number;
  status: string;
  metadata: Record<string, unknown>;
}

export interface TraceSummary {
  trace_id: string;
  workflow: string;
  mode: string;
  latency_ms: number;
  spans: SpanSummary[];
  llm_calls: number;
  tool_calls: number;
  red_flag?: boolean | null;
}

export interface WorkerEnv {
  AI: Ai;
  CLINICAL_INDEX: VectorizeIndex;
  GROQ_API_KEY: string;
  GROQ_MODEL?: string;
}
