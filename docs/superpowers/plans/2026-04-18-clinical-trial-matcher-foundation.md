# Clinical Trial Matcher Foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the project foundation and data pipelines (ingest, embed, parse, eval) for an NSCLC clinical trial matcher. Frontend and matching/reasoning logic are out of scope.

**Architecture:** Next.js 15 app scaffold + Node.js TS scripts (via `tsx`) for batch work. Local SQLite + `sqlite-vec` for storage & vector search. Gemini 2.0-flash for eligibility parsing, `text-embedding-004` for embeddings. DAO uses prepared statements, no ORM.

**Tech Stack:** Next.js 15, TypeScript, `better-sqlite3`, `sqlite-vec`, `@google/genai`, Zod, Vitest, `tsx`, pnpm, Tailwind v4.

**Linked spec:** `docs/superpowers/specs/2026-04-18-clinical-trial-matcher-design.md`

---

## Pause Points

This plan has four hard pause points where the user must approve before continuing:

1. **After Task 9** — Ingest preview + 20-trial test. User approves field mapping and DB shape.
2. **After Task 13** — Embedding sanity check. User confirms one trial round-trips correctly.
3. **After Task 17** — Parser output on 5 hand-picked trials. User approves prompt before scaling.
4. **After Task 20** — Full 500-trial parse + eval report. User approves final output.

Tasks after a pause point MUST NOT run until the user explicitly approves.

---

## File Structure

**Scaffold:**
- `package.json`, `pnpm-lock.yaml`
- `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`
- `.gitignore`, `.env.example` (committed), `.env.local` (gitignored, user-provided)
- `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`

**Shared types & DB:**
- `src/lib/types.ts` — `Trial`, `Predicate`, `PredicateType` interfaces
- `src/lib/db.ts` — SQLite init + `sqlite-vec` loading + typed DAO
- `src/lib/db.test.ts` — DAO round-trip tests

**External clients:**
- `src/lib/clinical-trials.ts` — ClinicalTrials.gov API v2 client (fetch + paginate + transform)
- `src/lib/gemini.ts` — Gemini SDK wrapper with JSONL logging

**Parser machinery:**
- `src/lib/predicate-schema.ts` — Zod schemas for parser output + response schema builder
- `src/lib/predicate-schema.test.ts` — schema validation tests
- `src/lib/parser-prompt.ts` — system prompt + few-shot examples

**Scripts:**
- `scripts/ingest.ts`
- `scripts/embed.ts`
- `scripts/parse-eligibility.ts`
- `scripts/eval-parser.ts`

**Data:**
- `data/trials.db` (gitignored)
- `data/eval/predicates.jsonl` (committed — hand-labeled ground truth)

**Logs (gitignored):**
- `logs/ingest-errors.jsonl`
- `logs/gemini-parse-{nct_id}.jsonl`
- `logs/parse-errors.jsonl`
- `logs/parse-skipped.jsonl`

---

## Task 1: Project scaffold — package.json + TS config + .gitignore

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `next.config.ts`
- Create: `postcss.config.mjs`
- Create: `vitest.config.ts`
- Create: `.gitignore`
- Create: `.env.example`

- [ ] **Step 1: Write `package.json`**

```json
{
  "name": "citrushacks",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "test": "vitest run",
    "test:watch": "vitest",
    "ingest": "tsx scripts/ingest.ts",
    "embed": "tsx scripts/embed.ts",
    "parse": "tsx scripts/parse-eligibility.ts",
    "eval": "tsx scripts/eval-parser.ts"
  },
  "dependencies": {
    "next": "^15.0.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "better-sqlite3": "^11.5.0",
    "sqlite-vec": "^0.1.6",
    "@google/genai": "^1.0.0",
    "zod": "^3.23.0",
    "dotenv": "^16.4.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.0",
    "@types/node": "^22.0.0",
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "typescript": "^5.6.0",
    "tsx": "^4.19.0",
    "tailwindcss": "^4.0.0",
    "@tailwindcss/postcss": "^4.0.0",
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Write `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": false,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "paths": { "@/*": ["./src/*"] },
    "plugins": [{ "name": "next" }]
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 3: Write `next.config.ts`**

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3", "sqlite-vec"],
};

export default nextConfig;
```

- [ ] **Step 4: Write `postcss.config.mjs`**

```js
export default {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
```

- [ ] **Step 5: Write `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
```

- [ ] **Step 6: Write `.gitignore`**

```
node_modules/
.next/
out/
.env.local
.env*.local
data/*.db
data/*.db-journal
data/*.db-shm
data/*.db-wal
logs/
*.log
.DS_Store
*.tsbuildinfo
next-env.d.ts
coverage/
```

- [ ] **Step 7: Write `.env.example`**

```
GEMINI_API_KEY=your_key_here
```

- [ ] **Step 8: Install dependencies**

Run: `pnpm install`
Expected: `better-sqlite3` compiles native addons (may take 30s). `sqlite-vec` downloads prebuilt binary. No errors.

- [ ] **Step 9: Commit**

```bash
git add package.json tsconfig.json next.config.ts postcss.config.mjs vitest.config.ts .gitignore .env.example pnpm-lock.yaml
git commit -m "chore: scaffold Next.js 15 + TS + Vitest project"
```

---

## Task 2: Next.js app placeholder

**Files:**
- Create: `src/app/layout.tsx`
- Create: `src/app/page.tsx`
- Create: `src/app/globals.css`

- [ ] **Step 1: Write `src/app/globals.css`**

```css
@import "tailwindcss";
```

- [ ] **Step 2: Write `src/app/layout.tsx`**

```tsx
import "./globals.css";

export const metadata = {
  title: "Clinical Trial Matcher",
  description: "NSCLC trial eligibility matching",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
```

- [ ] **Step 3: Write `src/app/page.tsx`**

```tsx
export default function Home() {
  return (
    <main className="p-8">
      <h1 className="text-2xl font-bold">Clinical Trial Matcher</h1>
      <p className="mt-2 text-gray-600">Scaffold placeholder — frontend not yet implemented.</p>
    </main>
  );
}
```

- [ ] **Step 4: Verify Next.js builds**

Run: `pnpm build`
Expected: Build succeeds. "Compiled successfully" in output.

- [ ] **Step 5: Commit**

```bash
git add src/app/
git commit -m "chore: add Next.js app placeholder"
```

---

## Task 3: Shared TypeScript types

**Files:**
- Create: `src/lib/types.ts`

- [ ] **Step 1: Write `src/lib/types.ts`**

```ts
export interface Trial {
  nct_id: string;
  title: string;
  brief_summary: string | null;
  phase: string | null;
  status: string;
  conditions: string[];
  interventions: Array<{ name: string; type: string }>;
  locations: Array<{ facility: string; city: string; state: string; country: string }>;
  raw_eligibility: string | null;
  last_updated: string | null;
}

export type PredicateType =
  | "DIAGNOSIS"
  | "STAGE"
  | "PRIOR_TREATMENT"
  | "LAB_VALUE"
  | "DEMOGRAPHIC"
  | "COMORBIDITY"
  | "PERFORMANCE_STATUS"
  | "OTHER";

export type Polarity = "INCLUSION" | "EXCLUSION";

export interface Predicate {
  id?: number;
  nct_id: string;
  type: PredicateType;
  polarity: Polarity;
  raw_text: string;
  structured_form: Record<string, unknown> | null;
  plain_language: string;
}

export interface VectorSearchResult {
  nct_id: string;
  distance: number;
}
```

- [ ] **Step 2: Commit**

```bash
git add src/lib/types.ts
git commit -m "feat: add shared types for Trial and Predicate"
```

---

## Task 4: DB module — schema init + sqlite-vec loading

**Files:**
- Create: `src/lib/db.ts`
- Test: `src/lib/db.test.ts`

- [ ] **Step 1: Write the first failing test — schema + sqlite-vec loads**

`src/lib/db.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { unlinkSync, existsSync } from "node:fs";
import { getDb } from "./db.js";

const TEST_DB = "data/test.db";

describe("db module", () => {
  beforeEach(() => {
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
    expect(tables.map(t => t.name)).toContain("trials");
    expect(tables.map(t => t.name)).toContain("eligibility_predicates");
  });

  it("creates trial_vectors virtual table", () => {
    const db = getDb();
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE name='trial_vectors'").all();
    expect(rows.length).toBe(1);
  });
});
```

- [ ] **Step 2: Run test — expect fail with "Cannot find module"**

Run: `pnpm test src/lib/db.test.ts`
Expected: FAIL — module `./db.js` doesn't exist.

- [ ] **Step 3: Write `src/lib/db.ts` with init + schema**

```ts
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
```

Note: `resetDbForTest` exists so each test can start from a clean module-level singleton. Tests must call it in `beforeEach`.

- [ ] **Step 4: Update test to call resetDbForTest**

Edit `src/lib/db.test.ts` — replace the `beforeEach` block:

```ts
import { getDb, resetDbForTest } from "./db.js";

beforeEach(() => {
  resetDbForTest();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  process.env.DB_PATH = TEST_DB;
});
```

- [ ] **Step 5: Run tests — expect all pass**

Run: `pnpm test src/lib/db.test.ts`
Expected: PASS (3 tests). Output shows `vec_version` as `v0.1.x`.

- [ ] **Step 6: Commit**

```bash
git add src/lib/db.ts src/lib/db.test.ts
git commit -m "feat(db): init SQLite with sqlite-vec and schema"
```

---

## Task 5: DB module — trial DAO with tests

**Files:**
- Modify: `src/lib/db.ts` (add functions)
- Modify: `src/lib/db.test.ts` (add tests)

- [ ] **Step 1: Write failing tests for `insertTrial` / `getTrial` / `getAllTrialIds`**

Append to `src/lib/db.test.ts`:

```ts
import { insertTrial, getTrial, getAllTrialIds } from "./db.js";
import type { Trial } from "./types.js";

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
```

- [ ] **Step 2: Run tests — expect fail with "is not a function"**

Run: `pnpm test src/lib/db.test.ts`
Expected: FAIL — `insertTrial is not a function`.

- [ ] **Step 3: Implement DAO functions in `src/lib/db.ts`**

Append (before `export function resetDbForTest`):

```ts
import type { Trial } from "./types.js";

interface TrialRow {
  nct_id: string;
  title: string;
  brief_summary: string | null;
  phase: string | null;
  status: string;
  conditions_json: string;
  interventions_json: string;
  locations_json: string;
  raw_eligibility: string | null;
  last_updated: string | null;
}

function rowToTrial(row: TrialRow): Trial {
  return {
    nct_id: row.nct_id,
    title: row.title,
    brief_summary: row.brief_summary,
    phase: row.phase,
    status: row.status,
    conditions: JSON.parse(row.conditions_json),
    interventions: JSON.parse(row.interventions_json),
    locations: JSON.parse(row.locations_json),
    raw_eligibility: row.raw_eligibility,
    last_updated: row.last_updated,
  };
}

export function insertTrial(t: Trial): void {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO trials (nct_id, title, brief_summary, phase, status,
      conditions_json, interventions_json, locations_json,
      raw_eligibility, last_updated)
    VALUES (@nct_id, @title, @brief_summary, @phase, @status,
      @conditions_json, @interventions_json, @locations_json,
      @raw_eligibility, @last_updated)
    ON CONFLICT(nct_id) DO UPDATE SET
      title = excluded.title,
      brief_summary = excluded.brief_summary,
      phase = excluded.phase,
      status = excluded.status,
      conditions_json = excluded.conditions_json,
      interventions_json = excluded.interventions_json,
      locations_json = excluded.locations_json,
      raw_eligibility = excluded.raw_eligibility,
      last_updated = excluded.last_updated
  `);
  stmt.run({
    nct_id: t.nct_id,
    title: t.title,
    brief_summary: t.brief_summary,
    phase: t.phase,
    status: t.status,
    conditions_json: JSON.stringify(t.conditions),
    interventions_json: JSON.stringify(t.interventions),
    locations_json: JSON.stringify(t.locations),
    raw_eligibility: t.raw_eligibility,
    last_updated: t.last_updated,
  });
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
```

- [ ] **Step 4: Run tests — expect all pass**

Run: `pnpm test src/lib/db.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/db.ts src/lib/db.test.ts
git commit -m "feat(db): add trial DAO with upsert and batch insert"
```

---

## Task 6: DB module — predicate DAO with tests

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/lib/db.test.ts`

- [ ] **Step 1: Write failing tests for predicate DAO**

Append to `src/lib/db.test.ts`:

```ts
import { insertPredicate, getPredicatesForTrial, getTrialsWithoutPredicates } from "./db.js";
import type { Predicate } from "./types.js";

describe("predicate DAO", () => {
  it("inserts and retrieves predicates", () => {
    insertTrial(sampleTrial);
    const p: Predicate = {
      nct_id: "NCT00000001",
      type: "DIAGNOSIS",
      polarity: "INCLUSION",
      raw_text: "Adults with NSCLC",
      structured_form: { condition: "NSCLC" },
      plain_language: "Adults who have NSCLC.",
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
    });
    expect(getTrialsWithoutPredicates()).toEqual(["NCT00000002"]);
  });
});
```

- [ ] **Step 2: Run tests — expect fail**

Run: `pnpm test src/lib/db.test.ts`
Expected: FAIL on `insertPredicate is not a function`.

- [ ] **Step 3: Implement predicate DAO in `src/lib/db.ts`**

Append:

```ts
import type { Predicate } from "./types.js";

interface PredicateRow {
  id: number;
  nct_id: string;
  type: string;
  polarity: string;
  raw_text: string;
  structured_form: string | null;
  plain_language: string;
}

export function insertPredicate(p: Predicate): number {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO eligibility_predicates
      (nct_id, type, polarity, raw_text, structured_form, plain_language)
    VALUES (@nct_id, @type, @polarity, @raw_text, @structured_form, @plain_language)
  `);
  const info = stmt.run({
    nct_id: p.nct_id,
    type: p.type,
    polarity: p.polarity,
    raw_text: p.raw_text,
    structured_form: p.structured_form ? JSON.stringify(p.structured_form) : null,
    plain_language: p.plain_language,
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
```

- [ ] **Step 4: Run tests — expect pass**

Run: `pnpm test src/lib/db.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/db.ts src/lib/db.test.ts
git commit -m "feat(db): add predicate DAO with CHECK + cascade tests"
```

---

## Task 7: DB module — vector DAO with tests

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/lib/db.test.ts`

- [ ] **Step 1: Write failing tests for vector DAO**

Append to `src/lib/db.test.ts`:

```ts
import { insertVector, vectorSearch, getTrialsWithoutEmbeddings } from "./db.js";

describe("vector DAO", () => {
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
      vec[0] = i; // distinct in first dimension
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
```

- [ ] **Step 2: Run tests — expect fail**

Run: `pnpm test src/lib/db.test.ts`
Expected: FAIL on `insertVector is not a function`.

- [ ] **Step 3: Implement vector DAO in `src/lib/db.ts`**

Append:

```ts
import type { VectorSearchResult } from "./types.js";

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
```

- [ ] **Step 4: Run tests — expect pass**

Run: `pnpm test src/lib/db.test.ts`
Expected: PASS (15 tests total). `vec_version` reported in first test output.

- [ ] **Step 5: Commit**

```bash
git add src/lib/db.ts src/lib/db.test.ts
git commit -m "feat(db): add vector DAO with sqlite-vec k-NN search"
```

---

## Task 8: ClinicalTrials.gov API client

**Files:**
- Create: `src/lib/clinical-trials.ts`

This module exports `fetchTrials(opts)` — paginated fetch + transform to `Trial` shape. Not unit-tested directly; validated by the integration pause in Task 9.

- [ ] **Step 1: Write `src/lib/clinical-trials.ts`**

```ts
import type { Trial } from "./types.js";

const BASE_URL = "https://clinicaltrials.gov/api/v2/studies";

interface StudyEnvelope {
  protocolSection?: {
    identificationModule?: { nctId?: string; briefTitle?: string };
    descriptionModule?: { briefSummary?: string };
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
      }>;
    };
    eligibilityModule?: { eligibilityCriteria?: string };
  };
}

interface ApiResponse {
  studies: StudyEnvelope[];
  nextPageToken?: string;
}

export interface FetchOpts {
  limit?: number;
  onPage?: (page: number, total: number) => void;
}

export async function fetchRawStudies(opts: FetchOpts = {}): Promise<StudyEnvelope[]> {
  const { limit, onPage } = opts;
  const studies: StudyEnvelope[] = [];
  let pageToken: string | undefined;
  let page = 0;

  while (true) {
    const params = new URLSearchParams({
      "query.cond": "(non-small cell lung cancer) OR (NSCLC)",
      "filter.overallStatus": "RECRUITING",
      pageSize: "100",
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

    if (limit && studies.length >= limit) {
      return studies.slice(0, limit);
    }
    if (!data.nextPageToken) return studies;
    pageToken = data.nextPageToken;

    // polite delay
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
    })),
    raw_eligibility: proto?.eligibilityModule?.eligibilityCriteria ?? null,
    last_updated: proto?.statusModule?.lastUpdatePostDateStruct?.date ?? null,
  };
}

export async function fetchTrials(opts: FetchOpts = {}): Promise<{
  trials: Trial[];
  skipped: StudyEnvelope[];
}> {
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
git commit -m "feat: add ClinicalTrials.gov v2 client and transformer"
```

---

## Task 9: Ingest script + preview pause

**Files:**
- Create: `scripts/ingest.ts`

- [ ] **Step 1: Write `scripts/ingest.ts`**

```ts
import "dotenv/config";
import { mkdirSync, appendFileSync } from "node:fs";
import { fetchRawStudies, transformStudy } from "../src/lib/clinical-trials.js";
import { insertTrialsBatch, getAllTrialIds } from "../src/lib/db.js";

function parseArgs(): { preview: boolean; limit?: number } {
  const preview = process.argv.includes("--preview");
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitArg
    ? Number(limitArg.split("=")[1])
    : limitFlag >= 0
      ? Number(process.argv[limitFlag + 1])
      : undefined;
  return { preview, limit };
}

async function main() {
  const { preview, limit } = parseArgs();

  console.log(`[ingest] fetching NSCLC RECRUITING trials${limit ? ` (limit ${limit})` : ""}...`);
  const raw = await fetchRawStudies({
    limit,
    onPage: (p, total) => console.log(`[ingest]   page ${p}, ${total} studies so far`),
  });
  console.log(`[ingest] fetched ${raw.length} studies`);

  if (preview) {
    const first = raw[0];
    if (!first) {
      console.log("[ingest] no studies returned");
      return;
    }
    console.log("\n=== RAW STUDY SHAPE (first result) ===\n");
    console.log(JSON.stringify(first, null, 2));
    console.log("\n[ingest] preview mode — no inserts performed");
    return;
  }

  const trials = [];
  const skipped = [];
  for (const study of raw) {
    const t = transformStudy(study);
    if (t) trials.push(t);
    else skipped.push(study);
  }

  mkdirSync("logs", { recursive: true });
  for (const s of skipped) {
    appendFileSync(
      "logs/ingest-errors.jsonl",
      JSON.stringify({ timestamp: new Date().toISOString(), reason: "missing required field", study: s }) + "\n",
    );
  }

  const existingCount = getAllTrialIds().length;
  insertTrialsBatch(trials);
  const newCount = getAllTrialIds().length;

  console.log(`\n[ingest] inserted/updated ${trials.length} trials`);
  console.log(`[ingest] skipped ${skipped.length} (see logs/ingest-errors.jsonl)`);
  console.log(`[ingest] db now holds ${newCount} trials (was ${existingCount})`);

  if (trials.length > 0) {
    console.log("\n=== SAMPLE (first 2 trials) ===");
    console.log(JSON.stringify(trials.slice(0, 2), null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 2: Run preview**

Run: `pnpm ingest --preview --limit 1`
Expected: One raw study pretty-printed with the full `protocolSection`.

- [ ] **Step 3: PAUSE — show preview to user, wait for approval**

Show the user the output. Ask: "Does the `protocolSection` shape match what `transformStudy` expects? Any fields we should map differently?"

Do NOT proceed until user approves.

- [ ] **Step 4: Run 20-trial test**

Run: `pnpm ingest --limit 20`
Expected: 20 trials inserted, sample of first 2 printed.

- [ ] **Step 5: PAUSE — show 20-trial insert output to user**

Ask: "DB shape look right? Any skipped trials? Proceed to full 500?"

Do NOT proceed until user approves.

- [ ] **Step 6: Run full 500-trial ingest**

Run: `pnpm ingest --limit 500`
Expected: ~500 trials inserted. `db now holds N trials`.

- [ ] **Step 7: Commit**

```bash
git add scripts/ingest.ts
git commit -m "feat: add ingest script with preview and limit flags"
```

---

## Task 10: Gemini client with JSONL logging

**Files:**
- Create: `src/lib/gemini.ts`

- [ ] **Step 1: Write `src/lib/gemini.ts`**

```ts
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  throw new Error("GEMINI_API_KEY is not set. Copy .env.example to .env.local and add your key.");
}

export const ai = new GoogleGenAI({ apiKey: API_KEY });

export const PARSE_MODEL = "gemini-2.0-flash-001";
export const EMBED_MODEL = "text-embedding-004";

interface LogEntry {
  timestamp: string;
  model: string;
  kind: "embed" | "parse";
  input: unknown;
  output: unknown;
  error?: string;
  duration_ms: number;
}

export function logCall(filename: string, entry: LogEntry): void {
  mkdirSync("logs", { recursive: true });
  appendFileSync(join("logs", filename), JSON.stringify(entry) + "\n");
}

export async function embedBatch(texts: string[]): Promise<Float32Array[]> {
  const start = Date.now();
  try {
    const res = await ai.models.embedContent({
      model: EMBED_MODEL,
      contents: texts.map((t) => ({ parts: [{ text: t }] })),
    });
    const embeddings = (res.embeddings ?? []).map((e) => new Float32Array(e.values ?? []));
    logCall("gemini-embed.jsonl", {
      timestamp: new Date().toISOString(),
      model: EMBED_MODEL,
      kind: "embed",
      input: { count: texts.length },
      output: { count: embeddings.length, dim: embeddings[0]?.length ?? 0 },
      duration_ms: Date.now() - start,
    });
    return embeddings;
  } catch (e) {
    logCall("gemini-embed.jsonl", {
      timestamp: new Date().toISOString(),
      model: EMBED_MODEL,
      kind: "embed",
      input: { count: texts.length },
      output: null,
      error: String(e),
      duration_ms: Date.now() - start,
    });
    throw e;
  }
}

export async function parseWithSchema<T>(args: {
  systemInstruction: string;
  userContent: string;
  responseSchema: unknown;
  logFile: string;
}): Promise<T> {
  const start = Date.now();
  try {
    const res = await ai.models.generateContent({
      model: PARSE_MODEL,
      contents: [{ role: "user", parts: [{ text: args.userContent }] }],
      config: {
        systemInstruction: args.systemInstruction,
        responseMimeType: "application/json",
        responseSchema: args.responseSchema,
        temperature: 0.1,
      },
    });
    const text = res.text;
    if (!text) throw new Error("Empty response from Gemini");
    const parsed = JSON.parse(text) as T;
    logCall(args.logFile, {
      timestamp: new Date().toISOString(),
      model: PARSE_MODEL,
      kind: "parse",
      input: args.userContent,
      output: parsed,
      duration_ms: Date.now() - start,
    });
    return parsed;
  } catch (e) {
    logCall(args.logFile, {
      timestamp: new Date().toISOString(),
      model: PARSE_MODEL,
      kind: "parse",
      input: args.userContent,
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
Expected: No errors.

- [ ] **Step 3: Verify the API key loads (smoke test)**

Create `scripts/_smoke-gemini.ts` temporarily:

```ts
import "dotenv/config";
import { ai, PARSE_MODEL } from "../src/lib/gemini.js";
const res = await ai.models.generateContent({
  model: PARSE_MODEL,
  contents: [{ role: "user", parts: [{ text: "Say 'ok' and nothing else." }] }],
});
console.log(res.text);
```

Run: `pnpm tsx scripts/_smoke-gemini.ts`
Expected: Prints `ok` (or close to it). If rate-limited, sleep and retry.

Delete `scripts/_smoke-gemini.ts` after success.

- [ ] **Step 4: Commit**

```bash
git add src/lib/gemini.ts
git commit -m "feat: add Gemini client wrapper with JSONL call logging"
```

---

## Task 11: Embed script

**Files:**
- Create: `scripts/embed.ts`

- [ ] **Step 1: Write `scripts/embed.ts`**

```ts
import "dotenv/config";
import { getDb, getTrialsWithoutEmbeddings, getTrial, insertVector, vectorSearch } from "../src/lib/db.js";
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

async function main() {
  getDb(); // init
  const pending = getTrialsWithoutEmbeddings();
  console.log(`[embed] ${pending.length} trials need embeddings`);
  if (pending.length === 0) return;

  const BATCH = 100;
  for (let i = 0; i < pending.length; i += BATCH) {
    const batch = pending.slice(i, i + BATCH);
    const texts = batch.map(buildEmbedText);
    console.log(`[embed]   batch ${Math.floor(i / BATCH) + 1}: ${batch.length} trials`);
    const embeddings = await embedBatch(texts);
    if (embeddings.length !== batch.length) {
      throw new Error(`Expected ${batch.length} embeddings, got ${embeddings.length}`);
    }
    for (let j = 0; j < batch.length; j++) {
      insertVector(batch[j], embeddings[j]);
    }
    if (i + BATCH < pending.length) await new Promise((r) => setTimeout(r, 1000));
  }

  // sanity check
  const sample = pending[0];
  const t = getTrial(sample)!;
  const vec = (await embedBatch([buildEmbedText(sample)]))[0];
  const results = vectorSearch(vec, 1);
  console.log(`\n[embed] sanity: searched for ${sample}, got ${results[0]?.nct_id} at distance ${results[0]?.distance.toFixed(6)}`);
  if (results[0]?.nct_id !== sample) {
    console.error(`[embed] SANITY FAILED: expected ${sample}, got ${results[0]?.nct_id}`);
    process.exit(1);
  }
  console.log("[embed] done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 2: Run embed script**

Run: `pnpm embed`
Expected: Logs batch progress, ends with sanity check showing `got <same nct_id> at distance 0.00xxxx`.

- [ ] **Step 3: PAUSE — show sanity output to user**

Ask: "Embedding round-trip confirmed. Proceed to parsing?"

Do NOT proceed until user approves.

- [ ] **Step 4: Commit**

```bash
git add scripts/embed.ts
git commit -m "feat: add embed script with batch processing and sanity check"
```

---

## Task 12: Predicate Zod schema + response schema builder

**Files:**
- Create: `src/lib/predicate-schema.ts`
- Test: `src/lib/predicate-schema.test.ts`

- [ ] **Step 1: Write failing schema tests**

`src/lib/predicate-schema.test.ts`:

```ts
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
```

- [ ] **Step 2: Run tests — expect fail**

Run: `pnpm test src/lib/predicate-schema.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write `src/lib/predicate-schema.ts`**

```ts
import { z } from "zod";

const PredicateTypeSchema = z.enum([
  "DIAGNOSIS",
  "STAGE",
  "PRIOR_TREATMENT",
  "LAB_VALUE",
  "DEMOGRAPHIC",
  "COMORBIDITY",
  "PERFORMANCE_STATUS",
  "OTHER",
]);

const PolaritySchema = z.enum(["INCLUSION", "EXCLUSION"]);

export const ParsedPredicateSchema = z.object({
  raw_text: z.string().min(1),
  type: PredicateTypeSchema,
  polarity: PolaritySchema,
  structured_form: z.record(z.unknown()).nullable(),
  plain_language: z.string().min(1),
});

export const ParserOutputSchema = z.object({
  predicates: z.array(ParsedPredicateSchema),
});

export type ParsedPredicate = z.infer<typeof ParsedPredicateSchema>;
export type ParserOutput = z.infer<typeof ParserOutputSchema>;

/**
 * Returns a Gemini responseSchema (OpenAPI-subset JSON Schema) mirroring the Zod schema above.
 * Gemini enforces this server-side; Zod validates the returned string locally.
 */
export function buildGeminiResponseSchema(): unknown {
  return {
    type: "object",
    properties: {
      predicates: {
        type: "array",
        items: {
          type: "object",
          properties: {
            raw_text: { type: "string" },
            type: {
              type: "string",
              enum: [
                "DIAGNOSIS",
                "STAGE",
                "PRIOR_TREATMENT",
                "LAB_VALUE",
                "DEMOGRAPHIC",
                "COMORBIDITY",
                "PERFORMANCE_STATUS",
                "OTHER",
              ],
            },
            polarity: { type: "string", enum: ["INCLUSION", "EXCLUSION"] },
            structured_form: {
              type: "object",
              nullable: true,
              properties: {},
            },
            plain_language: { type: "string" },
          },
          required: ["raw_text", "type", "polarity", "structured_form", "plain_language"],
        },
      },
    },
    required: ["predicates"],
  };
}
```

- [ ] **Step 4: Run tests — expect pass**

Run: `pnpm test src/lib/predicate-schema.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/predicate-schema.ts src/lib/predicate-schema.test.ts
git commit -m "feat: add Zod + Gemini response schema for parsed predicates"
```

---

## Task 13: Parser prompt with few-shot examples

**Files:**
- Create: `src/lib/parser-prompt.ts`

- [ ] **Step 1: Write `src/lib/parser-prompt.ts`**

```ts
export const PARSER_SYSTEM_INSTRUCTION = `You are a clinical research assistant extracting structured eligibility criteria from a trial's raw eligibility text.

For each distinct criterion, produce an object with:
- raw_text: EXACT substring from the input, verbatim. Never paraphrase. This is a citation audit trail — getting this wrong invalidates the output.
- type: one of DIAGNOSIS | STAGE | PRIOR_TREATMENT | LAB_VALUE | DEMOGRAPHIC | COMORBIDITY | PERFORMANCE_STATUS | OTHER
- polarity: INCLUSION or EXCLUSION (infer from section headers and surrounding context)
- structured_form: object matching the shape for that type, or null if too vague to structure
- plain_language: one sentence at ~8th grade reading level, rephrasing for a patient

Structured shapes:
  LAB_VALUE:          { metric, operator, value, unit }
  PRIOR_TREATMENT:    { drug_class, allowed, washout_days }
  STAGE:              { disease, stages: string[] }
  PERFORMANCE_STATUS: { scale: "ECOG"|"Karnofsky", operator, value }
  DIAGNOSIS:          { condition, histology?, molecular_markers?: string[] }
  DEMOGRAPHIC:        { attribute, operator, value }
  COMORBIDITY:        null (always)
  OTHER:              null (always)

Return JSON: { "predicates": [ ... ] }

## Examples

### Example 1 (clean LAB_VALUE, INCLUSION)

Input snippet: "Absolute neutrophil count (ANC) >= 1500 cells/uL"
Predicate:
{
  "raw_text": "Absolute neutrophil count (ANC) >= 1500 cells/uL",
  "type": "LAB_VALUE",
  "polarity": "INCLUSION",
  "structured_form": { "metric": "ANC", "operator": ">=", "value": 1500, "unit": "cells/uL" },
  "plain_language": "Your white blood cell count (neutrophils) must be at least 1500 per microliter."
}

### Example 2 (EXCLUSION, prior treatment with washout)

Input snippet: "Prior treatment with anti-PD-1 or anti-PD-L1 therapy within 4 weeks"
Predicate:
{
  "raw_text": "Prior treatment with anti-PD-1 or anti-PD-L1 therapy within 4 weeks",
  "type": "PRIOR_TREATMENT",
  "polarity": "EXCLUSION",
  "structured_form": { "drug_class": "anti-PD-1/PD-L1", "allowed": false, "washout_days": 28 },
  "plain_language": "You cannot have taken a PD-1 or PD-L1 immunotherapy drug in the last 4 weeks."
}

### Example 3 (vague — null structured_form)

Input snippet: "Adequate organ function as determined by the investigator"
Predicate:
{
  "raw_text": "Adequate organ function as determined by the investigator",
  "type": "OTHER",
  "polarity": "INCLUSION",
  "structured_form": null,
  "plain_language": "Your major organs must be working well enough, as judged by the study doctor."
}

### Example 4 (DIAGNOSIS with molecular markers)

Input snippet: "Histologically confirmed non-small cell lung cancer with EGFR exon 19 deletion or L858R mutation"
Predicate:
{
  "raw_text": "Histologically confirmed non-small cell lung cancer with EGFR exon 19 deletion or L858R mutation",
  "type": "DIAGNOSIS",
  "polarity": "INCLUSION",
  "structured_form": {
    "condition": "NSCLC",
    "histology": "any",
    "molecular_markers": ["EGFR exon 19 deletion", "EGFR L858R"]
  },
  "plain_language": "You have NSCLC confirmed by biopsy, with an EGFR mutation (either exon 19 deletion or L858R)."
}

Extract every criterion. Do not merge distinct criteria into one predicate. Do not invent content — if the text is ambiguous, use OTHER with null structured_form.`;

export function buildUserMessage(raw_eligibility: string): string {
  return `<trial_eligibility_text>
${raw_eligibility}
</trial_eligibility_text>`;
}
```

- [ ] **Step 2: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/parser-prompt.ts
git commit -m "feat: add eligibility parser prompt with few-shot examples"
```

---

## Task 14: Parse-eligibility script (skeleton + hand-picked pause)

**Files:**
- Create: `scripts/parse-eligibility.ts`

- [ ] **Step 1: Write `scripts/parse-eligibility.ts`**

```ts
import "dotenv/config";
import { appendFileSync, mkdirSync } from "node:fs";
import {
  getDb,
  getTrial,
  getTrialsWithoutPredicates,
  insertPredicate,
} from "../src/lib/db.js";
import { parseWithSchema } from "../src/lib/gemini.js";
import {
  ParserOutputSchema,
  buildGeminiResponseSchema,
  type ParserOutput,
} from "../src/lib/predicate-schema.js";
import { PARSER_SYSTEM_INSTRUCTION, buildUserMessage } from "../src/lib/parser-prompt.js";

const RATE_LIMIT_MS = 4100; // ~15 RPM floor

function parseArgs(): { limit?: number; trials?: string[]; dry: boolean } {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;
  const trialsArg = process.argv.find((a) => a.startsWith("--trials="));
  const trials = trialsArg ? trialsArg.split("=")[1].split(",") : undefined;
  const dry = process.argv.includes("--dry");
  return { limit, trials, dry };
}

async function parseOneTrial(
  nct_id: string,
  dry: boolean,
): Promise<{ predicates: number; status: "ok" | "skipped-no-elig" | "validation-failed" | "audit-failed" | "api-failed" }> {
  const trial = getTrial(nct_id);
  if (!trial) throw new Error(`Trial not found: ${nct_id}`);
  if (!trial.raw_eligibility || trial.raw_eligibility.trim().length === 0) {
    mkdirSync("logs", { recursive: true });
    appendFileSync(
      "logs/parse-skipped.jsonl",
      JSON.stringify({ timestamp: new Date().toISOString(), nct_id, reason: "no raw_eligibility" }) + "\n",
    );
    return { predicates: 0, status: "skipped-no-elig" };
  }

  let raw: ParserOutput;
  try {
    raw = await parseWithSchema<ParserOutput>({
      systemInstruction: PARSER_SYSTEM_INSTRUCTION,
      userContent: buildUserMessage(trial.raw_eligibility),
      responseSchema: buildGeminiResponseSchema(),
      logFile: `gemini-parse-${nct_id}.jsonl`,
    });
  } catch (e) {
    appendFileSync(
      "logs/parse-errors.jsonl",
      JSON.stringify({ timestamp: new Date().toISOString(), nct_id, reason: "api-failed", error: String(e) }) + "\n",
    );
    return { predicates: 0, status: "api-failed" };
  }

  const validated = ParserOutputSchema.safeParse(raw);
  if (!validated.success) {
    appendFileSync(
      "logs/parse-errors.jsonl",
      JSON.stringify({
        timestamp: new Date().toISOString(),
        nct_id,
        reason: "zod-failed",
        issues: validated.error.issues,
      }) + "\n",
    );
    return { predicates: 0, status: "validation-failed" };
  }

  // audit invariant: every raw_text must appear verbatim in trial.raw_eligibility
  for (const p of validated.data.predicates) {
    if (!trial.raw_eligibility.includes(p.raw_text)) {
      appendFileSync(
        "logs/parse-errors.jsonl",
        JSON.stringify({
          timestamp: new Date().toISOString(),
          nct_id,
          reason: "audit-failed",
          offending_raw_text: p.raw_text,
        }) + "\n",
      );
      return { predicates: 0, status: "audit-failed" };
    }
  }

  if (dry) {
    console.log(`\n=== ${nct_id} → ${validated.data.predicates.length} predicates ===`);
    console.log(JSON.stringify(validated.data, null, 2));
    return { predicates: validated.data.predicates.length, status: "ok" };
  }

  const db = getDb();
  const tx = db.transaction(() => {
    for (const p of validated.data.predicates) {
      insertPredicate({
        nct_id,
        type: p.type,
        polarity: p.polarity,
        raw_text: p.raw_text,
        structured_form: p.structured_form,
        plain_language: p.plain_language,
      });
    }
  });
  tx();

  return { predicates: validated.data.predicates.length, status: "ok" };
}

async function main() {
  const { limit, trials: trialIds, dry } = parseArgs();
  getDb();

  const pending = trialIds ?? getTrialsWithoutPredicates().slice(0, limit ?? Infinity);
  console.log(`[parse] ${pending.length} trials to process${dry ? " (dry-run)" : ""}`);

  let totalPredicates = 0;
  const counts = { ok: 0, "skipped-no-elig": 0, "validation-failed": 0, "audit-failed": 0, "api-failed": 0 };

  for (let i = 0; i < pending.length; i++) {
    const nct_id = pending[i];
    const result = await parseOneTrial(nct_id, dry);
    totalPredicates += result.predicates;
    counts[result.status] += 1;
    console.log(`[parse] ${i + 1}/${pending.length} ${nct_id} → ${result.status} (${result.predicates} predicates)`);
    if (i < pending.length - 1) await new Promise((r) => setTimeout(r, RATE_LIMIT_MS));
  }

  console.log(`\n[parse] total predicates: ${totalPredicates}`);
  console.log(`[parse] breakdown:`, counts);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 2: Pick 5 hand-picked NSCLC trial NCT IDs**

Manually inspect `data/trials.db` to find 5 trials with rich eligibility text covering diverse predicate types. Run:

```bash
pnpm tsx -e 'import("./src/lib/db.js").then(({getDb}) => { const db=getDb(); const rows=db.prepare("SELECT nct_id, length(raw_eligibility) as n FROM trials WHERE raw_eligibility IS NOT NULL ORDER BY n DESC LIMIT 10").all(); console.log(rows); })'
```

Expected: 10 nct_ids sorted by eligibility length. Pick 5 that look representative (not all from the same sponsor/drug).

- [ ] **Step 3: Dry-run parsing on 5 trials**

Run: `pnpm parse --trials=NCTxxx,NCTxxx,NCTxxx,NCTxxx,NCTxxx --dry`
Expected: Each trial's parsed predicates printed to stdout. No DB writes.

- [ ] **Step 4: PAUSE — show output to user**

Ask:
- "Do the `raw_text` citations look verbatim?"
- "Are predicate types correct?"
- "Any systematic misclassifications or missed criteria?"
- "Shall I iterate on the prompt or proceed to full run?"

Do NOT proceed until user approves. If iteration needed, revise `src/lib/parser-prompt.ts` and re-run step 3.

- [ ] **Step 5: Wet-run parsing on same 5 trials**

Once prompt is approved, drop `--dry`:

Run: `pnpm parse --trials=NCTxxx,NCTxxx,NCTxxx,NCTxxx,NCTxxx`
Expected: 5 trials, predicates inserted to DB.

- [ ] **Step 6: Commit**

```bash
git add scripts/parse-eligibility.ts
git commit -m "feat: add eligibility parser with Zod validation and audit invariant"
```

---

## Task 15: Hand-labeled eval ground truth

**Files:**
- Create: `data/eval/predicates.jsonl`

- [ ] **Step 1: Create `data/eval/predicates.jsonl`**

Pick 5 NSCLC trials (ideally the same 5 from Task 14's dry run, so you've already read their eligibility text). Hand-label 20 predicates total, 4 per trial. Use this format (one trial per line):

```jsonl
{"nct_id":"NCTxxxxxxxx","expected":[{"type":"DIAGNOSIS","polarity":"INCLUSION","raw_text_contains":"histologically confirmed","structured_form_must_have":{"condition":"NSCLC"}},{"type":"LAB_VALUE","polarity":"INCLUSION","raw_text_contains":"ANC","structured_form_must_have":{"metric":"ANC","operator":">="}},{"type":"PERFORMANCE_STATUS","polarity":"INCLUSION","raw_text_contains":"ECOG","structured_form_must_have":{"scale":"ECOG"}},{"type":"PRIOR_TREATMENT","polarity":"EXCLUSION","raw_text_contains":"prior","structured_form_must_have":{"allowed":false}}]}
```

- [ ] **Step 2: Commit**

```bash
git add data/eval/predicates.jsonl
git commit -m "test: add 20 hand-labeled eligibility predicates for eval"
```

---

## Task 16: Eval harness script

**Files:**
- Create: `scripts/eval-parser.ts`

- [ ] **Step 1: Write `scripts/eval-parser.ts`**

```ts
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { getDb, getPredicatesForTrial } from "../src/lib/db.js";

interface ExpectedPredicate {
  type: string;
  polarity: string;
  raw_text_contains: string;
  structured_form_must_have?: Record<string, unknown>;
}

interface EvalCase {
  nct_id: string;
  expected: ExpectedPredicate[];
}

function isSubset(expected: Record<string, unknown>, actual: Record<string, unknown> | null): boolean {
  if (!actual) return false;
  for (const [k, v] of Object.entries(expected)) {
    if (JSON.stringify(actual[k]) !== JSON.stringify(v)) return false;
  }
  return true;
}

function main() {
  getDb();
  const cases = readFileSync("data/eval/predicates.jsonl", "utf-8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as EvalCase);

  let totalExpected = 0;
  let typeMatches = 0;
  let polarityMatches = 0;
  let rawTextMatches = 0;
  let structMatches = 0;
  let structExpected = 0;
  const failures: string[] = [];

  for (const c of cases) {
    const predicted = getPredicatesForTrial(c.nct_id);
    for (const exp of c.expected) {
      totalExpected++;
      const candidates = predicted.filter((p) => p.raw_text.includes(exp.raw_text_contains));
      const best = candidates[0];

      if (best) {
        rawTextMatches++;
        if (best.type === exp.type) typeMatches++;
        else failures.push(`${c.nct_id}: expected type ${exp.type}, got ${best.type} for "${exp.raw_text_contains}"`);
        if (best.polarity === exp.polarity) polarityMatches++;
        else failures.push(`${c.nct_id}: expected polarity ${exp.polarity}, got ${best.polarity}`);
        if (exp.structured_form_must_have) {
          structExpected++;
          if (isSubset(exp.structured_form_must_have, best.structured_form)) structMatches++;
          else failures.push(`${c.nct_id}: structured_form mismatch for ${exp.type}`);
        }
      } else {
        failures.push(`${c.nct_id}: no predicate contained "${exp.raw_text_contains}"`);
      }
    }
  }

  const report = [
    `# Parser Eval Report`,
    ``,
    `- Total expected predicates: ${totalExpected}`,
    `- Raw-text fidelity: ${rawTextMatches}/${totalExpected} (${pct(rawTextMatches, totalExpected)})`,
    `- Type accuracy: ${typeMatches}/${totalExpected} (${pct(typeMatches, totalExpected)})`,
    `- Polarity accuracy: ${polarityMatches}/${totalExpected} (${pct(polarityMatches, totalExpected)})`,
    `- Structured-form shape: ${structMatches}/${structExpected} (${pct(structMatches, structExpected)})`,
    ``,
    `## Failures`,
    ``,
    ...(failures.length > 0 ? failures.map((f) => `- ${f}`) : ["(none)"]),
  ].join("\n");

  writeFileSync("eval-report.md", report);
  console.log(report);
}

function pct(n: number, d: number): string {
  if (d === 0) return "n/a";
  return `${Math.round((n / d) * 100)}%`;
}

main();
```

- [ ] **Step 2: Run eval against the 5 already-parsed trials**

Run: `pnpm eval`
Expected: Report printed + written to `eval-report.md`. Percentages for each metric.

- [ ] **Step 3: Commit**

```bash
git add scripts/eval-parser.ts
git commit -m "test: add parser eval harness with subset-match on structured forms"
```

---

## Task 17: Full parse + final eval

- [ ] **Step 1: Run full parse on remaining trials**

Run: `pnpm parse`
Expected: Sequential processing of all trials without predicates. At 4s/call + 500 trials = ~33 minutes. Progress logs every trial.

- [ ] **Step 2: Run eval again with full DB**

Run: `pnpm eval`
Expected: Report updated. Ideally same or better accuracy than the 5-trial run (the eval cases are the same, so numbers should match unless re-parsing changed things).

- [ ] **Step 3: PAUSE — show final eval report to user**

Ask: "Accuracy acceptable? Any systematic failures worth prompt iteration before we build the matching layer?"

- [ ] **Step 4: Commit generated artifacts**

```bash
git add eval-report.md
git commit -m "test: eval report for initial parser run on 500 trials"
```

(Note: `data/trials.db`, `logs/*` remain gitignored.)

---

## Self-Review Notes

**Spec coverage check:**
- Section 3 (stack) → Task 1
- Section 4 (layout) → Tasks 1, 2
- Section 5 (data model) → Tasks 3, 4, 5, 6, 7
- Section 6 (ingest) → Tasks 8, 9
- Section 7 (embed) → Tasks 10, 11
- Section 8 (parse) → Tasks 12, 13, 14
- Section 9 (eval) → Tasks 15, 16
- Section 10 (logging) → Tasks 10, 14 (JSONL traces, error files)
- Section 11 (env/security) → Task 1 (.env.example + gitignore)
- Section 14 (pause points) → Tasks 9, 11, 14, 17

**Consistency check:**
- Function names match across tasks: `getTrial`, `insertTrial`, `insertVector`, `vectorSearch`, `getTrialsWithoutEmbeddings`, `getTrialsWithoutPredicates`, `insertPredicate`, `getPredicatesForTrial` — all defined and all called consistently.
- Model names: `gemini-2.0-flash-001` and `text-embedding-004` used consistently in `gemini.ts`.
- Zod schema ↔ Gemini responseSchema: both enumerate identical predicate types.

**Placeholder scan:** none (hand-picked NCT IDs in Task 14 and 15 are genuinely chosen by the engineer from real data, not a TBD).
