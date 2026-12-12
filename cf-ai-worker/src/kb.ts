import curatedRaw from "./data/clinical_triage_kb.json";
import medquadRaw from "./data/medquad_primary_care.json";
import type { CitationItem, KBDoc, WorkerEnv } from "./types";

export const CURATED_KB: KBDoc[] = (curatedRaw as KBDoc[]).map((d) => ({
  ...d,
  source: d.source || "curated_icmr_who",
}));

export const MEDQUAD_KB: KBDoc[] = (medquadRaw as KBDoc[]).map((d) => ({
  ...d,
  source: d.source || "medquad_nih",
}));

export const ALL_KB: KBDoc[] = [...CURATED_KB, ...MEDQUAD_KB];
const KB_BY_ID = new Map<string, KBDoc>(ALL_KB.map((d) => [d.id, d]));

const ROMANIZED_MAP: Array<[RegExp, string, string]> = [
  [/\b(?:tez\s+bukh?aar|tez\s+bukhar|high\s+bukhar)\b/i, "high fever temperature chills", "high fever"],
  [/\b(?:bukh?aar|bukhar|taap|tap)\b/i, "fever temperature viral fever", "fever"],
  [/\b(?:thandi|thand\s+lag|kampkampi|kambni|kaanp)\b/i, "chills rigors shivering", "chills"],
  [/\b(?:khaansi|khansi|khangan|khangh)\b/i, "cough respiratory", "cough"],
  [/\b(?:zukam|zukaam|sardi|naak\s+behna)\b/i, "cold runny nose coryza", "common cold"],
  [/\b(?:gala\s+kharab|gale\s+me\s+dard|gale\s+vich\s+dard)\b/i, "sore throat", "sore throat"],
  [/\b(?:sir\s+dard|sar\s+dard|sardard)\b/i, "headache", "headache"],
  [/\b(?:badan\s+dard|jism\s+dard|pinday\s+dard)\b/i, "body ache myalgia", "body ache"],
  [/\b(?:pet\s+dard|pet\s+me\s+dard|dhid\s+dard)\b/i, "abdominal pain stomach pain", "abdominal pain"],
  [/\b(?:ulti|ultiyan|qay|vomiting)\b/i, "vomiting nausea", "vomiting"],
  [/\b(?:dast|julab|loose\s+motion)\b/i, "diarrhea loose motions dehydration", "diarrhea"],
  [/\b(?:chakkar|chakar|ghabrahat)\b/i, "dizziness vertigo dehydration", "dizziness"],
  [/\b(?:kamzori|kamjori|thakan|susti)\b/i, "fatigue weakness lethargy anemia hydration", "weakness"],
  [/\b(?:saans|saah|dum\s+ghut)\b/i, "shortness of breath dyspnea breathing", "breathing difficulty"],
  [/\b(?:seene|sine|chhati|chhaati)\b/i, "chest cardiac", "chest symptom"],
  [/\b(?:peshab|pishab)\b/i, "urination uti urinary", "urinary symptom"],
  [/\b(?:jalan|sujan|khujli|daane|dane)\b/i, "burning itching rash", "rash/burning"],
  [/\b(?:khoon|khun|lahu)\b/i, "bleeding hemorrhage", "bleeding"],
  [/\b(?:behosh|behoshi|daura)\b/i, "unconscious fainted seizure", "unconsciousness/seizure"],
  [/\b(?:sugar|shugar|madhumeh)\b/i, "diabetes blood sugar", "blood sugar"],
  [/\b(?:bp|blood\s+pressure)\b/i, "blood pressure hypertension", "blood pressure"],
];

export function normalizeClinicalQuery(query: string): {
  normalizedQuery: string;
  symptoms: string[];
} {
  const raw = (query || "").trim();
  const expansions: string[] = [];
  const symptoms: string[] = [];
  for (const [pattern, eng, label] of ROMANIZED_MAP) {
    if (pattern.test(raw)) {
      expansions.push(eng);
      if (!symptoms.includes(label)) symptoms.push(label);
    }
  }
  return {
    normalizedQuery: expansions.length ? `${raw} ${expansions.join(" ")}` : raw,
    symptoms,
  };
}

function tokenize(text: string): Set<string> {
  const matches = (text || "").toLowerCase().match(/[\w\u0900-\u097F\u0A00-\u0A7F]{2,}/g) || [];
  return new Set(matches);
}

export async function retrieveClinicalDocs(
  env: WorkerEnv,
  query: string,
  options: {
    k?: number;
    patientAge?: number | null;
    patientGender?: string | null;
    includePediatric?: boolean;
    includeObstetric?: boolean;
    minScore?: number;
  } = {}
): Promise<Array<{ doc: KBDoc; score: number }>> {
  const k = options.k ?? 4;
  const minScore = options.minScore ?? 0.14;
  const { normalizedQuery } = normalizeClinicalQuery(query);
  const qLower = normalizedQuery.toLowerCase();
  const qTokens = tokenize(normalizedQuery);

  // Query Cloudflare Workers AI (@cf/baai/bge-m3) + Vectorize binding directly at edge
  const vectorScores = new Map<string, number>();
  try {
    if (env.AI && env.CLINICAL_INDEX) {
      const embRes = (await env.AI.run("@cf/baai/bge-m3", {
        text: [normalizedQuery],
      })) as { data?: number[][] };
      const vec = embRes?.data?.[0];
      if (Array.isArray(vec) && vec.length > 0) {
        const matches = await env.CLINICAL_INDEX.query(vec, {
          topK: Math.max(k * 2, 8),
          returnMetadata: "all",
        });
        for (const m of matches.matches || []) {
          vectorScores.set(m.id, Math.max(0, Number(m.score || 0)));
        }
      }
    }
  } catch {
    // Graceful degradation to local keyword/token scoring
  }

  const isAdultKnown = options.patientAge != null && options.patientAge >= 14;
  const isMaleKnown = (options.patientGender || "").toLowerCase() === "male";
  const selfMarkers = ["mereko", "mujhe", "mainu", "menu", "i have", "my ", "i am", "i feel"];
  const looksLikeAdultSelf =
    selfMarkers.some((m) => qLower.includes(m)) && !options.includePediatric;

  const hits: Array<{ doc: KBDoc; score: number }> = [];
  const fallbacks: Array<{ doc: KBDoc; score: number }> = [];

  for (const doc of ALL_KB) {
    if (doc.age_group === "pediatric" && !options.includePediatric) {
      if (isAdultKnown || looksLikeAdultSelf) continue;
    }
    if (doc.sex_specific === "female" && isMaleKnown && !options.includeObstetric) {
      continue;
    }

    const kws = doc.keywords || [];
    const kwHits = kws.filter((kw) => qLower.includes(kw.toLowerCase())).length;
    const kwBoost = Math.min(0.45, kwHits * 0.15);

    const docTokens = tokenize(
      `${doc.title} ${doc.category} ${kws.join(" ")} ${doc.summary || ""}`
    );
    let overlap = 0;
    for (const tok of qTokens) {
      if (docTokens.has(tok)) overlap += 1;
    }
    const lexicalScore = qTokens.size > 0 ? Math.min(0.5, (overlap / Math.min(qTokens.size, 6)) * 0.5) : 0;

    let score = lexicalScore + kwBoost + (doc.source === "curated_icmr_who" ? 0.04 : 0);
    const vecScore = vectorScores.get(doc.id);
    if (vecScore != null) {
      score = 0.5 * score + 0.5 * vecScore;
    }
    const finalScore = Number(Math.min(1.0, score).toFixed(4));
    fallbacks.push({ doc, score: finalScore });
    if (finalScore >= minScore) {
      hits.push({ doc, score: finalScore });
    }
  }

  if (hits.length > 0) {
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, k);
  }

  fallbacks.sort((a, b) => b.score - a.score);
  const general = fallbacks.filter(
    (p) =>
      (p.doc.age_group || "all") === "all" &&
      ["primary_care", "infectious_disease", "pharmacology"].includes(p.doc.category)
  );
  return general.length > 0 ? general.slice(0, 1) : fallbacks.slice(0, 1);
}

export function getDocById(id: string): KBDoc | undefined {
  return KB_BY_ID.get(id);
}

export function toCitations(hits: Array<{ doc: KBDoc; score: number }>): CitationItem[] {
  return hits.map(({ doc, score }) => ({
    id: doc.id,
    title: doc.title,
    category: doc.category,
    score,
  }));
}
