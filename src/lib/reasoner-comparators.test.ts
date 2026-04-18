import { describe, it, expect } from "vitest";
import { resolveStructuredPredicate } from "./reasoner-comparators.js";
import type { Predicate } from "./types.js";
import type { PatientProfile } from "./patient-profile.js";

function emptyProfile(): PatientProfile {
  return {
    age: null, sex: null, diagnosis: null, stage: null,
    biomarkers: [], prior_treatments: [], ecog: null, location: null, lab_values: {},
  };
}

function pred(overrides: Partial<Predicate> & Pick<Predicate, "type" | "polarity" | "structured_form">): Predicate {
  return {
    nct_id: "x",
    type: overrides.type,
    polarity: overrides.polarity,
    raw_text: overrides.raw_text ?? "r",
    structured_form: overrides.structured_form,
    plain_language: overrides.plain_language ?? "p",
    confidence: overrides.confidence ?? 1,
    ambiguity_type: overrides.ambiguity_type ?? null,
    doctor_question: overrides.doctor_question ?? null,
    id: overrides.id,
  };
}

describe("resolveStructuredPredicate", () => {
  it("DEMOGRAPHIC age >= 18, patient 45 -> MEETS", () => {
    const p = pred({ type: "DEMOGRAPHIC", polarity: "INCLUSION",
      structured_form: { field: "age", operator: ">=", value: 18 } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), age: 45 })).toBe("MEETS");
  });

  it("DEMOGRAPHIC age >= 18, patient 12 -> DOESNT_MEET", () => {
    const p = pred({ type: "DEMOGRAPHIC", polarity: "INCLUSION",
      structured_form: { field: "age", operator: ">=", value: 18 } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), age: 12 })).toBe("DOESNT_MEET");
  });

  it("DEMOGRAPHIC age unknown -> UNKNOWN", () => {
    const p = pred({ type: "DEMOGRAPHIC", polarity: "INCLUSION",
      structured_form: { field: "age", operator: ">=", value: 18 } });
    expect(resolveStructuredPredicate(p, emptyProfile())).toBe("UNKNOWN");
  });

  it("DEMOGRAPHIC attribute=age (legacy key) still works", () => {
    const p = pred({ type: "DEMOGRAPHIC", polarity: "INCLUSION",
      structured_form: { attribute: "age", operator: ">=", value: 18 } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), age: 45 })).toBe("MEETS");
  });

  it("LAB_VALUE metric match with operator -> MEETS/DOESNT_MEET", () => {
    const p = pred({ type: "LAB_VALUE", polarity: "INCLUSION",
      structured_form: { metric: "ANC", operator: ">=", value: 1500 } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), lab_values: { ANC: 2000 } })).toBe("MEETS");
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), lab_values: { ANC: 1000 } })).toBe("DOESNT_MEET");
  });

  it("LAB_VALUE metric not in profile -> UNKNOWN", () => {
    const p = pred({ type: "LAB_VALUE", polarity: "INCLUSION",
      structured_form: { metric: "ANC", operator: ">=", value: 1500 } });
    expect(resolveStructuredPredicate(p, emptyProfile())).toBe("UNKNOWN");
  });

  it("LAB_VALUE patient value as string -> parsed numerically", () => {
    const p = pred({ type: "LAB_VALUE", polarity: "INCLUSION",
      structured_form: { metric: "creatinine", operator: "<=", value: 1.5 } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), lab_values: { creatinine: "1.2" } })).toBe("MEETS");
  });

  it("PERFORMANCE_STATUS ECOG <= 1 with ecog=0 -> MEETS", () => {
    const p = pred({ type: "PERFORMANCE_STATUS", polarity: "INCLUSION",
      structured_form: { scale: "ECOG", operator: "<=", value: 1 } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), ecog: 0 })).toBe("MEETS");
  });

  it("PERFORMANCE_STATUS unknown scale -> null (LLM fallback)", () => {
    const p = pred({ type: "PERFORMANCE_STATUS", polarity: "INCLUSION",
      structured_form: { scale: "Karnofsky", operator: ">=", value: 80 } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), ecog: 0 })).toBeNull();
  });

  it("STAGE IV in stages list with patient stage IV -> MEETS", () => {
    const p = pred({ type: "STAGE", polarity: "INCLUSION",
      structured_form: { disease: "NSCLC", stages: ["IV"] } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), stage: "IV" })).toBe("MEETS");
  });

  it("STAGE case-insensitive and whitespace-tolerant", () => {
    const p = pred({ type: "STAGE", polarity: "INCLUSION",
      structured_form: { disease: "NSCLC", stages: ["IIIa"] } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), stage: "Stage iiia" })).toBe("MEETS");
  });

  it("STAGE missing profile stage -> UNKNOWN", () => {
    const p = pred({ type: "STAGE", polarity: "INCLUSION",
      structured_form: { disease: "NSCLC", stages: ["IV"] } });
    expect(resolveStructuredPredicate(p, emptyProfile())).toBe("UNKNOWN");
  });

  it("non-structured predicate returns null (should be classified by LLM)", () => {
    const p = pred({ type: "OTHER", polarity: "INCLUSION", structured_form: null });
    expect(resolveStructuredPredicate(p, emptyProfile())).toBeNull();
  });

  it("DIAGNOSIS returns null (must be LLM-classified)", () => {
    const p = pred({ type: "DIAGNOSIS", polarity: "INCLUSION",
      structured_form: { disease: "NSCLC" } });
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), diagnosis: "NSCLC" })).toBeNull();
  });

  it("unknown operator ~ returns DOESNT_MEET (cmp returns false)", () => {
    const p = pred({ type: "DEMOGRAPHIC", polarity: "INCLUSION",
      structured_form: { field: "age", operator: "~", value: 18 } });
    // cmp() returns false for unknown op; cmp-false + profile-has-age -> DOESNT_MEET
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), age: 45 })).toBe("DOESNT_MEET");
  });
});
