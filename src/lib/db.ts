import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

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
      nct_id             TEXT PRIMARY KEY,
      title              TEXT NOT NULL,
      brief_summary      TEXT,
      phase              TEXT,
      status             TEXT NOT NULL,
      conditions_json    TEXT NOT NULL,
      interventions_json TEXT NOT NULL,
      locations_json     TEXT NOT NULL,
      raw_eligibility    TEXT,
      last_updated       TEXT,
      ingested_at        TEXT NOT NULL DEFAULT (datetime('now'))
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
      plain_language  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_predicates_nct ON eligibility_predicates(nct_id);
    CREATE INDEX IF NOT EXISTS idx_predicates_type ON eligibility_predicates(type);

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
