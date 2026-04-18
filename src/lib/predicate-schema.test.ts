import { describe, it, expect } from "vitest";
import { ParserOutputSchema, buildGeminiResponseSchema } from "./predicate-schema.js";

describe("ParserOutputSchema", () => {
  it("accepts well-formed output with LAB_VALUE", () => {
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
