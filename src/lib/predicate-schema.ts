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

export const ParsedPredicateSchema = z.object({
  raw_text: z.string().min(1),
  type: PredicateTypeSchema,
  polarity: PolaritySchema,
  structured_form: z.record(z.unknown()).nullable(),
  plain_language: z.string().min(1),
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
            structured_form: {
              type: "object",
              nullable: true,
              properties: {},
            },
            plain_language: { type: "string" },
          },
          required: ["raw_text", "type", "polarity", "structured_form", "plain_language"],
        },
      },
    },
    required: ["predicates"],
  };
}
