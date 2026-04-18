import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Trial, Predicate, VectorSearchResult } from "./types.js";

let dbInstance: Database.Database | null = null;

const DEFAULT_DB_PATH = "data/trials.db";

function initDb(path: string): Database.Database {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  sqliteVec.load(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS trials (
      nct_id                TEXT PRIMARY KEY,
      title                 TEXT NOT NULL,
      brief_summary         TEXT,
      detailed_description  TEXT,
      phase                 TEXT,
      status                TEXT NOT NULL,
      conditions_json       TEXT NOT NULL,
      interventions_json    TEXT NOT NULL,
      locations_json        TEXT NOT NULL,
      raw_eligibility       TEXT,
      min_age               TEXT,
      max_age               TEXT,
      sex                   TEXT,
      last_updated          TEXT,
      ingested_at           TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS eligibility_predicates (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      nct_id          TEXT NOT NULL REFERENCES trials(nct_id) ON DELETE CASCADE,
      type            TEXT NOT NULL CHECK (type IN
                        ('DIAGNOSIS','STAGE','PRIOR_TREATMENT','LAB_VALUE',
                         'DEMOGRAPHIC','COMORBIDITY','PERFORMANCE_STATUS','OTHER')),
      polarity        TEXT NOT NULL CHECK (polarity IN ('INCLUSION','EXCLUSION')),
      raw_text        TEXT NOT NULL,
      structured_form TEXT,
      plain_language  TEXT NOT NULL,
      confidence      REAL NOT NULL DEFAULT 1.0,
      ambiguity_type  TEXT CHECK (ambiguity_type IS NULL OR ambiguity_type IN
                        ('NEEDS_LAB_VALUES','NEEDS_CLINICAL_JUDGMENT','NEEDS_DEFINITION','NEEDS_RECENT_IMAGING')),
      doctor_question TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_predicates_nct ON eligibility_predicates(nct_id);
    CREATE INDEX IF NOT EXISTS idx_predicates_type ON eligibility_predicates(type);

    CREATE TABLE IF NOT EXISTS parsed_trials (
      nct_id         TEXT PRIMARY KEY REFERENCES trials(nct_id) ON DELETE CASCADE,
      parsed_at      TEXT NOT NULL DEFAULT (datetime('now')),
      parser_version TEXT NOT NULL,
      needs_review   INTEGER NOT NULL DEFAULT 0
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS trial_vectors USING vec0(
      nct_id TEXT PRIMARY KEY,
      embedding float[768]
    );
  `);

  return db;
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    const path = process.env.DB_PATH ?? DEFAULT_DB_PATH;
    dbInstance = initDb(path);
  }
  return dbInstance;
}

export function resetDbForTest(): void {
  if (dbInstance) dbInstance.close();
  dbInstance = null;
}

interface TrialRow {
  nct_id: string;
  title: string;
  brief_summary: string | null;
  detailed_description: string | null;
  phase: string | null;
  status: string;
  conditions_json: string;
  interventions_json: string;
  locations_json: string;
  raw_eligibility: string | null;
  min_age: string | null;
  max_age: string | null;
  sex: string | null;
  last_updated: string | null;
}

function rowToTrial(row: TrialRow): Trial {
  return {
    nct_id: row.nct_id,
    title: row.title,
    brief_summary: row.brief_summary,
    detailed_description: row.detailed_description,
    phase: row.phase,
    status: row.status,
    conditions: JSON.parse(row.conditions_json),
    interventions: JSON.parse(row.interventions_json),
    locations: JSON.parse(row.locations_json),
    raw_eligibility: row.raw_eligibility,
    min_age: row.min_age,
    max_age: row.max_age,
    sex: row.sex,
    last_updated: row.last_updated,
  };
}

export function insertTrial(t: Trial): void {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO trials (nct_id, title, brief_summary, detailed_description, phase, status,
      conditions_json, interventions_json, locations_json,
      raw_eligibility, min_age, max_age, sex, last_updated)
    VALUES (@nct_id, @title, @brief_summary, @detailed_description, @phase, @status,
      @conditions_json, @interventions_json, @locations_json,
      @raw_eligibility, @min_age, @max_age, @sex, @last_updated)
    ON CONFLICT(nct_id) DO UPDATE SET
      title = excluded.title,
      brief_summary = excluded.brief_summary,
      detailed_description = excluded.detailed_description,
      phase = excluded.phase,
      status = excluded.status,
      conditions_json = excluded.conditions_json,
      interventions_json = excluded.interventions_json,
      locations_json = excluded.locations_json,
      raw_eligibility = excluded.raw_eligibility,
      min_age = excluded.min_age,
      max_age = excluded.max_age,
      sex = excluded.sex,
      last_updated = excluded.last_updated
  `);
  stmt.run({
    nct_id: t.nct_id,
    title: t.title,
    brief_summary: t.brief_summary,
    detailed_description: t.detailed_description,
    phase: t.phase,
    status: t.status,
    conditions_json: JSON.stringify(t.conditions),
    interventions_json: JSON.stringify(t.interventions),
    locations_json: JSON.stringify(t.locations),
    raw_eligibility: t.raw_eligibility,
    min_age: t.min_age,
    max_age: t.max_age,
    sex: t.sex,
    last_updated: t.last_updated,
  });
}

export function countTrials(): number {
  return (getDb().prepare("SELECT COUNT(*) as n FROM trials").get() as { n: number }).n;
}

export function isParsed(nct_id: string): boolean {
  const db = getDb();
  const row = db.prepare("SELECT 1 FROM parsed_trials WHERE nct_id = ?").get(nct_id);
  return row !== undefined;
}

export function getNeedsReview(nct_id: string): boolean | null {
  const db = getDb();
  const row = db.prepare("SELECT needs_review FROM parsed_trials WHERE nct_id = ?").get(nct_id) as
    | { needs_review: number }
    | undefined;
  if (row === undefined) return null;
  return row.needs_review === 1;
}

export function getParserVersion(nct_id: string): string | null {
  const db = getDb();
  const row = db.prepare("SELECT parser_version FROM parsed_trials WHERE nct_id = ?").get(nct_id) as
    | { parser_version: string }
    | undefined;
  return row?.parser_version ?? null;
}

export function markParsed(nct_id: string, parser_version: string, needs_review: boolean): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO parsed_trials (nct_id, parser_version, needs_review)
    VALUES (?, ?, ?)
    ON CONFLICT(nct_id) DO UPDATE SET
      parsed_at = datetime('now'),
      parser_version = excluded.parser_version,
      needs_review = excluded.needs_review
  `).run(nct_id, parser_version, needs_review ? 1 : 0);
}

export function deletePredicatesForTrial(nct_id: string): void {
  getDb().prepare("DELETE FROM eligibility_predicates WHERE nct_id = ?").run(nct_id);
}

export function getTrial(nct_id: string): Trial | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM trials WHERE nct_id = ?").get(nct_id) as
    | TrialRow
    | undefined;
  return row ? rowToTrial(row) : null;
}

export function getAllTrialIds(): string[] {
  const db = getDb();
  return (db.prepare("SELECT nct_id FROM trials ORDER BY nct_id").all() as { nct_id: string }[]).map(
    (r) => r.nct_id,
  );
}

export function insertTrialsBatch(trials: Trial[]): void {
  const db = getDb();
  const tx = db.transaction((ts: Trial[]) => {
    for (const t of ts) insertTrial(t);
  });
  tx(trials);
}

interface PredicateRow {
  id: number;
  nct_id: string;
  type: string;
  polarity: string;
  raw_text: string;
  structured_form: string | null;
  plain_language: string;
  confidence: number;
  ambiguity_type: string | null;
  doctor_question: string | null;
}

export function insertPredicate(p: Predicate): number {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO eligibility_predicates
      (nct_id, type, polarity, raw_text, structured_form, plain_language,
       confidence, ambiguity_type, doctor_question)
    VALUES (@nct_id, @type, @polarity, @raw_text, @structured_form, @plain_language,
       @confidence, @ambiguity_type, @doctor_question)
  `);
  const info = stmt.run({
    nct_id: p.nct_id,
    type: p.type,
    polarity: p.polarity,
    raw_text: p.raw_text,
    structured_form: p.structured_form ? JSON.stringify(p.structured_form) : null,
    plain_language: p.plain_language,
    confidence: p.confidence,
    ambiguity_type: p.ambiguity_type,
    doctor_question: p.doctor_question,
  });
  return Number(info.lastInsertRowid);
}

export function getPredicatesForTrial(nct_id: string): Predicate[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM eligibility_predicates WHERE nct_id = ? ORDER BY id")
    .all(nct_id) as PredicateRow[];
  return rows.map((r) => ({
    id: r.id,
    nct_id: r.nct_id,
    type: r.type as Predicate["type"],
    polarity: r.polarity as Predicate["polarity"],
    raw_text: r.raw_text,
    structured_form: r.structured_form ? JSON.parse(r.structured_form) : null,
    plain_language: r.plain_language,
    confidence: r.confidence,
    ambiguity_type: r.ambiguity_type as Predicate["ambiguity_type"],
    doctor_question: r.doctor_question,
  }));
}

export function getTrialsWithoutPredicates(): string[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.nct_id FROM trials t
       LEFT JOIN eligibility_predicates p ON p.nct_id = t.nct_id
       WHERE p.id IS NULL
       ORDER BY t.nct_id`,
    )
    .all() as { nct_id: string }[];
  return rows.map((r) => r.nct_id);
}

export function insertVector(nct_id: string, vec: Float32Array): void {
  if (vec.length !== 768) {
    throw new Error(`Expected 768-dim vector, got ${vec.length}`);
  }
  const db = getDb();
  const buf = Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
  db.prepare(
    "INSERT OR REPLACE INTO trial_vectors (nct_id, embedding) VALUES (?, ?)",
  ).run(nct_id, buf);
}

export function vectorSearch(embedding: Float32Array, k: number): VectorSearchResult[] {
  if (embedding.length !== 768) {
    throw new Error(`Expected 768-dim vector, got ${embedding.length}`);
  }
  const db = getDb();
  const buf = Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength);
  const rows = db
    .prepare(
      `SELECT nct_id, distance FROM trial_vectors
       WHERE embedding MATCH ? AND k = ?
       ORDER BY distance`,
    )
    .all(buf, k) as { nct_id: string; distance: number }[];
  return rows;
}

export function getTrialsWithoutEmbeddings(): string[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.nct_id FROM trials t
       LEFT JOIN trial_vectors v ON v.nct_id = t.nct_id
       WHERE v.nct_id IS NULL
       ORDER BY t.nct_id`,
    )
    .all() as { nct_id: string }[];
  return rows.map((r) => r.nct_id);
}
