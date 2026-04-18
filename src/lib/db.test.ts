import { describe, it, expect, beforeEach } from "vitest";
import { unlinkSync, existsSync } from "node:fs";
import {
  getDb,
  resetDbForTest,
  insertTrial,
  getTrial,
  getAllTrialIds,
  insertPredicate,
  getPredicatesForTrial,
  getTrialsWithoutPredicates,
  insertVector,
  vectorSearch,
  getTrialsWithoutEmbeddings,
  countTrials,
  isParsed,
  markParsed,
  getParserVersion,
  getNeedsReview,
  deletePredicatesForTrial,
} from "./db.js";
import type { Trial, Predicate } from "./types.js";

const TEST_DB = "data/test.db";

describe("db module", () => {
  beforeEach(() => {
    resetDbForTest();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    process.env.DB_PATH = TEST_DB;
  });

  it("loads sqlite-vec extension", () => {
    const db = getDb();
    const row = db.prepare("SELECT vec_version() as v").get() as { v: string };
    expect(row.v).toMatch(/^v\d+\.\d+\.\d+$/);
  });

  it("creates trials table with CHECK constraints", () => {
    const db = getDb();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[];
    expect(tables.map((t) => t.name)).toContain("trials");
    expect(tables.map((t) => t.name)).toContain("eligibility_predicates");
  });

  it("creates trial_vectors virtual table", () => {
    const db = getDb();
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE name='trial_vectors'").all();
    expect(rows.length).toBe(1);
  });
});

const sampleTrial: Trial = {
  nct_id: "NCT00000001",
  title: "A Phase 2 Study of Foo in NSCLC",
  brief_summary: "Testing foo.",
  detailed_description: null,
  phase: "PHASE2",
  status: "RECRUITING",
  conditions: ["NSCLC", "Lung Cancer"],
  interventions: [{ name: "Foo", type: "DRUG" }],
  locations: [{ facility: "UCLA", city: "Los Angeles", state: "CA", country: "US", lat: null, lng: null }],
  raw_eligibility: "Inclusion:\n- Adults with NSCLC\nExclusion:\n- Prior chemo",
  min_age: null,
  max_age: null,
  sex: null,
  last_updated: "2026-04-01",
};

describe("trial DAO", () => {
  beforeEach(() => {
    resetDbForTest();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    process.env.DB_PATH = TEST_DB;
  });

  it("round-trips a trial", () => {
    insertTrial(sampleTrial);
    const got = getTrial("NCT00000001");
    expect(got).not.toBeNull();
    expect(got!.title).toBe(sampleTrial.title);
    expect(got!.conditions).toEqual(sampleTrial.conditions);
    expect(got!.interventions).toEqual(sampleTrial.interventions);
    expect(got!.locations).toEqual(sampleTrial.locations);
  });

  it("returns null for unknown nct_id", () => {
    expect(getTrial("NCT99999999")).toBeNull();
  });

  it("upserts on duplicate nct_id", () => {
    insertTrial(sampleTrial);
    insertTrial({ ...sampleTrial, title: "Updated title" });
    expect(getTrial("NCT00000001")!.title).toBe("Updated title");
  });

  it("lists all trial ids", () => {
    insertTrial(sampleTrial);
    insertTrial({ ...sampleTrial, nct_id: "NCT00000002" });
    const ids = getAllTrialIds().sort();
    expect(ids).toEqual(["NCT00000001", "NCT00000002"]);
  });
});

describe("predicate DAO", () => {
  beforeEach(() => {
    resetDbForTest();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    process.env.DB_PATH = TEST_DB;
  });

  it("inserts and retrieves predicates", () => {
    insertTrial(sampleTrial);
    const p: Predicate = {
      nct_id: "NCT00000001",
      type: "DIAGNOSIS",
      polarity: "INCLUSION",
      raw_text: "Adults with NSCLC",
      structured_form: { condition: "NSCLC" },
      plain_language: "Adults who have NSCLC.",
      confidence: 1.0,
      ambiguity_type: null,
      doctor_question: null,
    };
    const id = insertPredicate(p);
    expect(id).toBeGreaterThan(0);
    const got = getPredicatesForTrial("NCT00000001");
    expect(got.length).toBe(1);
    expect(got[0].structured_form).toEqual({ condition: "NSCLC" });
  });

  it("stores null structured_form", () => {
    insertTrial(sampleTrial);
    insertPredicate({
      nct_id: "NCT00000001",
      type: "OTHER",
      polarity: "INCLUSION",
      raw_text: "Willing to comply.",
      structured_form: null,
      plain_language: "You agree to follow the study rules.",
      confidence: 1.0,
      ambiguity_type: null,
      doctor_question: null,
    });
    const got = getPredicatesForTrial("NCT00000001");
    expect(got[0].structured_form).toBeNull();
  });

  it("rejects invalid type via CHECK constraint", () => {
    insertTrial(sampleTrial);
    expect(() =>
      insertPredicate({
        nct_id: "NCT00000001",
        // @ts-expect-error intentionally invalid
        type: "INVALID",
        polarity: "INCLUSION",
        raw_text: "bad",
        structured_form: null,
        plain_language: "bad",
        confidence: 1.0,
        ambiguity_type: null,
        doctor_question: null,
      }),
    ).toThrow(/CHECK constraint/);
  });

  it("cascades delete from trial to predicates", () => {
    insertTrial(sampleTrial);
    insertPredicate({
      nct_id: "NCT00000001",
      type: "DIAGNOSIS",
      polarity: "INCLUSION",
      raw_text: "x",
      structured_form: null,
      plain_language: "x",
      confidence: 1.0,
      ambiguity_type: null,
      doctor_question: null,
    });
    const db = getDb();
    db.prepare("DELETE FROM trials WHERE nct_id = ?").run("NCT00000001");
    expect(getPredicatesForTrial("NCT00000001").length).toBe(0);
  });

  it("lists trials without predicates", () => {
    insertTrial(sampleTrial);
    insertTrial({ ...sampleTrial, nct_id: "NCT00000002" });
    insertPredicate({
      nct_id: "NCT00000001",
      type: "DIAGNOSIS",
      polarity: "INCLUSION",
      raw_text: "x",
      structured_form: null,
      plain_language: "x",
      confidence: 1.0,
      ambiguity_type: null,
      doctor_question: null,
    });
    expect(getTrialsWithoutPredicates()).toEqual(["NCT00000002"]);
  });
});

describe("vector DAO", () => {
  beforeEach(() => {
    resetDbForTest();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    process.env.DB_PATH = TEST_DB;
  });

  it("round-trips a vector via nearest-neighbor", () => {
    insertTrial(sampleTrial);
    const vec = new Float32Array(768);
    for (let i = 0; i < 768; i++) vec[i] = Math.sin(i / 50);
    insertVector("NCT00000001", vec);

    const results = vectorSearch(vec, 1);
    expect(results.length).toBe(1);
    expect(results[0].nct_id).toBe("NCT00000001");
    expect(results[0].distance).toBeLessThan(0.001);
  });

  it("returns k nearest neighbors", () => {
    for (let i = 1; i <= 3; i++) {
      const nct = `NCT0000000${i}`;
      insertTrial({ ...sampleTrial, nct_id: nct });
      const vec = new Float32Array(768);
      vec[0] = i;
      insertVector(nct, vec);
    }
    const query = new Float32Array(768);
    query[0] = 1;
    const results = vectorSearch(query, 2);
    expect(results.length).toBe(2);
    expect(results[0].nct_id).toBe("NCT00000001");
  });

  it("lists trials without embeddings", () => {
    insertTrial(sampleTrial);
    insertTrial({ ...sampleTrial, nct_id: "NCT00000002" });
    const vec = new Float32Array(768);
    insertVector("NCT00000001", vec);
    expect(getTrialsWithoutEmbeddings()).toEqual(["NCT00000002"]);
  });
});

describe("parsed_trials DAO", () => {
  beforeEach(() => {
    resetDbForTest();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    process.env.DB_PATH = TEST_DB;
  });

  it("isParsed returns false before marking", () => {
    insertTrial(sampleTrial);
    expect(isParsed("NCT00000001")).toBe(false);
  });

  it("markParsed then isParsed returns true", () => {
    insertTrial(sampleTrial);
    markParsed("NCT00000001", "v1.0.0", false);
    expect(isParsed("NCT00000001")).toBe(true);
    expect(getParserVersion("NCT00000001")).toBe("v1.0.0");
  });

  it("markParsed upsert updates parser_version", () => {
    insertTrial(sampleTrial);
    markParsed("NCT00000001", "v1.0.0", false);
    markParsed("NCT00000001", "v1.1.0", true);
    expect(getParserVersion("NCT00000001")).toBe("v1.1.0");
  });

  it("cascades delete from trial to parsed_trials", () => {
    insertTrial(sampleTrial);
    markParsed("NCT00000001", "v1.0.0", false);
    expect(isParsed("NCT00000001")).toBe(true);
    const db = getDb();
    db.prepare("DELETE FROM trials WHERE nct_id = ?").run("NCT00000001");
    expect(isParsed("NCT00000001")).toBe(false);
  });

  it("getNeedsReview reflects the markParsed flag and upserts", () => {
    insertTrial(sampleTrial);
    expect(getNeedsReview("NCT00000001")).toBeNull();
    markParsed("NCT00000001", "v1.0.0", false);
    expect(getNeedsReview("NCT00000001")).toBe(false);
    markParsed("NCT00000001", "v1.0.0", true);
    expect(getNeedsReview("NCT00000001")).toBe(true);
  });

  it("deletePredicatesForTrial removes all predicates for a trial", () => {
    insertTrial(sampleTrial);
    insertPredicate({ nct_id: "NCT00000001", type: "DIAGNOSIS", polarity: "INCLUSION",
      raw_text: "x", structured_form: null, plain_language: "x",
      confidence: 1, ambiguity_type: null, doctor_question: null });
    insertPredicate({ nct_id: "NCT00000001", type: "STAGE", polarity: "INCLUSION",
      raw_text: "y", structured_form: null, plain_language: "y",
      confidence: 1, ambiguity_type: null, doctor_question: null });
    expect(getPredicatesForTrial("NCT00000001").length).toBe(2);
    deletePredicatesForTrial("NCT00000001");
    expect(getPredicatesForTrial("NCT00000001").length).toBe(0);
  });
});

describe("trial DAO v2 columns", () => {
  beforeEach(() => {
    resetDbForTest();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    process.env.DB_PATH = TEST_DB;
  });

  it("round-trips detailed_description, min_age, max_age, sex", () => {
    const t = {
      ...sampleTrial,
      detailed_description: "Detailed study protocol...",
      min_age: "18 Years",
      max_age: "N/A",
      sex: "ALL",
    };
    insertTrial(t);
    const got = getTrial(t.nct_id)!;
    expect(got.detailed_description).toBe("Detailed study protocol...");
    expect(got.min_age).toBe("18 Years");
    expect(got.max_age).toBe("N/A");
    expect(got.sex).toBe("ALL");
  });

  it("stores lat/lng in locations JSON", () => {
    const t = {
      ...sampleTrial,
      locations: [{ facility: "UCSD", city: "San Diego", state: "CA", country: "US", lat: 32.88, lng: -117.24 }],
    };
    insertTrial(t);
    const got = getTrial(t.nct_id)!;
    expect(got.locations[0].lat).toBe(32.88);
    expect(got.locations[0].lng).toBe(-117.24);
  });

  it("countTrials reports total", () => {
    insertTrial(sampleTrial);
    insertTrial({ ...sampleTrial, nct_id: "NCT00000002" });
    expect(countTrials()).toBe(2);
  });
});

describe("predicate v2 columns", () => {
  beforeEach(() => {
    resetDbForTest();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    process.env.DB_PATH = TEST_DB;
  });

  it("round-trips confidence + ambiguity_type + doctor_question", () => {
    insertTrial(sampleTrial);
    insertPredicate({
      nct_id: "NCT00000001",
      type: "OTHER",
      polarity: "INCLUSION",
      raw_text: "Adequate organ function",
      structured_form: null,
      plain_language: "Your organs must be working well.",
      confidence: 0.7,
      ambiguity_type: "NEEDS_LAB_VALUES",
      doctor_question: "What are my latest CBC and metabolic panel values?",
    });
    const preds = getPredicatesForTrial("NCT00000001");
    expect(preds[0].confidence).toBe(0.7);
    expect(preds[0].ambiguity_type).toBe("NEEDS_LAB_VALUES");
    expect(preds[0].doctor_question).toContain("CBC");
  });

  it("round-trips nulls for ambiguity fields", () => {
    insertTrial(sampleTrial);
    insertPredicate({
      nct_id: "NCT00000001",
      type: "LAB_VALUE",
      polarity: "INCLUSION",
      raw_text: "ANC >= 1500",
      structured_form: { metric: "ANC", operator: ">=", value: 1500 },
      plain_language: "Your WBC is high enough.",
      confidence: 0.95,
      ambiguity_type: null,
      doctor_question: null,
    });
    const preds = getPredicatesForTrial("NCT00000001");
    expect(preds[0].ambiguity_type).toBeNull();
    expect(preds[0].doctor_question).toBeNull();
  });
});
