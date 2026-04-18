import { describe, it, expect } from "vitest";
import { ParserOutputSchema, buildGeminiResponseSchema, CriticOutputSchema, AmbiguitySchema, buildCriticResponseSchema, buildAmbiguityResponseSchema } from "./predicate-schema.js";

describe("ParserOutputSchema", () => {
  it("accepts well-formed output with LAB_VALUE (object form)", () => {
    const input = {
      predicates: [
        {
          raw_text: "ANC >= 1500/uL",
          type: "LAB_VALUE",
          polarity: "INCLUSION",
          structured_form: { metric: "ANC", operator: ">=", value: 1500, unit: "cells/uL" },
          plain_language: "Your white blood cell count is high enough.",
        },
      ],
    };
    const r = ParserOutputSchema.safeParse(input);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.predicates[0].structured_form).toEqual({
        metric: "ANC",
        operator: ">=",
        value: 1500,
        unit: "cells/uL",
      });
    }
  });

  it("accepts JSON-string structured_form and parses it", () => {
    const r = ParserOutputSchema.safeParse({
      predicates: [
        {
          raw_text: "ANC >= 1500/uL",
          type: "LAB_VALUE",
          polarity: "INCLUSION",
          structured_form: '{"metric":"ANC","operator":">=","value":1500}',
          plain_language: "Your WBC is high enough.",
        },
      ],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.predicates[0].structured_form).toEqual({
        metric: "ANC",
        operator: ">=",
        value: 1500,
      });
    }
  });

  it("accepts null structured_form for OTHER", () => {
    const r = ParserOutputSchema.safeParse({
      predicates: [
        {
          raw_text: "Able to comply with study procedures",
          type: "OTHER",
          polarity: "INCLUSION",
          structured_form: null,
          plain_language: "You agree to follow study rules.",
        },
      ],
    });
    expect(r.success).toBe(true);
  });

  it("treats the string 'null' as null", () => {
    const r = ParserOutputSchema.safeParse({
      predicates: [
        {
          raw_text: "Willing to comply",
          type: "OTHER",
          polarity: "INCLUSION",
          structured_form: "null",
          plain_language: "You agree.",
        },
      ],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.predicates[0].structured_form).toBeNull();
  });

  it("rejects unknown type", () => {
    const r = ParserOutputSchema.safeParse({
      predicates: [
        {
          raw_text: "x",
          type: "BOGUS",
          polarity: "INCLUSION",
          structured_form: null,
          plain_language: "x",
        },
      ],
    });
    expect(r.success).toBe(false);
  });

  it("rejects missing raw_text", () => {
    const r = ParserOutputSchema.safeParse({
      predicates: [
        {
          type: "OTHER",
          polarity: "INCLUSION",
          structured_form: null,
          plain_language: "x",
        },
      ],
    });
    expect(r.success).toBe(false);
  });
});

describe("buildGeminiResponseSchema", () => {
  it("produces a schema object with predicates array", () => {
    const s = buildGeminiResponseSchema() as { type: string; properties: { predicates: unknown } };
    expect(s.type).toBe("object");
    expect(s.properties.predicates).toBeDefined();
  });
});

describe("ParserOutputSchema v2", () => {
  it("requires confidence in range [0,1]", () => {
    const input = {
      predicates: [{
        raw_text: "x", type: "OTHER", polarity: "INCLUSION",
        structured_form: null, plain_language: "x", confidence: 0.8,
      }],
    };
    expect(ParserOutputSchema.safeParse(input).success).toBe(true);
    const bad = { predicates: [{ ...input.predicates[0], confidence: 1.5 }] };
    expect(ParserOutputSchema.safeParse(bad).success).toBe(false);
  });

  it("defaults confidence to 1.0 when missing (legacy)", () => {
    const r = ParserOutputSchema.safeParse({
      predicates: [{
        raw_text: "x", type: "OTHER", polarity: "INCLUSION",
        structured_form: null, plain_language: "x",
      }],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.predicates[0].confidence).toBe(1.0);
  });
});

describe("CriticOutputSchema", () => {
  it("accepts well-formed critic output", () => {
    const r = CriticOutputSchema.safeParse({
      issues: [
        { type: "MISSED_CRITERION", description: "age criterion not captured", suggested_fix: "add DEMOGRAPHIC predicate" },
      ],
      should_repair: true,
    });
    expect(r.success).toBe(true);
  });

  it("accepts empty issues list with should_repair=false", () => {
    const r = CriticOutputSchema.safeParse({ issues: [], should_repair: false });
    expect(r.success).toBe(true);
  });

  it("rejects unknown issue type", () => {
    const r = CriticOutputSchema.safeParse({
      issues: [{ type: "BOGUS", description: "x", suggested_fix: "y" }],
      should_repair: false,
    });
    expect(r.success).toBe(false);
  });
});

describe("AmbiguitySchema", () => {
  it("accepts all four ambiguity types", () => {
    for (const t of ["NEEDS_LAB_VALUES", "NEEDS_CLINICAL_JUDGMENT", "NEEDS_DEFINITION", "NEEDS_RECENT_IMAGING"]) {
      expect(AmbiguitySchema.safeParse({ ambiguity_type: t, doctor_question: "What are my labs?" }).success).toBe(true);
    }
  });

  it("rejects empty doctor_question", () => {
    expect(AmbiguitySchema.safeParse({ ambiguity_type: "NEEDS_LAB_VALUES", doctor_question: "" }).success).toBe(false);
  });

  it("rejects unknown ambiguity_type", () => {
    expect(AmbiguitySchema.safeParse({ ambiguity_type: "BOGUS", doctor_question: "x" }).success).toBe(false);
  });

  it("rejects whitespace-only doctor_question", () => {
    expect(AmbiguitySchema.safeParse({ ambiguity_type: "NEEDS_LAB_VALUES", doctor_question: "   " }).success).toBe(false);
    expect(AmbiguitySchema.safeParse({ ambiguity_type: "NEEDS_LAB_VALUES", doctor_question: "\n\t" }).success).toBe(false);
  });
});

describe("buildCriticResponseSchema", () => {
  it("produces nested schema with issues array", () => {
    const s = buildCriticResponseSchema() as { properties: { issues: { type: string } } };
    expect(s.properties.issues.type).toBe("array");
  });
});

describe("buildAmbiguityResponseSchema", () => {
  it("produces a schema with required fields", () => {
    const s = buildAmbiguityResponseSchema() as { required: string[] };
    expect(s.required).toContain("ambiguity_type");
    expect(s.required).toContain("doctor_question");
  });
});
