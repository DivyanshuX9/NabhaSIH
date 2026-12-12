import { ChatGroq } from "@langchain/groq";
import type { BaseMessage } from "@langchain/core/messages";
import type { z } from "zod";
import type { WorkerEnv } from "./types";

const GROQ_CANDIDATES = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "llama-3.3-70b-versatile",
];

export async function invokeGroqChat(
  env: WorkerEnv,
  messages: BaseMessage[],
  temperature = 0.2
): Promise<{ text: string; modelUsed: string }> {
  const apiKey = (env.GROQ_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("GROQ_API_KEY missing");
  }
  const preferred = (env.GROQ_MODEL || "openai/gpt-oss-120b").trim();
  const candidates = [preferred, ...GROQ_CANDIDATES.filter((m) => m !== preferred)];

  let lastErr: unknown = null;
  for (const modelName of candidates) {
    try {
      const llm = new ChatGroq({
        apiKey,
        model: modelName,
        temperature,
        maxRetries: 1,
      });
      const res = await llm.invoke(messages);
      const raw = typeof res.content === "string"
        ? res.content
        : Array.isArray(res.content)
          ? res.content.map((c: unknown) => (typeof c === "string" ? c : (c as { text?: string })?.text || "")).join(" ")
          : String(res.content || "");
      const cleaned = raw.trim();
      if (cleaned) {
        return { text: cleaned, modelUsed: modelName };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("All Groq models failed");
}

export async function invokeGroqStructured<T extends z.ZodTypeAny>(
  env: WorkerEnv,
  schema: T,
  messages: BaseMessage[]
): Promise<{ data: z.infer<T>; modelUsed: string }> {
  const apiKey = (env.GROQ_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("GROQ_API_KEY missing");
  }
  const preferred = (env.GROQ_MODEL || "openai/gpt-oss-120b").trim();
  const candidates = [preferred, ...GROQ_CANDIDATES.filter((m) => m !== preferred)];

  let lastErr: unknown = null;
  for (const modelName of candidates) {
    try {
      const llm = new ChatGroq({
        apiKey,
        model: modelName,
        temperature: 0,
        maxRetries: 1,
      });
      const structured = llm.withStructuredOutput(schema);
      const data = await structured.invoke(messages);
      return { data, modelUsed: modelName };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Structured Groq extraction failed");
}
