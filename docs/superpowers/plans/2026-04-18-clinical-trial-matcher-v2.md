# Clinical Trial Matcher v2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the data layer, ingestion, embedding pipeline, and an end-to-end lazy-parse + reasoning + ranking pipeline behind a CLI for a condition-agnostic clinical trial matcher.

**Architecture:** SQLite + sqlite-vec stores ~60-80K recruiting trials and their 768-dim embeddings. Parser is lazy — runs only on the top-50 vector-search results at query time, caches results in DB keyed by parser_version. Parser is agentic: parse → critic → (optional) repair → ambiguity router. Reasoner is hybrid: TS comparators for structured predicates, Gemini Flash for the rest. Ranking weights MEETS/DOESN'T/UNKNOWN counts, proximity, phase, and hard-exclusion violations.

**Tech Stack:** Next.js 15, TypeScript, `better-sqlite3`, `sqlite-vec`, `@google/genai` (`gemini-embedding-001` + `gemini-2.5-flash`), Zod, Vitest, tsx.

**Linked spec:** `docs/superpowers/specs/2026-04-18-clinical-trial-matcher-v2-design.md`

---

## What's Preserved From v1

Preserved files (don't recreate, just modify as tasks direct):
- `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `.gitignore`, `.env.local`
- `src/app/` — Next.js scaffold
- `src/lib/db.ts` + `src/lib/db.test.ts` — trials/predicates/vectors DAO (will be extended)
- `src/lib/clinical-trials.ts` — API v2 client (will drop condition filter, add fields)
- `src/lib/gemini.ts` — SDK wrapper, retry, JSONL logging
- `src/lib/predicate-schema.ts` + test — Zod for parser output (will add `confidence` field)
- `src/lib/types.ts` — shared types (will be extended)

Dropped (already deleted in scorch commit):
- `scripts/{ingest,embed,parse-eligibility,eval-parser}.ts`
- `src/lib/parser-prompt.ts`
- `data/trials.db` and all v1 data/logs

---

## Pause Points

Stop and ask user before proceeding past these.

1. **After Task 6** — Ingest preview. User approves field mapping of 1 raw trial JSON.
2. **After Task 7** — 20-trial ingest test. User approves DB rows.
3. **After Task 10** — Full unfiltered ingest completes. Show total count + sample.
4. **After Task 12** — Embedding sanity check on one trial. User confirms vectorSearch roundtrip.
5. **After Task 14** — Full embedding run completes. Show total count + cost estimate actual.
6. **After Task 16** — Parser prompts written. User approves all 4 prompts before testing.
7. **After Task 22** — Parser tested on 5 hand-picked trials, user sees full 4-stage output per trial, approves before moving to reasoner.
8. **After Task 25** — Reasoner tested on 2-3 parsed trials with hand-written profiles. User approves.
9. **After Task 28** — End-to-end query CLI output. User confirms demoability.

---

## File Structure

### Modified (preserved from v1)
- `src/lib/db.ts` — schema extensions (detailed_description, min/max age, sex columns; parsed_trials table; confidence/ambiguity_type/doctor_question columns) + new DAO (`isParsed`, `markParsed`, `getParserVersion`, `deletePredicatesForTrial`, `countTrials`)
- `src/lib/db.test.ts` — new tests for v2 schema
- `src/lib/types.ts` — add `PatientProfile`, `ParsedPredicate` (with confidence + ambiguity fields), `TrialMatch`, `RankedTrial`, `CriticIssue`, `ScoreBreakdown`
- `src/lib/clinical-trials.ts` — drop condition filter, pull detailed_description/min_age/max_age/sex/geoPoint
- `src/lib/predicate-schema.ts` — add `confidence` field + optional `ambiguity_type`/`doctor_question`
- `src/lib/gemini.ts` — add `embedForRetrieval(texts, taskType)` helper

### New
- `src/lib/parser-prompts.ts` — 4 prompt templates + few-shot examples
- `src/lib/parser.ts` — agentic 4-stage parser (`parseEligibility`)
- `src/lib/patient-profile.ts` — extractor + Zod schema (`extractPatientProfile`)
- `src/lib/reasoner-comparators.ts` — TS comparators for structured predicates
- `src/lib/reasoner-comparators.test.ts`
- `src/lib/reasoner.ts` — hybrid classifier (`classifyTrial`)
- `src/lib/ranking.ts` — scoring + sort (`rankTrials`)
- `src/lib/ranking.test.ts`
- `src/lib/query.ts` — orchestrator (`queryTrials`)
- `scripts/ingest.ts` — unfiltered paginated ingest with preview flag
- `scripts/embed.ts` — batched embedder with resume
- `scripts/query.ts` — CLI wrapper

---

## Task 1: Extend schema — add v2 columns to `trials`

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/lib/db.test.ts`

- [ ] **Step 1: Write failing tests for new columns**

Append to `src/lib/db.test.ts` (inside existing `describe("trial DAO")` or a new describe):

```ts
import { countTrials } from "./db.js";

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
```

- [ ] **Step 2: Run test, expect fail**

Run: `pnpm test src/lib/db.test.ts`
Expected: 3 new tests fail (property doesn't exist, `countTrials` not exported).

- [ ] **Step 3: Update the Trial interface in `src/lib/types.ts`**

```ts
export interface Trial {
  nct_id: string;
  title: string;
  brief_summary: string | null;
  detailed_description: string | null;
  phase: string | null;
  status: string;
  conditions: string[];
  interventions: Array<{ name: string; type: string }>;
  locations: Array<{ facility: string; city: string; state: string; country: string; lat: number | null; lng: number | null }>;
  raw_eligibility: string | null;
  min_age: string | null;
  max_age: string | null;
  sex: string | null;
  last_updated: string | null;
}
```

- [ ] **Step 4: Extend schema in `src/lib/db.ts` — replace the trials `CREATE TABLE`**

```sql
CREATE TABLE IF NOT EXISTS trials (
  nct_id               TEXT PRIMARY KEY,
  title                TEXT NOT NULL,
  brief_summary        TEXT,
  detailed_description TEXT,
  phase                TEXT,
  status               TEXT NOT NULL,
  conditions_json      TEXT NOT NULL,
  interventions_json   TEXT NOT NULL,
  locations_json       TEXT NOT NULL,
  raw_eligibility      TEXT,
  min_age              TEXT,
  max_age              TEXT,
  sex                  TEXT,
  last_updated         TEXT,
  ingested_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
```

- [ ] **Step 5: Update `TrialRow`, `rowToTrial`, `insertTrial` to handle new fields**

Replace in `src/lib/db.ts`:

```ts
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
      conditions_json, interventions_json, locations_json, raw_eligibility,
      min_age, max_age, sex, last_updated)
    VALUES (@nct_id, @title, @brief_summary, @detailed_description, @phase, @status,
      @conditions_json, @interventions_json, @locations_json, @raw_eligibility,
      @min_age, @max_age, @sex, @last_updated)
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
```

- [ ] **Step 6: Add `countTrials` export**

```ts
export function countTrials(): number {
  return (getDb().prepare("SELECT COUNT(*) as n FROM trials").get() as { n: number }).n;
}
```

- [ ] **Step 7: Update existing `sampleTrial` in `src/lib/db.test.ts` to include new fields**

Find the existing `sampleTrial`, update it to:

```ts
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
```

- [ ] **Step 8: Run tests, expect all pass**

Run: `pnpm test src/lib/db.test.ts`
Expected: All tests pass (previous 15 + 3 new).

- [ ] **Step 9: Commit**

```bash
git add src/lib/db.ts src/lib/db.test.ts src/lib/types.ts
git commit -m "feat(db): extend trials schema with v2 columns + countTrials"
```

---

## Task 2: Add `parsed_trials` table + parse-cache DAO

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/lib/db.test.ts`

- [ ] **Step 1: Write failing tests**

Append to `src/lib/db.test.ts`:

```ts
import { isParsed, markParsed, getParserVersion, deletePredicatesForTrial } from "./db.js";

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

  it("deletePredicatesForTrial removes all predicates for a trial", () => {
    insertTrial(sampleTrial);
    insertPredicate({ nct_id: "NCT00000001", type: "DIAGNOSIS", polarity: "INCLUSION",
      raw_text: "x", structured_form: null, plain_language: "x" });
    insertPredicate({ nct_id: "NCT00000001", type: "STAGE", polarity: "INCLUSION",
      raw_text: "y", structured_form: null, plain_language: "y" });
    expect(getPredicatesForTrial("NCT00000001").length).toBe(2);
    deletePredicatesForTrial("NCT00000001");
    expect(getPredicatesForTrial("NCT00000001").length).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests, expect fail**

Run: `pnpm test src/lib/db.test.ts`
Expected: 4 new tests fail — `isParsed is not a function`.

- [ ] **Step 3: Add `parsed_trials` CREATE TABLE in `src/lib/db.ts`**

Add inside the `db.exec(...)` block, right after the `eligibility_predicates` table definition:

```sql
CREATE TABLE IF NOT EXISTS parsed_trials (
  nct_id         TEXT PRIMARY KEY REFERENCES trials(nct_id) ON DELETE CASCADE,
  parsed_at      TEXT NOT NULL DEFAULT (datetime('now')),
  parser_version TEXT NOT NULL,
  needs_review   INTEGER NOT NULL DEFAULT 0
);
```

- [ ] **Step 4: Add DAO functions**

Append to `src/lib/db.ts`:

```ts
export function isParsed(nct_id: string): boolean {
  const db = getDb();
  const row = db.prepare("SELECT 1 FROM parsed_trials WHERE nct_id = ?").get(nct_id);
  return row !== undefined;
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
```

- [ ] **Step 5: Run tests, expect pass**

Run: `pnpm test src/lib/db.test.ts`
Expected: All tests pass.

- [ ] **Step 6: Commit**

```bash
git add src/lib/db.ts src/lib/db.test.ts
git commit -m "feat(db): add parsed_trials cache table and DAO"
```

---

## Task 3: Extend `eligibility_predicates` with v2 columns

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/lib/db.test.ts`
- Modify: `src/lib/types.ts`

- [ ] **Step 1: Update the `Predicate` interface in `src/lib/types.ts`**

```ts
export type AmbiguityType = "NEEDS_LAB_VALUES" | "NEEDS_CLINICAL_JUDGMENT" | "NEEDS_DEFINITION" | "NEEDS_RECENT_IMAGING";

export interface Predicate {
  id?: number;
  nct_id: string;
  type: PredicateType;
  polarity: Polarity;
  raw_text: string;
  structured_form: Record<string, unknown> | null;
  plain_language: string;
  confidence: number;
  ambiguity_type: AmbiguityType | null;
  doctor_question: string | null;
}
```

- [ ] **Step 2: Write failing tests**

Append to `src/lib/db.test.ts`:

```ts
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
```

- [ ] **Step 3: Run tests, expect fail**

Run: `pnpm test src/lib/db.test.ts`
Expected: tests fail — `confidence` column doesn't exist.

- [ ] **Step 4: Extend `eligibility_predicates` schema in `src/lib/db.ts`**

Replace the `eligibility_predicates` `CREATE TABLE`:

```sql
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
```

- [ ] **Step 5: Update `PredicateRow` and DAO to handle new fields**

Replace in `src/lib/db.ts`:

```ts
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
```

- [ ] **Step 6: Update existing predicate tests in `db.test.ts` to pass new fields**

Find existing `insertPredicate` calls in tests that omit the new fields. Add `confidence: 1.0, ambiguity_type: null, doctor_question: null` to each.

- [ ] **Step 7: Run tests, expect pass**

Run: `pnpm test src/lib/db.test.ts`
Expected: All pass.

- [ ] **Step 8: Commit**

```bash
git add src/lib/db.ts src/lib/db.test.ts src/lib/types.ts
git commit -m "feat(db): extend predicates with confidence, ambiguity_type, doctor_question"
```

---

## Task 4: Update Zod predicate schema with v2 fields

**Files:**
- Modify: `src/lib/predicate-schema.ts`
- Modify: `src/lib/predicate-schema.test.ts`

- [ ] **Step 1: Write failing test**

Append to `src/lib/predicate-schema.test.ts`:

```ts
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
```

- [ ] **Step 2: Run, expect fail**

Run: `pnpm test src/lib/predicate-schema.test.ts`
Expected: fail — `confidence` field not in schema.

- [ ] **Step 3: Update `ParsedPredicateSchema` in `src/lib/predicate-schema.ts`**

Replace:

```ts
export const ParsedPredicateSchema = z.object({
  raw_text: z.string().min(1),
  type: PredicateTypeSchema,
  polarity: PolaritySchema,
  structured_form: StructuredFormSchema,
  plain_language: z.string().min(1),
  confidence: z.number().min(0).max(1).default(1.0),
});
```

- [ ] **Step 4: Update the `buildGeminiResponseSchema` to include `confidence`**

Find the `properties` object and add:

```ts
confidence: { type: "number", description: "0.0-1.0 confidence this predicate is correctly extracted" },
```

Also update the `required` array: `["raw_text", "type", "polarity", "structured_form", "plain_language", "confidence"]`.

- [ ] **Step 5: Run, expect pass**

Run: `pnpm test src/lib/predicate-schema.test.ts`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add src/lib/predicate-schema.ts src/lib/predicate-schema.test.ts
git commit -m "feat: add confidence field to parser output schema"
```

---

## Task 5: Extend clinical-trials.ts — drop condition filter, add v2 fields

**Files:**
- Modify: `src/lib/clinical-trials.ts`

- [ ] **Step 1: Replace the query string in `fetchRawStudies` and the transformer**

Full replacement of `src/lib/clinical-trials.ts`:

```ts
import type { Trial } from "./types.js";

const BASE_URL = "https://clinicaltrials.gov/api/v2/studies";

interface StudyEnvelope {
  protocolSection?: {
    identificationModule?: { nctId?: string; briefTitle?: string };
    descriptionModule?: { briefSummary?: string; detailedDescription?: string };
    designModule?: { phases?: string[] };
    statusModule?: {
      overallStatus?: string;
      lastUpdatePostDateStruct?: { date?: string };
    };
    conditionsModule?: { conditions?: string[] };
    armsInterventionsModule?: {
      interventions?: Array<{ name?: string; type?: string }>;
    };
    contactsLocationsModule?: {
      locations?: Array<{
        facility?: string;
        city?: string;
        state?: string;
        country?: string;
        geoPoint?: { lat?: number; lon?: number };
      }>;
    };
    eligibilityModule?: {
      eligibilityCriteria?: string;
      minimumAge?: string;
      maximumAge?: string;
      sex?: string;
    };
  };
}

interface ApiResponse {
  studies: StudyEnvelope[];
  nextPageToken?: string;
}

export interface FetchOpts {
  limit?: number;
  pageSize?: number;
  onPage?: (page: number, total: number) => void;
}

export async function fetchRawStudies(opts: FetchOpts = {}): Promise<StudyEnvelope[]> {
  const { limit, pageSize = 1000, onPage } = opts;
  const studies: StudyEnvelope[] = [];
  let pageToken: string | undefined;
  let page = 0;

  while (true) {
    const params = new URLSearchParams({
      "filter.overallStatus": "RECRUITING",
      pageSize: String(pageSize),
      fields: "protocolSection",
      format: "json",
    });
    if (pageToken) params.set("pageToken", pageToken);

    const res = await fetch(`${BASE_URL}?${params}`);
    if (!res.ok) throw new Error(`ClinicalTrials.gov API error: ${res.status} ${res.statusText}`);
    const data = (await res.json()) as ApiResponse;

    studies.push(...data.studies);
    page += 1;
    onPage?.(page, studies.length);

    if (limit && studies.length >= limit) return studies.slice(0, limit);
    if (!data.nextPageToken) return studies;
    pageToken = data.nextPageToken;

    await new Promise((r) => setTimeout(r, 100));
  }
}

export function transformStudy(s: StudyEnvelope): Trial | null {
  const proto = s.protocolSection;
  const nct_id = proto?.identificationModule?.nctId;
  const title = proto?.identificationModule?.briefTitle;
  const status = proto?.statusModule?.overallStatus;

  if (!nct_id || !title || !status) return null;

  return {
    nct_id,
    title,
    brief_summary: proto?.descriptionModule?.briefSummary ?? null,
    detailed_description: proto?.descriptionModule?.detailedDescription ?? null,
    phase: proto?.designModule?.phases?.[0] ?? null,
    status,
    conditions: proto?.conditionsModule?.conditions ?? [],
    interventions: (proto?.armsInterventionsModule?.interventions ?? []).map((i) => ({
      name: i.name ?? "",
      type: i.type ?? "",
    })),
    locations: (proto?.contactsLocationsModule?.locations ?? []).map((l) => ({
      facility: l.facility ?? "",
      city: l.city ?? "",
      state: l.state ?? "",
      country: l.country ?? "",
      lat: l.geoPoint?.lat ?? null,
      lng: l.geoPoint?.lon ?? null,
    })),
    raw_eligibility: proto?.eligibilityModule?.eligibilityCriteria ?? null,
    min_age: proto?.eligibilityModule?.minimumAge ?? null,
    max_age: proto?.eligibilityModule?.maximumAge ?? null,
    sex: proto?.eligibilityModule?.sex ?? null,
    last_updated: proto?.statusModule?.lastUpdatePostDateStruct?.date ?? null,
  };
}

export async function fetchTrials(opts: FetchOpts = {}): Promise<{ trials: Trial[]; skipped: StudyEnvelope[] }> {
  const raw = await fetchRawStudies(opts);
  const trials: Trial[] = [];
  const skipped: StudyEnvelope[] = [];
  for (const study of raw) {
    const t = transformStudy(study);
    if (t) trials.push(t);
    else skipped.push(study);
  }
  return { trials, skipped };
}

export type { StudyEnvelope };
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/clinical-trials.ts
git commit -m "feat: unfiltered ClinicalTrials.gov ingest with v2 fields"
```

---

## Task 6: Write `scripts/ingest.ts` with preview flag + run preview

**Files:**
- Create: `scripts/ingest.ts`

- [ ] **Step 1: Write `scripts/ingest.ts`**

```ts
import { mkdirSync, appendFileSync } from "node:fs";
import { fetchRawStudies, transformStudy } from "../src/lib/clinical-trials.js";
import { insertTrial, countTrials, getDb } from "../src/lib/db.js";

function parseArgs(): { preview: boolean; limit?: number; pageSize?: number } {
  const preview = process.argv.includes("--preview");
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;
  const pageSizeArg = process.argv.find((a) => a.startsWith("--page-size="));
  const pageSize = pageSizeArg ? Number(pageSizeArg.split("=")[1]) : undefined;
  return { preview, limit, pageSize };
}

async function main() {
  const { preview, limit, pageSize } = parseArgs();
  getDb();

  console.log(`[ingest] fetching RECRUITING trials${limit ? ` (limit ${limit})` : ""}...`);
  const raw = await fetchRawStudies({
    limit,
    pageSize,
    onPage: (p, total) => console.log(`[ingest]   page ${p}, ${total} studies so far`),
  });
  console.log(`[ingest] fetched ${raw.length} studies`);

  if (preview) {
    const first = raw[0];
    if (!first) { console.log("[ingest] no studies returned"); return; }
    console.log("\n=== RAW STUDY SHAPE (first result) ===\n");
    console.log(JSON.stringify(first, null, 2));
    console.log("\n[ingest] preview mode — no inserts performed");
    return;
  }

  const trials: ReturnType<typeof transformStudy>[] = [];
  const skipped: unknown[] = [];
  for (const study of raw) {
    const t = transformStudy(study);
    if (t) trials.push(t);
    else skipped.push(study);
  }

  mkdirSync("logs", { recursive: true });
  for (const s of skipped) {
    appendFileSync("logs/ingest-errors.jsonl",
      JSON.stringify({ timestamp: new Date().toISOString(), reason: "missing required field", study: s }) + "\n");
  }

  const db = getDb();
  const tx = db.transaction((batch: NonNullable<ReturnType<typeof transformStudy>>[]) => {
    for (const t of batch) if (t) insertTrial(t);
  });
  tx(trials.filter(Boolean) as NonNullable<ReturnType<typeof transformStudy>>[]);

  const total = countTrials();
  console.log(`\n[ingest] inserted/updated ${trials.filter(Boolean).length} trials`);
  console.log(`[ingest] skipped ${skipped.length} (see logs/ingest-errors.jsonl)`);
  console.log(`[ingest] db now holds ${total} trials`);

  if (trials.length > 0) {
    console.log("\n=== SAMPLE (first 2 trials) ===");
    console.log(JSON.stringify(trials.slice(0, 2), null, 2));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Run preview**

Run: `pnpm ingest --preview --limit 1`
Expected: one raw study JSON printed, no DB writes.

- [ ] **Step 3: PAUSE — show preview to user**

Ask: "Field mapping look right? Any fields I'm dropping that you want kept?"

Do NOT proceed until user approves.

- [ ] **Step 4: Commit**

```bash
git add scripts/ingest.ts
git commit -m "feat: add unfiltered ingest script with preview flag"
```

---

## Task 7: Run 20-trial test ingest + PAUSE

- [ ] **Step 1: Run 20-trial ingest**

Run: `pnpm ingest --limit 20`
Expected: 20 trials inserted. Sample of first 2 printed. `db now holds 20 trials`.

- [ ] **Step 2: Spot-check**

Run: `pnpm tsx -e 'import("./src/lib/db.js").then(({getDb, getTrial, countTrials}) => { getDb(); console.log("count:", countTrials()); console.log("sample:", JSON.stringify(getTrial(Array.from({length:0}).map(()=>"").pop() || "NCT" /* no */ ), null, 2)); })'`

Instead, simpler:

```bash
pnpm tsx -e 'import("./src/lib/db.js").then(({getDb, getAllTrialIds, getTrial}) => { getDb(); const ids = getAllTrialIds(); console.log("count:", ids.length); console.log("first:", JSON.stringify(getTrial(ids[0]), null, 2)); })'
```

Expected: count=20, first trial has populated `detailed_description`, `min_age`, `max_age`, `sex`, and `locations[].lat/lng`.

- [ ] **Step 3: PAUSE — show user the row shape**

Ask: "Proceed to full RECRUITING ingest (~60-80K trials)? This will take ~minutes over the network."

Do NOT proceed until approved.

---

## Task 8: Run full unfiltered RECRUITING ingest

- [ ] **Step 1: Run full ingest**

Run: `pnpm ingest`
Expected: pages of 1000 trials paginate through. Final count in the tens of thousands (60-80K). Takes a few minutes.

- [ ] **Step 2: Report total**

Run: `pnpm tsx -e 'import("./src/lib/db.js").then(({getDb, countTrials}) => { getDb(); console.log("total trials:", countTrials()); })'`

Report the number to the user.

- [ ] **Step 3: Commit**

(No code changes — this is a data-only step. Nothing to commit.)

---

## Task 9: Gemini client — add `embedForRetrieval` helper

**Files:**
- Modify: `src/lib/gemini.ts`

- [ ] **Step 1: Add `embedForRetrieval` to `src/lib/gemini.ts`**

Replace the existing `embedBatch` export with:

```ts
export async function embedBatch(
  texts: string[],
  opts: { taskType?: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" } = {},
): Promise<Float32Array[]> {
  const taskType = opts.taskType ?? "RETRIEVAL_DOCUMENT";
  const start = Date.now();
  try {
    const res = await ai.models.embedContent({
      model: EMBED_MODEL,
      contents: texts.map((t) => ({ parts: [{ text: t }] })),
      config: { outputDimensionality: EMBED_DIM, taskType },
    });
    const embeddings = (res.embeddings ?? []).map((e) => new Float32Array(e.values ?? []));
    logCall("gemini-embed.jsonl", {
      timestamp: new Date().toISOString(),
      model: EMBED_MODEL,
      kind: "embed",
      input: { count: texts.length, taskType },
      output: { count: embeddings.length, dim: embeddings[0]?.length ?? 0 },
      duration_ms: Date.now() - start,
    });
    return embeddings;
  } catch (e) {
    logCall("gemini-embed.jsonl", {
      timestamp: new Date().toISOString(),
      model: EMBED_MODEL,
      kind: "embed",
      input: { count: texts.length, taskType },
      output: null,
      error: String(e),
      duration_ms: Date.now() - start,
    });
    throw e;
  }
}
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/gemini.ts
git commit -m "feat(gemini): add taskType option for retrieval-typed embeddings"
```

---

## Task 10: Embed script with resume + sanity + PAUSE

**Files:**
- Create: `scripts/embed.ts`

- [ ] **Step 1: Write `scripts/embed.ts`**

```ts
import { getDb, getTrialsWithoutEmbeddings, getTrial, insertVector, vectorSearch, countTrials } from "../src/lib/db.js";
import { embedBatch } from "../src/lib/gemini.js";

function buildEmbedText(nct_id: string): string {
  const t = getTrial(nct_id);
  if (!t) throw new Error(`Trial not found: ${nct_id}`);
  return [
    t.title,
    "",
    t.brief_summary ?? "",
    "",
    "Conditions: " + t.conditions.join(", "),
    "Interventions: " + t.interventions.map((i) => i.name).join(", "),
  ].join("\n");
}

// Paid-tier: larger batches, controlled concurrency. Free tier: reduce BATCH to 20.
const BATCH = 100;
const CONCURRENCY = 5;

async function embedOneBatch(nct_ids: string[]): Promise<void> {
  const texts = nct_ids.map(buildEmbedText);
  let attempt = 0;
  while (true) {
    try {
      const embeddings = await embedBatch(texts, { taskType: "RETRIEVAL_DOCUMENT" });
      if (embeddings.length !== nct_ids.length) {
        throw new Error(`expected ${nct_ids.length}, got ${embeddings.length}`);
      }
      for (let i = 0; i < nct_ids.length; i++) insertVector(nct_ids[i], embeddings[i]);
      return;
    } catch (e) {
      const msg = String(e);
      if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
        attempt += 1;
        const wait = Math.min(60_000, 2000 * 2 ** attempt);
        console.log(`[embed]   429 hit, backoff ${wait / 1000}s`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      throw e;
    }
  }
}

async function pool<T>(items: T[], concurrency: number, worker: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  async function next(): Promise<void> {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
}

async function main() {
  getDb();
  const pending = getTrialsWithoutEmbeddings();
  console.log(`[embed] ${pending.length} trials need embeddings (of ${countTrials()} total)`);
  if (pending.length === 0) return;

  const estTokens = pending.length * 700;
  const estCost = (estTokens / 1_000_000) * 0.15; // rough: $0.15/1M tokens on paid
  console.log(`[embed] estimated tokens: ${estTokens.toLocaleString()}, cost ~$${estCost.toFixed(2)}`);

  const batches: string[][] = [];
  for (let i = 0; i < pending.length; i += BATCH) batches.push(pending.slice(i, i + BATCH));

  let done = 0;
  await pool(batches, CONCURRENCY, async (batch) => {
    await embedOneBatch(batch);
    done += batch.length;
    if (done % 500 < BATCH || done === pending.length) {
      console.log(`[embed]   ${done}/${pending.length} embedded`);
    }
  });

  // sanity
  const sample = pending[0];
  const vec = (await embedBatch([buildEmbedText(sample)], { taskType: "RETRIEVAL_DOCUMENT" }))[0];
  const results = vectorSearch(vec, 1);
  console.log(`\n[embed] sanity: searched for ${sample}, got ${results[0]?.nct_id} at distance ${results[0]?.distance.toFixed(6)}`);
  if (results[0]?.nct_id !== sample) {
    console.error(`[embed] SANITY FAILED: expected ${sample}, got ${results[0]?.nct_id}`);
    process.exit(1);
  }
  console.log("[embed] done");
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Run on 1 trial to verify round-trip**

First, limit to 1 trial by modifying embed.ts temporarily? No — use a one-off script:

Run:

```bash
pnpm tsx -e '
import("./src/lib/db.js").then(async ({getDb, getAllTrialIds, getTrial, insertVector, vectorSearch}) => {
  const { embedBatch } = await import("./src/lib/gemini.js");
  getDb();
  const id = getAllTrialIds()[0];
  const t = getTrial(id);
  const text = [t.title, "", t.brief_summary ?? "", "", "Conditions: " + t.conditions.join(", ")].join("\n");
  const vec = (await embedBatch([text], { taskType: "RETRIEVAL_DOCUMENT" }))[0];
  insertVector(id, vec);
  const results = vectorSearch(vec, 1);
  console.log("Round-trip:", id, "->", results[0].nct_id, "distance:", results[0].distance.toFixed(6));
})'
```

Expected: distance ~0.

- [ ] **Step 3: PAUSE — user confirms sanity check**

Ask: "Embedding round-trip confirmed. Proceed to embed full corpus (~60-80K trials, paid tier, ~15 min)?"

Do NOT proceed until approved.

- [ ] **Step 4: Commit**

```bash
git add scripts/embed.ts
git commit -m "feat: add embed script with batched + concurrent + 429 backoff"
```

---

## Task 11: Run full embedding + PAUSE

- [ ] **Step 1: Run full embed**

Run: `pnpm embed`
Expected: Batches process through. Occasional 429 backoff messages are fine. Ends with sanity check.

- [ ] **Step 2: Report totals**

Run:

```bash
pnpm tsx -e 'import("./src/lib/db.js").then(({getDb, countTrials}) => { getDb(); const db=getDb(); const v=db.prepare("SELECT COUNT(*) as n FROM trial_vectors").get(); console.log(`trials: ${countTrials()}, embedded: ${v.n}`); })'
```

- [ ] **Step 3: PAUSE — show user totals**

Ask: "Corpus fully embedded. Proceed to parser?"

Do NOT proceed until approved.

---

## Task 12: Parser prompts file

**Files:**
- Create: `src/lib/parser-prompts.ts`

- [ ] **Step 1: Write `src/lib/parser-prompts.ts`**

```ts
export const PARSER_VERSION = "v1.0.0";

export const PARSER_SYSTEM_PROMPT = `You are a clinical research assistant extracting structured eligibility criteria from a trial's raw eligibility text.

For each distinct criterion, produce an object with:
- raw_text: EXACT substring from the input, verbatim. Never paraphrase. This is a citation audit trail — getting this wrong invalidates the output.
- type: one of DIAGNOSIS | STAGE | PRIOR_TREATMENT | LAB_VALUE | DEMOGRAPHIC | COMORBIDITY | PERFORMANCE_STATUS | OTHER
- polarity: INCLUSION or EXCLUSION (infer from section headers and surrounding context)
- structured_form: JSON-STRING of structured fields (or the string "null" if too vague to structure)
- plain_language: one sentence at ~8th grade reading level, for a patient
- confidence: 0.0-1.0 float. Below 0.7 for ambiguous criteria.

Structured shapes (emit as JSON-stringified objects):
  LAB_VALUE:          {"metric","operator","value","unit"}
  PRIOR_TREATMENT:    {"drug_class","allowed","washout_days"}
  STAGE:              {"disease","stages":string[]}
  PERFORMANCE_STATUS: {"scale":"ECOG"|"Karnofsky","operator","value"}
  DIAGNOSIS:          {"disease","confirmation","molecular_markers"?:string[]}
  DEMOGRAPHIC:        {"field","operator","value"}
  COMORBIDITY:        {"condition","allowed":boolean}
  OTHER:              "null" (always)

Return JSON: {"predicates":[...]}

## Examples

### LAB_VALUE INCLUSION
Input: "Absolute neutrophil count (ANC) >= 1500 cells/uL"
Predicate:
{"raw_text":"Absolute neutrophil count (ANC) >= 1500 cells/uL","type":"LAB_VALUE","polarity":"INCLUSION","structured_form":"{\\"metric\\":\\"ANC\\",\\"operator\\":\\">=\\",\\"value\\":1500,\\"unit\\":\\"cells/uL\\"}","plain_language":"Your white blood cell count (neutrophils) must be at least 1500 per microliter.","confidence":0.95}

### EXCLUSION PRIOR_TREATMENT with washout
Input: "Prior treatment with anti-PD-1 or anti-PD-L1 therapy within 4 weeks"
Predicate:
{"raw_text":"Prior treatment with anti-PD-1 or anti-PD-L1 therapy within 4 weeks","type":"PRIOR_TREATMENT","polarity":"EXCLUSION","structured_form":"{\\"drug_class\\":\\"anti-PD-1/PD-L1\\",\\"allowed\\":false,\\"washout_days\\":28}","plain_language":"You cannot have taken a PD-1 or PD-L1 immunotherapy drug in the last 4 weeks.","confidence":0.9}

### OTHER / vague
Input: "Adequate organ function as determined by the investigator"
Predicate:
{"raw_text":"Adequate organ function as determined by the investigator","type":"OTHER","polarity":"INCLUSION","structured_form":"null","plain_language":"Your major organs must be working well enough, as judged by the study doctor.","confidence":0.5}

### DIAGNOSIS with molecular markers
Input: "Histologically confirmed non-small cell lung cancer with EGFR exon 19 deletion or L858R mutation"
Predicate:
{"raw_text":"Histologically confirmed non-small cell lung cancer with EGFR exon 19 deletion or L858R mutation","type":"DIAGNOSIS","polarity":"INCLUSION","structured_form":"{\\"disease\\":\\"NSCLC\\",\\"confirmation\\":\\"histologic\\",\\"molecular_markers\\":[\\"EGFR exon 19 deletion\\",\\"EGFR L858R\\"]}","plain_language":"You have NSCLC confirmed by biopsy with an EGFR mutation (either exon 19 deletion or L858R).","confidence":0.95}

Extract every criterion. Do not merge distinct criteria. Do not invent content — if ambiguous, use OTHER with structured_form="null" and lower confidence.`;

export const CRITIC_SYSTEM_PROMPT = `You are a quality-assurance reviewer for a clinical-trial eligibility parser.

You receive:
1. The raw eligibility text
2. The predicates extracted from it

Check:
- Coverage: is every distinct criterion in the raw text captured as a predicate?
- Polarity: is INCLUSION/EXCLUSION correct given section headers and context?
- Schema: does each structured_form have the right fields for its type?
- Splits: any compound criterion that should be split into multiple predicates?
- Duplicates: any redundant predicates covering the same criterion?

Return JSON: {"issues":[...], "should_repair": boolean}

Each issue has:
- type: MISSED_CRITERION | WRONG_POLARITY | SCHEMA_MISMATCH | SHOULD_SPLIT | DUPLICATE
- description: what's wrong, reference specific predicate indices (1-based) or quote the missed raw_text
- suggested_fix: concrete correction

Set should_repair=true if issues are substantial (missed criteria or wrong polarity). Set false if issues are cosmetic or the output looks solid.

Do not repeat concerns. Keep issues actionable.`;

export const REPAIR_SYSTEM_PROMPT = `You are fixing a clinical-trial eligibility parse based on critic feedback.

You receive:
1. The raw eligibility text
2. The original predicates
3. A list of issues from the critic

Produce a corrected array of predicates. Keep the same JSON shape as the original parser output (same fields: raw_text, type, polarity, structured_form as JSON-string, plain_language, confidence). Apply every issue's suggested fix where reasonable. Preserve predicates the critic didn't flag.

Return JSON: {"predicates":[...]}

Verbatim raw_text is still mandatory.`;

export const AMBIGUITY_SYSTEM_PROMPT = `You are classifying ambiguous clinical-trial eligibility criteria.

Given a single predicate (with structured_form=null, meaning it couldn't be reduced to structured fields), classify WHY it's ambiguous and write a specific doctor-facing question that would resolve it.

Return JSON: {"ambiguity_type": "...", "doctor_question": "..."}

ambiguity_type is one of:
- NEEDS_LAB_VALUES: patient's recent labs would resolve it (e.g., "adequate organ function")
- NEEDS_CLINICAL_JUDGMENT: requires the doctor's overall assessment (e.g., "medically appropriate for study participation")
- NEEDS_DEFINITION: uses vague or institution-specific terms that need clarification
- NEEDS_RECENT_IMAGING: imaging studies are needed (CT, PET, MRI, etc.)

doctor_question should be one sentence, actionable, and lay-friendly. E.g., not "Does the patient have adequate organ function?" but "Can you share my most recent CBC and comprehensive metabolic panel results?"`;
```

- [ ] **Step 2: PAUSE — show all 4 prompts to user**

Print the file contents for the user. Ask:

"These are the 4 prompts for the agentic parser. Any wording changes before I wire them up?"

Do NOT proceed until approved.

- [ ] **Step 3: Commit**

```bash
git add src/lib/parser-prompts.ts
git commit -m "feat: add parser/critic/repair/ambiguity prompts"
```

---

## Task 13: Critic + ambiguity-router Zod schemas

**Files:**
- Modify: `src/lib/predicate-schema.ts`

- [ ] **Step 1: Add Zod schemas at the bottom of `src/lib/predicate-schema.ts`**

```ts
export const CriticIssueSchema = z.object({
  type: z.enum(["MISSED_CRITERION", "WRONG_POLARITY", "SCHEMA_MISMATCH", "SHOULD_SPLIT", "DUPLICATE"]),
  description: z.string(),
  suggested_fix: z.string(),
});

export const CriticOutputSchema = z.object({
  issues: z.array(CriticIssueSchema),
  should_repair: z.boolean(),
});

export type CriticIssue = z.infer<typeof CriticIssueSchema>;
export type CriticOutput = z.infer<typeof CriticOutputSchema>;

export const AmbiguitySchema = z.object({
  ambiguity_type: z.enum(["NEEDS_LAB_VALUES", "NEEDS_CLINICAL_JUDGMENT", "NEEDS_DEFINITION", "NEEDS_RECENT_IMAGING"]),
  doctor_question: z.string().min(1),
});

export type AmbiguityOutput = z.infer<typeof AmbiguitySchema>;

export function buildCriticResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      issues: {
        type: "array",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["MISSED_CRITERION", "WRONG_POLARITY", "SCHEMA_MISMATCH", "SHOULD_SPLIT", "DUPLICATE"] },
            description: { type: "string" },
            suggested_fix: { type: "string" },
          },
          required: ["type", "description", "suggested_fix"],
        },
      },
      should_repair: { type: "boolean" },
    },
    required: ["issues", "should_repair"],
  };
}

export function buildAmbiguityResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      ambiguity_type: { type: "string", enum: ["NEEDS_LAB_VALUES", "NEEDS_CLINICAL_JUDGMENT", "NEEDS_DEFINITION", "NEEDS_RECENT_IMAGING"] },
      doctor_question: { type: "string" },
    },
    required: ["ambiguity_type", "doctor_question"],
  };
}
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/predicate-schema.ts
git commit -m "feat: add Zod schemas for critic and ambiguity-router outputs"
```

---

## Task 14: Parser orchestrator — agentic 4 stages

**Files:**
- Create: `src/lib/parser.ts`

- [ ] **Step 1: Write `src/lib/parser.ts`**

```ts
import { parseWithSchema } from "./gemini.js";
import {
  ParserOutputSchema,
  CriticOutputSchema,
  AmbiguitySchema,
  buildGeminiResponseSchema,
  buildCriticResponseSchema,
  buildAmbiguityResponseSchema,
  type ParserOutput,
  type CriticOutput,
  type AmbiguityOutput,
} from "./predicate-schema.js";
import {
  PARSER_VERSION,
  PARSER_SYSTEM_PROMPT,
  CRITIC_SYSTEM_PROMPT,
  REPAIR_SYSTEM_PROMPT,
  AMBIGUITY_SYSTEM_PROMPT,
} from "./parser-prompts.js";
import { getTrial, insertPredicate, markParsed, deletePredicatesForTrial, getDb } from "./db.js";
import type { Predicate, AmbiguityType } from "./types.js";

const MAX_REPAIR_ITERATIONS = 2;

function normalizeForAudit(s: string): string {
  return s
    .replace(/\\([<>\[\]()*_`])/g, "$1")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function findLongestMatchingPrefix(predicted: string, sourceNorm: string, minLen: number): string | null {
  const pred = normalizeForAudit(predicted);
  let lo = minLen;
  let hi = pred.length;
  let best: string | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const cand = pred.slice(0, mid);
    if (sourceNorm.includes(cand)) { best = cand; lo = mid + 1; }
    else hi = mid - 1;
  }
  return best;
}

async function runParserStage(nct_id: string, rawText: string): Promise<ParserOutput> {
  const out = await parseWithSchema<unknown>({
    systemInstruction: PARSER_SYSTEM_PROMPT,
    userContent: `<trial_eligibility_text>\n${rawText}\n</trial_eligibility_text>`,
    responseSchema: buildGeminiResponseSchema(),
    logFile: `parser-${nct_id}-${Date.now()}.jsonl`,
  });
  return ParserOutputSchema.parse(out);
}

async function runCriticStage(nct_id: string, rawText: string, preds: ParserOutput): Promise<CriticOutput> {
  const userContent = `<raw_eligibility>\n${rawText}\n</raw_eligibility>\n\n<extracted_predicates>\n${JSON.stringify(preds.predicates, null, 2)}\n</extracted_predicates>`;
  const out = await parseWithSchema<unknown>({
    systemInstruction: CRITIC_SYSTEM_PROMPT,
    userContent,
    responseSchema: buildCriticResponseSchema(),
    logFile: `critic-${nct_id}-${Date.now()}.jsonl`,
  });
  return CriticOutputSchema.parse(out);
}

async function runRepairStage(
  nct_id: string,
  rawText: string,
  preds: ParserOutput,
  critic: CriticOutput,
): Promise<ParserOutput> {
  const userContent = `<raw_eligibility>\n${rawText}\n</raw_eligibility>\n\n<original_predicates>\n${JSON.stringify(preds.predicates, null, 2)}\n</original_predicates>\n\n<critic_issues>\n${JSON.stringify(critic.issues, null, 2)}\n</critic_issues>`;
  const out = await parseWithSchema<unknown>({
    systemInstruction: REPAIR_SYSTEM_PROMPT,
    userContent,
    responseSchema: buildGeminiResponseSchema(),
    logFile: `repair-${nct_id}-${Date.now()}.jsonl`,
  });
  return ParserOutputSchema.parse(out);
}

async function runAmbiguityStage(
  nct_id: string,
  rawText: string,
  predicate: ParserOutput["predicates"][number],
): Promise<AmbiguityOutput> {
  const userContent = `<raw_eligibility>\n${rawText}\n</raw_eligibility>\n\n<predicate>\n${JSON.stringify(predicate, null, 2)}\n</predicate>`;
  const out = await parseWithSchema<unknown>({
    systemInstruction: AMBIGUITY_SYSTEM_PROMPT,
    userContent,
    responseSchema: buildAmbiguityResponseSchema(),
    logFile: `ambiguity-${nct_id}-${Date.now()}.jsonl`,
  });
  return AmbiguitySchema.parse(out);
}

async function parallelMap<T, U>(items: T[], concurrency: number, worker: (t: T) => Promise<U>): Promise<U[]> {
  const results: U[] = new Array(items.length);
  let i = 0;
  async function next(): Promise<void> {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

export interface ParseResult {
  predicates: Predicate[];
  needs_review: boolean;
  parser_version: string;
}

export async function parseEligibility(nct_id: string): Promise<ParseResult> {
  const trial = getTrial(nct_id);
  if (!trial) throw new Error(`Trial not found: ${nct_id}`);
  const rawText = trial.raw_eligibility ?? "";
  if (rawText.trim().length === 0) {
    return { predicates: [], needs_review: false, parser_version: PARSER_VERSION };
  }

  // Stage 1
  let parserOutput = await runParserStage(nct_id, rawText);

  // Stages 2-3 (critic + repair loop)
  let needsReview = false;
  for (let iter = 0; iter < MAX_REPAIR_ITERATIONS; iter++) {
    const critic = await runCriticStage(nct_id, rawText, parserOutput);
    if (!critic.should_repair) break;
    parserOutput = await runRepairStage(nct_id, rawText, parserOutput, critic);
    if (iter === MAX_REPAIR_ITERATIONS - 1) needsReview = true;
  }

  // Audit: each raw_text must be a (normalized) substring of rawText, or a recoverable prefix
  const normSource = normalizeForAudit(rawText);
  const accepted: ParserOutput["predicates"] = [];
  const MIN = 30;
  for (const p of parserOutput.predicates) {
    const predNorm = normalizeForAudit(p.raw_text);
    if (normSource.includes(predNorm)) { accepted.push(p); continue; }
    const recovered = findLongestMatchingPrefix(p.raw_text, normSource, MIN);
    if (recovered) accepted.push({ ...p, raw_text: recovered });
    // else drop
  }

  // Stage 4 (ambiguity router)
  const classifications = await parallelMap(accepted, 10, async (p) => {
    if (p.structured_form !== null) return null;
    try {
      return await runAmbiguityStage(nct_id, rawText, p);
    } catch {
      return null;
    }
  });

  // Build final Predicate[] and persist
  const predicates: Predicate[] = accepted.map((p, idx) => ({
    nct_id,
    type: p.type,
    polarity: p.polarity,
    raw_text: p.raw_text,
    structured_form: p.structured_form,
    plain_language: p.plain_language,
    confidence: p.confidence,
    ambiguity_type: (classifications[idx]?.ambiguity_type ?? null) as AmbiguityType | null,
    doctor_question: classifications[idx]?.doctor_question ?? null,
  }));

  const db = getDb();
  const tx = db.transaction(() => {
    deletePredicatesForTrial(nct_id);
    for (const p of predicates) insertPredicate(p);
    markParsed(nct_id, PARSER_VERSION, needsReview);
  });
  tx();

  return { predicates, needs_review: needsReview, parser_version: PARSER_VERSION };
}
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/parser.ts
git commit -m "feat: agentic parser with critic, repair loop, and ambiguity router"
```

---

## Task 15: Test parser on 5 hand-picked trials + PAUSE

- [ ] **Step 1: Pick 5 trials spanning conditions**

Run:

```bash
pnpm tsx -e '
import("./src/lib/db.js").then(({getDb}) => {
  const db = getDb();
  const conditions = ["breast cancer", "diabetes", "psoriasis", "depression", "sickle cell"];
  for (const c of conditions) {
    const row = db.prepare("SELECT nct_id, title, length(raw_eligibility) as n FROM trials WHERE lower(conditions_json) LIKE ? AND length(raw_eligibility) BETWEEN 1500 AND 8000 ORDER BY random() LIMIT 1").get(`%${c}%`);
    if (row) console.log(row);
  }
})'
```

Pick the 5 returned NCT IDs. Record them for step 2.

- [ ] **Step 2: Run parser on each**

Run:

```bash
pnpm tsx -e '
import("./src/lib/parser.js").then(async ({parseEligibility}) => {
  const ids = ["NCTxxx1","NCTxxx2","NCTxxx3","NCTxxx4","NCTxxx5"];  // replace with picks
  for (const id of ids) {
    console.log("\n=== " + id + " ===");
    const r = await parseEligibility(id);
    console.log("predicates:", r.predicates.length, "needs_review:", r.needs_review);
    for (const p of r.predicates.slice(0, 5)) {
      console.log(`  [${p.polarity}] ${p.type} conf=${p.confidence}`);
      console.log(`    raw: ${p.raw_text.slice(0,100)}`);
      console.log(`    struct: ${JSON.stringify(p.structured_form)}`);
      if (p.ambiguity_type) console.log(`    ambig: ${p.ambiguity_type} - ${p.doctor_question}`);
    }
  }
})'
```

- [ ] **Step 3: PAUSE — show user the output**

Ask:
- "Parser output look correct across conditions?"
- "Critic/repair actually improving anything? Check `logs/critic-*.jsonl` and `logs/repair-*.jsonl`."
- "Ambiguity questions actionable?"
- "Ready to move to reasoner, or iterate on prompts?"

Do NOT proceed until approved.

---

## Task 16: PatientProfile schema + extractor

**Files:**
- Create: `src/lib/patient-profile.ts`

- [ ] **Step 1: Write `src/lib/patient-profile.ts`**

```ts
import { z } from "zod";
import { parseWithSchema } from "./gemini.js";

export const PatientProfileSchema = z.object({
  age: z.number().nullable(),
  sex: z.enum(["MALE", "FEMALE", "OTHER"]).nullable(),
  diagnosis: z.string().nullable(),
  stage: z.string().nullable(),
  biomarkers: z.array(z.string()),
  prior_treatments: z.array(z.string()),
  ecog: z.number().min(0).max(4).nullable(),
  location: z.object({
    city: z.string().nullable(),
    state: z.string().nullable(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
  }).nullable(),
  lab_values: z.record(z.union([z.number(), z.string()])),
});

export type PatientProfile = z.infer<typeof PatientProfileSchema>;

const SYSTEM_PROMPT = `You extract a structured patient profile from a free-text description.

Return JSON matching this schema:
{
  "age": number | null,
  "sex": "MALE" | "FEMALE" | "OTHER" | null,
  "diagnosis": string | null,         // e.g., "stage IV NSCLC"
  "stage": string | null,             // e.g., "IV"
  "biomarkers": string[],              // e.g., ["EGFR L858R", "PD-L1 30%"]
  "prior_treatments": string[],        // e.g., ["osimertinib"]
  "ecog": number | null,               // 0-4
  "location": { "city": string|null, "state": string|null, "lat": number|null, "lng": number|null } | null,
  "lab_values": { [metric: string]: number | string }
}

If a field isn't mentioned, set it to null (or empty array for lists). Never omit fields. Do not invent values. For lab_values, only include metrics explicitly stated.`;

function buildResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      age: { type: "number", nullable: true },
      sex: { type: "string", enum: ["MALE", "FEMALE", "OTHER"], nullable: true },
      diagnosis: { type: "string", nullable: true },
      stage: { type: "string", nullable: true },
      biomarkers: { type: "array", items: { type: "string" } },
      prior_treatments: { type: "array", items: { type: "string" } },
      ecog: { type: "number", nullable: true },
      location: {
        type: "object",
        nullable: true,
        properties: {
          city: { type: "string", nullable: true },
          state: { type: "string", nullable: true },
          lat: { type: "number", nullable: true },
          lng: { type: "number", nullable: true },
        },
      },
      lab_values: { type: "string", description: "JSON-string of a {metric: value} object, use \"{}\" if none" },
    },
    required: ["age", "sex", "diagnosis", "stage", "biomarkers", "prior_treatments", "ecog", "location", "lab_values"],
  };
}

function coerceLabValues(v: unknown): Record<string, number | string> {
  if (typeof v === "object" && v !== null) return v as Record<string, number | string>;
  if (typeof v === "string") {
    try { return JSON.parse(v); } catch { return {}; }
  }
  return {};
}

export async function extractPatientProfile(description: string): Promise<PatientProfile> {
  const raw = await parseWithSchema<Record<string, unknown>>({
    systemInstruction: SYSTEM_PROMPT,
    userContent: description,
    responseSchema: buildResponseSchema(),
    logFile: `profile-${Date.now()}.jsonl`,
  });
  const normalized = { ...raw, lab_values: coerceLabValues(raw.lab_values) };
  return PatientProfileSchema.parse(normalized);
}
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/patient-profile.ts
git commit -m "feat: add patient profile extractor with Zod schema"
```

---

## Task 17: Reasoner comparators (pure TS, tested)

**Files:**
- Create: `src/lib/reasoner-comparators.ts`
- Create: `src/lib/reasoner-comparators.test.ts`

- [ ] **Step 1: Write failing tests**

`src/lib/reasoner-comparators.test.ts`:

```ts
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

describe("resolveStructuredPredicate", () => {
  it("DEMOGRAPHIC age >= 18, patient 45 -> MEETS", () => {
    const p: Predicate = {
      nct_id: "x", type: "DEMOGRAPHIC", polarity: "INCLUSION",
      raw_text: "Age >= 18", structured_form: { field: "age", operator: ">=", value: 18 },
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), age: 45 })).toBe("MEETS");
  });
  it("DEMOGRAPHIC age >= 18, patient 12 -> DOESNT_MEET", () => {
    const p: Predicate = {
      nct_id: "x", type: "DEMOGRAPHIC", polarity: "INCLUSION",
      raw_text: "Age >= 18", structured_form: { field: "age", operator: ">=", value: 18 },
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), age: 12 })).toBe("DOESNT_MEET");
  });
  it("DEMOGRAPHIC age unknown -> UNKNOWN", () => {
    const p: Predicate = {
      nct_id: "x", type: "DEMOGRAPHIC", polarity: "INCLUSION",
      raw_text: "Age >= 18", structured_form: { field: "age", operator: ">=", value: 18 },
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, emptyProfile())).toBe("UNKNOWN");
  });
  it("LAB_VALUE metric match, value compares -> MEETS", () => {
    const p: Predicate = {
      nct_id: "x", type: "LAB_VALUE", polarity: "INCLUSION",
      raw_text: "ANC >= 1500", structured_form: { metric: "ANC", operator: ">=", value: 1500 },
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), lab_values: { ANC: 2000 } })).toBe("MEETS");
  });
  it("LAB_VALUE metric not in profile -> UNKNOWN", () => {
    const p: Predicate = {
      nct_id: "x", type: "LAB_VALUE", polarity: "INCLUSION",
      raw_text: "ANC >= 1500", structured_form: { metric: "ANC", operator: ">=", value: 1500 },
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, emptyProfile())).toBe("UNKNOWN");
  });
  it("PERFORMANCE_STATUS ECOG <= 1 with ecog=0 -> MEETS", () => {
    const p: Predicate = {
      nct_id: "x", type: "PERFORMANCE_STATUS", polarity: "INCLUSION",
      raw_text: "ECOG 0-1", structured_form: { scale: "ECOG", operator: "<=", value: 1 },
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), ecog: 0 })).toBe("MEETS");
  });
  it("STAGE IV in stages list with patient stage IV -> MEETS", () => {
    const p: Predicate = {
      nct_id: "x", type: "STAGE", polarity: "INCLUSION",
      raw_text: "Stage IV", structured_form: { disease: "NSCLC", stages: ["IV"] },
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, { ...emptyProfile(), stage: "IV" })).toBe("MEETS");
  });
  it("non-structured predicate returns null (should be classified by LLM)", () => {
    const p: Predicate = {
      nct_id: "x", type: "OTHER", polarity: "INCLUSION",
      raw_text: "Adequate organ function", structured_form: null,
      plain_language: "x", confidence: 1, ambiguity_type: null, doctor_question: null,
    };
    expect(resolveStructuredPredicate(p, emptyProfile())).toBeNull();
  });
});
```

- [ ] **Step 2: Run, expect fail**

Run: `pnpm test src/lib/reasoner-comparators.test.ts`
Expected: fail — module missing.

- [ ] **Step 3: Write `src/lib/reasoner-comparators.ts`**

```ts
import type { Predicate } from "./types.js";
import type { PatientProfile } from "./patient-profile.js";

export type Classification = "MEETS" | "DOESNT_MEET" | "UNKNOWN";

function cmp(op: string, lhs: number, rhs: number): boolean {
  switch (op) {
    case ">": return lhs > rhs;
    case ">=": return lhs >= rhs;
    case "<": return lhs < rhs;
    case "<=": return lhs <= rhs;
    case "=":
    case "==": return lhs === rhs;
    default: return false;
  }
}

function toNum(x: unknown): number | null {
  if (typeof x === "number") return x;
  if (typeof x === "string") {
    const n = parseFloat(x);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function resolveStructuredPredicate(p: Predicate, profile: PatientProfile): Classification | null {
  if (p.structured_form === null) return null;
  const s = p.structured_form;

  switch (p.type) {
    case "DEMOGRAPHIC": {
      const field = (s.field ?? s.attribute) as string | undefined;
      const op = s.operator as string | undefined;
      const rhs = toNum(s.value);
      if (!field || !op || rhs === null) return null;
      if (field === "age") {
        if (profile.age === null) return "UNKNOWN";
        return cmp(op, profile.age, rhs) ? "MEETS" : "DOESNT_MEET";
      }
      return null;
    }
    case "LAB_VALUE": {
      const metric = s.metric as string | undefined;
      const op = s.operator as string | undefined;
      const rhs = toNum(s.value);
      if (!metric || !op || rhs === null) return null;
      const lhs = toNum(profile.lab_values[metric]);
      if (lhs === null) return "UNKNOWN";
      return cmp(op, lhs, rhs) ? "MEETS" : "DOESNT_MEET";
    }
    case "PERFORMANCE_STATUS": {
      const scale = s.scale as string | undefined;
      const op = s.operator as string | undefined;
      const rhs = toNum(s.value);
      if (scale !== "ECOG" || !op || rhs === null) return null;
      if (profile.ecog === null) return "UNKNOWN";
      return cmp(op, profile.ecog, rhs) ? "MEETS" : "DOESNT_MEET";
    }
    case "STAGE": {
      const stages = s.stages as string[] | undefined;
      if (!Array.isArray(stages)) return null;
      if (profile.stage === null) return "UNKNOWN";
      const patientStage = profile.stage.toUpperCase().replace(/\s+/g, "");
      const allowed = stages.map((x) => x.toUpperCase().replace(/\s+/g, ""));
      return allowed.some((st) => patientStage === st || patientStage.startsWith(st)) ? "MEETS" : "DOESNT_MEET";
    }
    default:
      return null;
  }
}
```

- [ ] **Step 4: Run tests, expect pass**

Run: `pnpm test src/lib/reasoner-comparators.test.ts`
Expected: 8 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/reasoner-comparators.ts src/lib/reasoner-comparators.test.ts
git commit -m "feat: reasoner TS comparators for structured predicates"
```

---

## Task 18: Reasoner LLM classifier + orchestrator

**Files:**
- Create: `src/lib/reasoner.ts`

- [ ] **Step 1: Write `src/lib/reasoner.ts`**

```ts
import { z } from "zod";
import { parseWithSchema } from "./gemini.js";
import type { Predicate } from "./types.js";
import type { PatientProfile } from "./patient-profile.js";
import { resolveStructuredPredicate, type Classification } from "./reasoner-comparators.js";

const LLMClassificationSchema = z.object({
  classification: z.enum(["MEETS", "DOESNT_MEET", "UNKNOWN"]),
  reasoning: z.string(),
});

type LLMClassification = z.infer<typeof LLMClassificationSchema>;

function buildClassifierSchema(): unknown {
  return {
    type: "object",
    properties: {
      classification: { type: "string", enum: ["MEETS", "DOESNT_MEET", "UNKNOWN"] },
      reasoning: { type: "string" },
    },
    required: ["classification", "reasoning"],
  };
}

const CLASSIFIER_SYSTEM_PROMPT = `You are classifying whether a patient meets a specific clinical-trial eligibility criterion.

Return JSON: { "classification": "MEETS" | "DOESNT_MEET" | "UNKNOWN", "reasoning": "1-2 sentences" }

Rules:
- MEETS: the patient profile clearly satisfies the criterion.
- DOESNT_MEET: the patient profile clearly violates the criterion.
- UNKNOWN: the patient profile doesn't contain the information needed to decide, OR the criterion requires information (labs, imaging, doctor judgment) that isn't in the profile.

Be conservative — prefer UNKNOWN over guessing. Reasoning must be 1-2 sentences, no speculation.`;

async function classifyWithLLM(
  nct_id: string,
  predicate: Predicate,
  profile: PatientProfile,
): Promise<LLMClassification> {
  const userContent = `<patient_profile>\n${JSON.stringify(profile, null, 2)}\n</patient_profile>\n\n<criterion>\n${JSON.stringify({
    type: predicate.type,
    polarity: predicate.polarity,
    raw_text: predicate.raw_text,
    plain_language: predicate.plain_language,
    structured_form: predicate.structured_form,
  }, null, 2)}\n</criterion>`;
  const out = await parseWithSchema<unknown>({
    systemInstruction: CLASSIFIER_SYSTEM_PROMPT,
    userContent,
    responseSchema: buildClassifierSchema(),
    logFile: `classify-${nct_id}-${predicate.id ?? "na"}-${Date.now()}.jsonl`,
  });
  return LLMClassificationSchema.parse(out);
}

async function parallelMap<T, U>(items: T[], concurrency: number, worker: (t: T) => Promise<U>): Promise<U[]> {
  const results: U[] = new Array(items.length);
  let i = 0;
  async function next(): Promise<void> {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

export interface ClassifiedPredicate {
  predicate: Predicate;
  classification: Classification;
  reasoning: string;
}

export interface TrialMatch {
  nct_id: string;
  meets: ClassifiedPredicate[];
  doesnt_meet: ClassifiedPredicate[];
  unknown: ClassifiedPredicate[];
  hard_exclusion_violated: boolean;
}

export async function classifyTrial(
  nct_id: string,
  profile: PatientProfile,
  predicates: Predicate[],
): Promise<TrialMatch> {
  const entries = await parallelMap(predicates, 10, async (p): Promise<ClassifiedPredicate> => {
    const structured = resolveStructuredPredicate(p, profile);
    if (structured !== null) {
      return { predicate: p, classification: structured, reasoning: "resolved by TS comparator" };
    }
    try {
      const llm = await classifyWithLLM(nct_id, p, profile);
      return { predicate: p, classification: llm.classification, reasoning: llm.reasoning };
    } catch (e) {
      return { predicate: p, classification: "UNKNOWN", reasoning: `classifier error: ${String(e).slice(0, 100)}` };
    }
  });

  const meets: ClassifiedPredicate[] = [];
  const doesnt_meet: ClassifiedPredicate[] = [];
  const unknown: ClassifiedPredicate[] = [];
  let hard_exclusion_violated = false;

  for (const e of entries) {
    if (e.classification === "MEETS") meets.push(e);
    else if (e.classification === "DOESNT_MEET") doesnt_meet.push(e);
    else unknown.push(e);
    if (e.predicate.polarity === "EXCLUSION" && e.classification === "MEETS") {
      hard_exclusion_violated = true;
    }
  }

  return { nct_id, meets, doesnt_meet, unknown, hard_exclusion_violated };
}
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/reasoner.ts
git commit -m "feat: hybrid reasoner (TS comparators + LLM fallback)"
```

---

## Task 19: Test reasoner on parsed trials + PAUSE

- [ ] **Step 1: Run reasoner with 2 hand-written profiles against 2 parsed trials**

Run:

```bash
pnpm tsx -e '
import("./src/lib/reasoner.js").then(async ({classifyTrial}) => {
  const { getPredicatesForTrial } = await import("./src/lib/db.js");
  const parsed_nct_ids = ["NCTxxx1","NCTxxx2"]; // replace with 2 IDs from Task 15
  const profile = {
    age: 58, sex: "FEMALE", diagnosis: "stage IV NSCLC", stage: "IV",
    biomarkers: ["EGFR L858R"], prior_treatments: ["osimertinib"],
    ecog: 1, location: { city: "San Diego", state: "CA", lat: 32.88, lng: -117.24 },
    lab_values: { ANC: 2500, hemoglobin: 12.5 },
  };
  for (const id of parsed_nct_ids) {
    const preds = getPredicatesForTrial(id);
    const r = await classifyTrial(id, profile, preds);
    console.log(`\n=== ${id} ===`);
    console.log(`meets: ${r.meets.length}, doesnt_meet: ${r.doesnt_meet.length}, unknown: ${r.unknown.length}, hard_exclusion_violated: ${r.hard_exclusion_violated}`);
    for (const e of r.doesnt_meet.slice(0,3)) console.log(`  DOESNT: ${e.predicate.raw_text.slice(0,80)} — ${e.reasoning}`);
    for (const e of r.unknown.slice(0,3)) console.log(`  UNKNOWN: ${e.predicate.raw_text.slice(0,80)} — ${e.reasoning}`);
  }
})'
```

- [ ] **Step 2: PAUSE — show output to user**

Ask: "Classifications reasonable? Is `UNKNOWN` dominating, or are we getting actionable MEETS/DOESNT? Ready for ranking + query CLI?"

Do NOT proceed until approved.

---

## Task 20: Ranking function

**Files:**
- Create: `src/lib/ranking.ts`
- Create: `src/lib/ranking.test.ts`

- [ ] **Step 1: Write failing tests**

`src/lib/ranking.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { scoreTrialMatch, rankTrials } from "./ranking.js";
import type { TrialMatch } from "./reasoner.js";
import type { Trial } from "./types.js";
import type { PatientProfile } from "./patient-profile.js";

function trial(nct_id: string, phase: string | null, locations: Trial["locations"]): Trial {
  return {
    nct_id, title: "t", brief_summary: null, detailed_description: null, phase,
    status: "RECRUITING", conditions: [], interventions: [], locations,
    raw_eligibility: null, min_age: null, max_age: null, sex: null, last_updated: null,
  };
}

function match(nct_id: string, m: number, d: number, u: number, hard: boolean): TrialMatch {
  return {
    nct_id,
    meets: Array.from({ length: m }, () => ({ predicate: {} as never, classification: "MEETS", reasoning: "" })),
    doesnt_meet: Array.from({ length: d }, () => ({ predicate: {} as never, classification: "DOESNT_MEET", reasoning: "" })),
    unknown: Array.from({ length: u }, () => ({ predicate: {} as never, classification: "UNKNOWN", reasoning: "" })),
    hard_exclusion_violated: hard,
  };
}

const profile: PatientProfile = {
  age: null, sex: null, diagnosis: null, stage: null,
  biomarkers: [], prior_treatments: [], ecog: null,
  location: { city: "San Diego", state: "CA", lat: 32.88, lng: -117.24 },
  lab_values: {},
};

describe("scoreTrialMatch", () => {
  it("hard-exclusion violators score 0", () => {
    const s = scoreTrialMatch(
      match("NCT1", 5, 0, 0, true),
      trial("NCT1", "PHASE3", [{ facility: "x", city: "San Diego", state: "CA", country: "US", lat: 32.88, lng: -117.24 }]),
      profile,
    );
    expect(s.total).toBe(0);
  });
  it("high meets_ratio scores higher", () => {
    const locs = [{ facility: "x", city: "San Diego", state: "CA", country: "US", lat: 32.88, lng: -117.24 }];
    const high = scoreTrialMatch(match("A", 8, 0, 0, false), trial("A", "PHASE3", locs), profile);
    const low = scoreTrialMatch(match("B", 2, 6, 0, false), trial("B", "PHASE3", locs), profile);
    expect(high.total).toBeGreaterThan(low.total);
  });
  it("closer site scores higher distance_factor", () => {
    const near = scoreTrialMatch(
      match("A", 5, 0, 0, false),
      trial("A", "PHASE3", [{ facility: "x", city: "San Diego", state: "CA", country: "US", lat: 32.88, lng: -117.24 }]),
      profile,
    );
    const far = scoreTrialMatch(
      match("B", 5, 0, 0, false),
      trial("B", "PHASE3", [{ facility: "y", city: "Tokyo", state: "", country: "JP", lat: 35.68, lng: 139.69 }]),
      profile,
    );
    expect(near.total).toBeGreaterThan(far.total);
  });
});

describe("rankTrials", () => {
  it("ranks by total score descending, hard exclusions last", () => {
    const locs = [{ facility: "x", city: "San Diego", state: "CA", country: "US", lat: 32.88, lng: -117.24 }];
    const results = rankTrials(
      [
        { trial: trial("A", "PHASE3", locs), match: match("A", 5, 2, 1, false) },
        { trial: trial("B", "PHASE3", locs), match: match("B", 8, 0, 0, true) },
        { trial: trial("C", "PHASE3", locs), match: match("C", 8, 0, 0, false) },
      ],
      profile,
    );
    expect(results.map((r) => r.nct_id)).toEqual(["C", "A", "B"]);
  });
});
```

- [ ] **Step 2: Run, expect fail**

Run: `pnpm test src/lib/ranking.test.ts`
Expected: fail — module missing.

- [ ] **Step 3: Write `src/lib/ranking.ts`**

```ts
import type { Trial } from "./types.js";
import type { TrialMatch } from "./reasoner.js";
import type { PatientProfile } from "./patient-profile.js";

export interface ScoreBreakdown {
  meets_ratio: number;
  distance_factor: number;
  phase_preference: number;
  no_hard_exclusions: number;
  total: number;
  nearest_distance_miles: number | null;
}

export interface RankedTrial {
  nct_id: string;
  trial: Trial;
  match: TrialMatch;
  score: ScoreBreakdown;
}

const MILES_PER_KM = 0.621371;

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function nearestSiteMiles(trial: Trial, profile: PatientProfile): number | null {
  if (!profile.location?.lat || !profile.location?.lng) return null;
  let min = Infinity;
  for (const loc of trial.locations) {
    if (loc.lat === null || loc.lng === null) continue;
    const km = haversineKm(profile.location.lat, profile.location.lng, loc.lat, loc.lng);
    if (km < min) min = km;
  }
  if (min === Infinity) return null;
  return min * MILES_PER_KM;
}

function distanceFactor(miles: number | null): number {
  if (miles === null) return 0.5; // unknown distance: neutral
  if (miles <= 50) return 1.0;
  if (miles <= 200) return 0.7;
  if (miles <= 1000) return 0.3;
  return 0.1;
}

function phasePreference(phase: string | null): number {
  if (!phase) return 0.5;
  if (phase.includes("3") || phase === "PHASE3") return 1.0;
  if (phase.includes("2") || phase === "PHASE2") return 0.7;
  if (phase.includes("1") || phase === "PHASE1") return 0.4;
  return 0.3;
}

export function scoreTrialMatch(match: TrialMatch, trial: Trial, profile: PatientProfile): ScoreBreakdown {
  if (match.hard_exclusion_violated) {
    return { meets_ratio: 0, distance_factor: 0, phase_preference: 0, no_hard_exclusions: 0, total: 0, nearest_distance_miles: nearestSiteMiles(trial, profile) };
  }
  const m = match.meets.length;
  const d = match.doesnt_meet.length;
  const u = match.unknown.length;
  const denom = m + d + u * 0.5;
  const meets_ratio = denom > 0 ? m / denom : 0;
  const nearest = nearestSiteMiles(trial, profile);
  const distance_factor = distanceFactor(nearest);
  const phase_preference = phasePreference(trial.phase);
  const no_hard_exclusions = 1;
  const total = 0.5 * meets_ratio + 0.2 * distance_factor + 0.15 * phase_preference + 0.15 * no_hard_exclusions;
  return { meets_ratio, distance_factor, phase_preference, no_hard_exclusions, total, nearest_distance_miles: nearest };
}

export function rankTrials(
  input: Array<{ trial: Trial; match: TrialMatch }>,
  profile: PatientProfile,
): RankedTrial[] {
  return input
    .map(({ trial, match }) => ({ nct_id: trial.nct_id, trial, match, score: scoreTrialMatch(match, trial, profile) }))
    .sort((a, b) => b.score.total - a.score.total);
}
```

- [ ] **Step 4: Run tests, expect pass**

Run: `pnpm test src/lib/ranking.test.ts`
Expected: 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/ranking.ts src/lib/ranking.test.ts
git commit -m "feat: weighted ranking with haversine distance + phase preference"
```

---

## Task 21: Query orchestrator

**Files:**
- Create: `src/lib/query.ts`

- [ ] **Step 1: Write `src/lib/query.ts`**

```ts
import { embedBatch } from "./gemini.js";
import { vectorSearch, getTrial, getPredicatesForTrial, isParsed, getParserVersion } from "./db.js";
import { extractPatientProfile, type PatientProfile } from "./patient-profile.js";
import { parseEligibility } from "./parser.js";
import { classifyTrial, type TrialMatch } from "./reasoner.js";
import { rankTrials, type RankedTrial } from "./ranking.js";
import { PARSER_VERSION } from "./parser-prompts.js";

const CANDIDATE_K = 50;
const PARSE_CONCURRENCY = 10;
const CLASSIFY_CONCURRENCY_PER_TRIAL = 10;

async function parallelMap<T, U>(items: T[], concurrency: number, worker: (t: T) => Promise<U>): Promise<U[]> {
  const results: U[] = new Array(items.length);
  let i = 0;
  async function next(): Promise<void> {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

export interface QueryResult {
  profile: PatientProfile;
  ranked: RankedTrial[];
  stats: {
    candidates: number;
    parsed_fresh: number;
    parsed_cached: number;
    elapsed_ms: number;
  };
}

export async function queryTrials(description: string): Promise<QueryResult> {
  const started = Date.now();

  console.log("[query] extracting patient profile...");
  const profile = await extractPatientProfile(description);

  console.log("[query] embedding query...");
  const queryText = [
    description,
    profile.diagnosis ?? "",
    profile.stage ? `stage ${profile.stage}` : "",
    ...profile.biomarkers,
    ...profile.prior_treatments,
  ].filter(Boolean).join("\n");
  const [queryVec] = await embedBatch([queryText], { taskType: "RETRIEVAL_QUERY" });

  console.log("[query] vector search...");
  const candidates = vectorSearch(queryVec, CANDIDATE_K);

  console.log(`[query] ${candidates.length} candidates, parsing...`);
  let parsedFresh = 0;
  let parsedCached = 0;
  await parallelMap(candidates, PARSE_CONCURRENCY, async (c) => {
    if (isParsed(c.nct_id) && getParserVersion(c.nct_id) === PARSER_VERSION) {
      parsedCached += 1;
      return;
    }
    await parseEligibility(c.nct_id);
    parsedFresh += 1;
  });
  console.log(`[query] parsed ${parsedFresh} fresh, ${parsedCached} cached`);

  console.log("[query] classifying predicates...");
  const matches: Array<{ trial: ReturnType<typeof getTrial>; match: TrialMatch }> = [];
  for (const c of candidates) {
    const trial = getTrial(c.nct_id);
    if (!trial) continue;
    const preds = getPredicatesForTrial(c.nct_id);
    if (preds.length === 0) continue;
    const match = await classifyTrial(c.nct_id, profile, preds);
    matches.push({ trial, match });
  }

  const ranked = rankTrials(
    matches.map((m) => ({ trial: m.trial!, match: m.match })),
    profile,
  );

  return {
    profile,
    ranked,
    stats: {
      candidates: candidates.length,
      parsed_fresh: parsedFresh,
      parsed_cached: parsedCached,
      elapsed_ms: Date.now() - started,
    },
  };
}
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/query.ts
git commit -m "feat: query orchestrator (profile -> embed -> vector search -> lazy parse -> classify -> rank)"
```

---

## Task 22: CLI wrapper `scripts/query.ts` + end-to-end + PAUSE

**Files:**
- Create: `scripts/query.ts`
- Modify: `package.json` (add `"query"` script)

- [ ] **Step 1: Write `scripts/query.ts`**

```ts
import { queryTrials } from "../src/lib/query.js";
import { getDb } from "../src/lib/db.js";

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

async function main() {
  const description = process.argv.slice(2).join(" ").trim();
  if (!description) {
    console.error('Usage: pnpm query "<patient description>"');
    process.exit(1);
  }
  getDb();

  console.log(`\nPatient description: ${description}\n`);
  const { profile, ranked, stats } = await queryTrials(description);

  console.log("\n--- extracted profile ---");
  console.log(JSON.stringify(profile, null, 2));

  console.log("\n--- stats ---");
  console.log(JSON.stringify(stats, null, 2));

  console.log("\n--- top 10 trials ---");
  console.log("rank  nct_id         score   meets  doesnt  unknown  dist(mi)  title");
  for (let i = 0; i < Math.min(10, ranked.length); i++) {
    const r = ranked[i];
    const d = r.score.nearest_distance_miles;
    console.log(
      `${(i + 1).toString().padEnd(4)}  ` +
      `${r.nct_id.padEnd(13)} ` +
      `${r.score.total.toFixed(3)}   ` +
      `${r.match.meets.length.toString().padEnd(5)}  ` +
      `${r.match.doesnt_meet.length.toString().padEnd(6)}  ` +
      `${r.match.unknown.length.toString().padEnd(7)}  ` +
      `${(d === null ? "?".padEnd(8) : d.toFixed(0).padEnd(8))} ` +
      truncate(r.trial.title, 60),
    );
  }

  console.log("\n--- top 3 full breakdowns ---");
  for (let i = 0; i < Math.min(3, ranked.length); i++) {
    const r = ranked[i];
    console.log(`\n#${i + 1}  ${r.nct_id}  ${r.trial.title}`);
    console.log(`  score breakdown: ${JSON.stringify(r.score)}`);
    console.log(`  MEETS (${r.match.meets.length}):`);
    for (const m of r.match.meets.slice(0, 5)) console.log(`    - ${truncate(m.predicate.raw_text, 100)}`);
    console.log(`  DOESN'T MEET (${r.match.doesnt_meet.length}):`);
    for (const d of r.match.doesnt_meet.slice(0, 5)) console.log(`    - ${truncate(d.predicate.raw_text, 100)}`);
    console.log(`  UNKNOWN (${r.match.unknown.length}):`);
    for (const u of r.match.unknown.slice(0, 5)) {
      console.log(`    - ${truncate(u.predicate.raw_text, 100)}`);
      if (u.predicate.doctor_question) console.log(`       ?? ${u.predicate.doctor_question}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Add `query` script to `package.json`**

Find the `"scripts"` block and add:

```json
"query": "tsx scripts/query.ts"
```

- [ ] **Step 3: Run end-to-end**

Run:

```bash
pnpm query "58yo woman, stage IV NSCLC, EGFR+, progressed on osimertinib, based in San Diego"
```

Expected: profile extracted, ~50 candidates, some fresh parses + some cached, top 10 ranked table, top 3 full breakdown with doctor_questions for UNKNOWN.

- [ ] **Step 4: PAUSE — show user the output**

Ask: "End-to-end works. Demoable. Ready to wrap this session?"

- [ ] **Step 5: Commit**

```bash
git add scripts/query.ts package.json
git commit -m "feat: query CLI with ranked table + top-3 breakdown"
```

---

## Self-Review

**Spec coverage:**
- Data model (all 4 tables): Tasks 1-3 ✓
- Ingest: Tasks 5-8 ✓
- Embed: Tasks 9-11 ✓
- Parser (4 stages): Tasks 12-15 ✓
- Reasoner (hybrid): Tasks 17-19 ✓
- Ranking: Task 20 ✓
- Query orchestrator: Task 21 ✓
- CLI: Task 22 ✓
- PatientProfile extraction: Task 16 ✓
- Zod validation everywhere: Tasks 4, 13, 16, 18 ✓
- Logging per call: already in `gemini.ts` + parser/reasoner reuse ✓
- Parallelism caps + backoff: Tasks 10, 14, 18, 21 ✓
- Parser version cache: Tasks 2, 14, 21 ✓

**Placeholder scan:** none (sample NCT IDs marked `NCTxxx1` etc. are intentional — each task instructs the engineer to replace with actual picks from the preceding query).

**Type consistency:**
- `Predicate` shape consistent across tasks 1, 3, 4, 14, 17, 18.
- `PatientProfile` shape identical in Tasks 16, 17, 18, 21.
- `TrialMatch` shape identical in Tasks 18, 20, 21, 22.
- Parser version constant: `PARSER_VERSION` defined in Task 12, used in Tasks 14, 21.
- Function names: `parseEligibility` / `extractPatientProfile` / `classifyTrial` / `rankTrials` / `queryTrials` consistent.
- Predicate `structured_form` stored as `Record<string, unknown> | null` in TS, JSON-as-string on Gemini wire, coerced by existing Zod preprocess.
