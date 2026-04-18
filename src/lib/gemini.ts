import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

dotenv.config({ path: ".env.local" });
dotenv.config();

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  throw new Error("GEMINI_API_KEY is not set. Copy .env.example to .env.local and add your key.");
}

export const ai = new GoogleGenAI({ apiKey: API_KEY });

export const PARSE_MODEL = "gemini-2.5-flash";
export const EMBED_MODEL = "gemini-embedding-001";
export const EMBED_DIM = 768;

interface LogEntry {
  timestamp: string;
  model: string;
  kind: "embed" | "parse";
  input: unknown;
  output: unknown;
  error?: string;
  duration_ms: number;
}

export function logCall(filename: string, entry: LogEntry): void {
  mkdirSync("logs", { recursive: true });
  appendFileSync(join("logs", filename), JSON.stringify(entry) + "\n");
}

export async function embedBatch(texts: string[]): Promise<Float32Array[]> {
  const start = Date.now();
  try {
    const res = await ai.models.embedContent({
      model: EMBED_MODEL,
      contents: texts.map((t) => ({ parts: [{ text: t }] })),
      config: { outputDimensionality: EMBED_DIM },
    });
    const embeddings = (res.embeddings ?? []).map((e) => new Float32Array(e.values ?? []));
    logCall("gemini-embed.jsonl", {
      timestamp: new Date().toISOString(),
      model: EMBED_MODEL,
      kind: "embed",
      input: { count: texts.length },
      output: { count: embeddings.length, dim: embeddings[0]?.length ?? 0 },
      duration_ms: Date.now() - start,
    });
    return embeddings;
  } catch (e) {
    logCall("gemini-embed.jsonl", {
      timestamp: new Date().toISOString(),
      model: EMBED_MODEL,
      kind: "embed",
      input: { count: texts.length },
      output: null,
      error: String(e),
      duration_ms: Date.now() - start,
    });
    throw e;
  }
}

export async function parseWithSchema<T>(args: {
  systemInstruction: string;
  userContent: string;
  responseSchema: unknown;
  logFile: string;
}): Promise<T> {
  const start = Date.now();
  try {
    const res = await ai.models.generateContent({
      model: PARSE_MODEL,
      contents: [{ role: "user", parts: [{ text: args.userContent }] }],
      config: {
        systemInstruction: args.systemInstruction,
        responseMimeType: "application/json",
        responseSchema: args.responseSchema,
        temperature: 0.1,
      },
    });
    const text = res.text;
    if (!text) throw new Error("Empty response from Gemini");
    const parsed = JSON.parse(text) as T;
    logCall(args.logFile, {
      timestamp: new Date().toISOString(),
      model: PARSE_MODEL,
      kind: "parse",
      input: args.userContent,
      output: parsed,
      duration_ms: Date.now() - start,
    });
    return parsed;
  } catch (e) {
    logCall(args.logFile, {
      timestamp: new Date().toISOString(),
      model: PARSE_MODEL,
      kind: "parse",
      input: args.userContent,
      output: null,
      error: String(e),
      duration_ms: Date.now() - start,
    });
    throw e;
  }
}
