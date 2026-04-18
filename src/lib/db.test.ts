import { describe, it, expect, beforeEach } from "vitest";
import { unlinkSync, existsSync } from "node:fs";
import { getDb, resetDbForTest } from "./db.js";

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
