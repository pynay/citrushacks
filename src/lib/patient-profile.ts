import { z } from "zod";
import { parseWithSchema } from "./gemini.js";

export const PatientProfileSchema = z.object({
  age: z.number().nullable(),
  sex: z.enum(["MALE", "FEMALE", "OTHER"]).nullable(),
  diagnosis: z.string().nullable(),
  stage: z.string().nullable(),
  biomarkers: z.array(z.string()),
  prior_treatments: z.array(z.string()),
  ecog: z.number().min(0).max(4).nullable(),
  location: z.object({
    city: z.string().nullable(),
    state: z.string().nullable(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
  }).nullable(),
  lab_values: z.record(z.union([z.number(), z.string()])),
});

export type PatientProfile = z.infer<typeof PatientProfileSchema>;

const SYSTEM_PROMPT = `You extract a structured patient profile from a free-text description.

Return JSON matching this schema:
{
  "age": number | null,
  "sex": "MALE" | "FEMALE" | "OTHER" | null,
  "diagnosis": string | null,
  "stage": string | null,
  "biomarkers": string[],
  "prior_treatments": string[],
  "ecog": number | null,
  "location": { "city": string|null, "state": string|null, "lat": number|null, "lng": number|null } | null,
  "lab_values": JSON-stringified object of {metric: value}, or "{}" if none
}

If a field isn't mentioned, set it to null (or empty array for lists). Never omit fields. Do not invent values. For lab_values, only include metrics explicitly stated. For location, use lat/lng ONLY if the description explicitly gives coordinates; otherwise leave them null (the city + state are enough for downstream geocoding).`;

function buildResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      age: { type: "number", nullable: true },
      sex: { type: "string", enum: ["MALE", "FEMALE", "OTHER"], nullable: true },
      diagnosis: { type: "string", nullable: true },
      stage: { type: "string", nullable: true },
      biomarkers: { type: "array", items: { type: "string" } },
      prior_treatments: { type: "array", items: { type: "string" } },
      ecog: { type: "number", nullable: true },
      location: {
        type: "object",
        nullable: true,
        properties: {
          city: { type: "string", nullable: true },
          state: { type: "string", nullable: true },
          lat: { type: "number", nullable: true },
          lng: { type: "number", nullable: true },
        },
      },
      lab_values: { type: "string", description: "JSON-stringified object of {metric: value} pairs; use '{}' if none" },
    },
    required: ["age", "sex", "diagnosis", "stage", "biomarkers", "prior_treatments", "ecog", "location", "lab_values"],
  };
}

function coerceLabValues(v: unknown): Record<string, number | string> {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, number | string>;
  if (typeof v === "string") {
    const t = v.trim();
    if (t === "" || t === "{}") return {};
    try { return JSON.parse(t); } catch { return {}; }
  }
  return {};
}

export async function extractPatientProfile(description: string): Promise<PatientProfile> {
  const raw = await parseWithSchema<Record<string, unknown>>({
    systemInstruction: SYSTEM_PROMPT,
    userContent: description,
    responseSchema: buildResponseSchema(),
    logFile: `profile-${Date.now()}.jsonl`,
  });
  const normalized = { ...raw, lab_values: coerceLabValues(raw.lab_values) };
  return PatientProfileSchema.parse(normalized);
}
