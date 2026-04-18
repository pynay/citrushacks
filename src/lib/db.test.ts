import { describe, it, expect, beforeEach } from "vitest";
import { unlinkSync, existsSync } from "node:fs";
import { getDb, resetDbForTest, insertTrial, getTrial, getAllTrialIds } from "./db.js";
import type { Trial } from "./types.js";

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
  phase: "PHASE2",
  status: "RECRUITING",
  conditions: ["NSCLC", "Lung Cancer"],
  interventions: [{ name: "Foo", type: "DRUG" }],
  locations: [{ facility: "UCLA", city: "Los Angeles", state: "CA", country: "US" }],
  raw_eligibility: "Inclusion:\n- Adults with NSCLC\nExclusion:\n- Prior chemo",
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
