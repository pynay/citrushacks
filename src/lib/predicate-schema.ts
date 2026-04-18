import { z } from "zod";

const PredicateTypeSchema = z.enum([
  "DIAGNOSIS",
  "STAGE",
  "PRIOR_TREATMENT",
  "LAB_VALUE",
  "DEMOGRAPHIC",
  "COMORBIDITY",
  "PERFORMANCE_STATUS",
  "OTHER",
]);

const PolaritySchema = z.enum(["INCLUSION", "EXCLUSION"]);

// structured_form arrives from Gemini as a string (JSON-serialized) or null.
// Coerce to object-or-null on the way in so downstream code sees the shape it expects.
const StructuredFormSchema = z.preprocess(
  (val) => {
    if (val === null || val === undefined) return null;
    if (typeof val === "object") return val;
    if (typeof val === "string") {
      const t = val.trim();
      if (t === "" || t === "null") return null;
      try {
        return JSON.parse(t);
      } catch {
        return val; // let z.record reject it below
      }
    }
    return val;
  },
  z.record(z.unknown()).nullable(),
);

export const ParsedPredicateSchema = z.object({
  raw_text: z.string().min(1),
  type: PredicateTypeSchema,
  polarity: PolaritySchema,
  structured_form: StructuredFormSchema,
  plain_language: z.string().min(1),
  // confidence is required in the Gemini wire schema (model always emits it).
  // The Zod default(1.0) is a safety net for replaying stored/legacy payloads.
  confidence: z.number().min(0).max(1).default(1.0),
});

export const ParserOutputSchema = z.object({
  predicates: z.array(ParsedPredicateSchema),
});

export type ParsedPredicate = z.infer<typeof ParsedPredicateSchema>;
export type ParserOutput = z.infer<typeof ParserOutputSchema>;

export function buildGeminiResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      predicates: {
        type: "array",
        items: {
          type: "object",
          properties: {
            raw_text: { type: "string" },
            type: {
              type: "string",
              enum: [
                "DIAGNOSIS",
                "STAGE",
                "PRIOR_TREATMENT",
                "LAB_VALUE",
                "DEMOGRAPHIC",
                "COMORBIDITY",
                "PERFORMANCE_STATUS",
                "OTHER",
              ],
            },
            polarity: { type: "string", enum: ["INCLUSION", "EXCLUSION"] },
            // Gemini's responseSchema subset doesn't reliably support freeform
            // objects — it interprets `properties: {}` as "no keys allowed".
            // Emit JSON-as-string and parse on our side; Zod enforces shape.
            structured_form: {
              type: "string",
              nullable: true,
              description:
                "JSON-serialized structured fields for this predicate, or the string \"null\" / null if too vague to structure. Example: '{\"metric\":\"ANC\",\"operator\":\">=\",\"value\":1500,\"unit\":\"cells/uL\"}'",
            },
            plain_language: { type: "string" },
            confidence: { type: "number", description: "0.0-1.0 confidence this predicate is correctly extracted" },
          },
          required: ["raw_text", "type", "polarity", "structured_form", "plain_language", "confidence"],
        },
      },
    },
    required: ["predicates"],
  };
}

export const CriticIssueSchema = z.object({
  type: z.enum(["MISSED_CRITERION", "WRONG_POLARITY", "SCHEMA_MISMATCH", "SHOULD_SPLIT", "DUPLICATE"]),
  description: z.string(),
  suggested_fix: z.string(),
});

export const CriticOutputSchema = z.object({
  issues: z.array(CriticIssueSchema),
  should_repair: z.boolean(),
});

export type CriticIssue = z.infer<typeof CriticIssueSchema>;
export type CriticOutput = z.infer<typeof CriticOutputSchema>;

// The ambiguity router runs ONCE PER PREDICATE (never returns a list).
// Callers iterate predicates in parallel, invoking the router per item.
export const AmbiguitySchema = z.object({
  ambiguity_type: z.enum(["NEEDS_LAB_VALUES", "NEEDS_CLINICAL_JUDGMENT", "NEEDS_DEFINITION", "NEEDS_RECENT_IMAGING"]),
  doctor_question: z.string().refine((s) => s.trim().length > 0, "doctor_question must not be whitespace-only"),
});

export type AmbiguityOutput = z.infer<typeof AmbiguitySchema>;

export function buildCriticResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      issues: {
        type: "array",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["MISSED_CRITERION", "WRONG_POLARITY", "SCHEMA_MISMATCH", "SHOULD_SPLIT", "DUPLICATE"] },
            description: { type: "string" },
            suggested_fix: { type: "string" },
          },
          required: ["type", "description", "suggested_fix"],
        },
      },
      should_repair: { type: "boolean" },
    },
    required: ["issues", "should_repair"],
  };
}

export function buildAmbiguityResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      ambiguity_type: { type: "string", enum: ["NEEDS_LAB_VALUES", "NEEDS_CLINICAL_JUDGMENT", "NEEDS_DEFINITION", "NEEDS_RECENT_IMAGING"] },
      doctor_question: { type: "string" },
    },
    required: ["ambiguity_type", "doctor_question"],
  };
}
