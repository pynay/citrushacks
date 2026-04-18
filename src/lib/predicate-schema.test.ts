import { describe, it, expect } from "vitest";
import { ParserOutputSchema, buildGeminiResponseSchema } from "./predicate-schema.js";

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
