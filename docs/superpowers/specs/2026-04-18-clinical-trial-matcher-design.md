# Clinical Trial Matcher — Foundation Design

**Date:** 2026-04-18
**Author:** Pranay Yalaman (with Claude)
**Scope:** Session 1 of the hackathon build — project foundation, ingestion, embedding, and eligibility parsing pipelines. Frontend and matching/reasoning logic are out of scope for this spec.

---

## 1. Problem & Differentiator

Patients searching ClinicalTrials.gov today get keyword matches on disease terms. The eligibility-criteria text — which is where most filtering actually happens — is ignored. Our differentiator: when a patient's eligibility is uncertain, surface the *specific question* they need to answer (or ask their doctor) rather than silently filtering the trial out.

To do that, eligibility text must be parsed into structured, citable predicates. This spec covers the pipeline that produces those predicates.

**Tracks:** Health & Wellness, Social Impact, AI/ML, Gemini API.

## 2. Scope & Non-Scope

**In scope this session:**
- Next.js 15 + TypeScript scaffold
- SQLite + `sqlite-vec` initialization with typed data-access module
- Ingestion from ClinicalTrials.gov API v2 (NSCLC, RECRUITING, ~500 trials)
- Embedding pipeline (Gemini `text-embedding-004`, 768-dim)
- Eligibility parsing pipeline (Gemini `gemini-2.0-flash` with `responseSchema`)
- Parser eval harness with 20 hand-labeled predicates

**Out of scope:**
- Frontend UI
- Patient matching / reasoning layer
- Auth, accounts, user state
- Non-NSCLC conditions
- Paid-tier Gemini usage (free tier only)

## 3. Stack & Key Decisions

| Decision | Value | Rationale |
|---|---|---|
| Framework | Next.js 15 (App Router) | Single repo for later frontend work |
| Language | TypeScript | Required |
| Styling | Tailwind v4 | Scaffold only, not used this session |
| Database | SQLite via `better-sqlite3` | No server process, fits hackathon constraints |
| Vector search | `sqlite-vec` extension | Embedded, no separate vector DB |
| LLM | Gemini 2.0-flash (AI Studio, free tier) | Native JSON `responseSchema`, Gemini API track |
| Embeddings | Gemini `text-embedding-004` (768-dim) | Same provider, batch API |
| SDK | `@google/genai` | Current unified SDK; `@google/generative-ai` is deprecated |
| Script runtime | `tsx` on Node | Low friction with Next.js; `better-sqlite3` is a Node native addon |
| Package manager | `pnpm` | Default unless user objects |
| Schema validation | Zod | Belt-and-suspenders on `responseSchema` |
| Corpus size | ~500 trials | Free-tier rate limits make 3000 infeasible in 24h |

## 4. Repository Layout

```
citrushacks/
├── src/
│   ├── app/                    # Next.js scaffold (empty for now)
│   ├── lib/
│   │   ├── db.ts               # SQLite + sqlite-vec init, typed DAO
│   │   ├── gemini.ts           # Thin Gemini client + logger wrapper
│   │   └── types.ts            # Shared TS types
├── scripts/
│   ├── ingest.ts               # ClinicalTrials.gov → trials table
│   ├── embed.ts                # trials → trial_vectors
│   ├── parse-eligibility.ts    # raw_eligibility → eligibility_predicates
│   └── eval-parser.ts          # Hand-labeled set → accuracy report
├── data/
│   ├── trials.db               # gitignored
│   └── eval/predicates.jsonl   # Hand-labeled ground truth (committed)
├── logs/                       # Gitignored, Gemini call traces
├── docs/superpowers/specs/     # This file
├── .env.local                  # Gitignored
└── .gitignore
```

`data/` lives outside `src/` so the SQLite file never gets pulled into the Next.js build. `scripts/` is separate from `src/` for the same reason.

## 5. Data Model

### 5.1 Schema

```sql
CREATE TABLE IF NOT EXISTS trials (
  nct_id            TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  brief_summary     TEXT,
  phase             TEXT,
  status            TEXT NOT NULL,
  conditions_json   TEXT NOT NULL,
  interventions_json TEXT NOT NULL,
  locations_json    TEXT NOT NULL,
  raw_eligibility   TEXT,
  last_updated      TEXT,
  ingested_at       TEXT NOT NULL DEFAULT (datetime('now'))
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
```

### 5.2 Design notes

- **`CHECK` constraints on enums** — SQLite rejects typos at INSERT time.
- **`raw_text NOT NULL`** — enforces the audit-trail invariant at DB level, not just in code.
- **`ON DELETE CASCADE`** — dropping a trial removes its predicates.
- **JSON-as-TEXT for conditions/interventions/locations** — we don't query across these; avoid join overhead.
- **`last_updated` vs `ingested_at`** — API timestamp vs ours. Lets us detect stale rows without overwriting truth.
- **Vector table stores only `nct_id`** — join back to `trials` for content. No duplication.

### 5.3 Predicate `structured_form` shapes

| Type | Shape |
|---|---|
| `LAB_VALUE` | `{metric, operator, value, unit}` |
| `PRIOR_TREATMENT` | `{drug_class, allowed, washout_days}` |
| `STAGE` | `{disease, stages: string[]}` |
| `PERFORMANCE_STATUS` | `{scale: "ECOG"\|"Karnofsky", operator, value}` |
| `DIAGNOSIS` | `{condition, histology?, molecular_markers?: string[]}` |
| `DEMOGRAPHIC` | `{attribute, operator, value}` |
| `COMORBIDITY` | `null` (unstructured) |
| `OTHER` | `null` (unstructured) |

DIAGNOSIS and DEMOGRAPHIC are structured because molecular markers (EGFR, ALK, KRAS G12C, PD-L1) decide NSCLC trial eligibility, and age is trivially structurable. COMORBIDITY is a pit of edge cases for a 24h build — we let it ride as text and let the reasoning layer surface it as "check with your doctor" prompts.

### 5.4 TypeScript types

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

export type PredicateType = 'DIAGNOSIS' | 'STAGE' | 'PRIOR_TREATMENT' | 'LAB_VALUE'
  | 'DEMOGRAPHIC' | 'COMORBIDITY' | 'PERFORMANCE_STATUS' | 'OTHER';

export interface Predicate {
  id?: number;
  nct_id: string;
  type: PredicateType;
  polarity: 'INCLUSION' | 'EXCLUSION';
  raw_text: string;
  structured_form: Record<string, unknown> | null;
  plain_language: string;
}
```

### 5.5 DAO surface

```ts
export function insertTrial(t: Trial): void
export function insertPredicate(p: Predicate): number
export function insertVector(nct_id: string, vec: Float32Array): void
export function getTrial(nct_id: string): Trial | null
export function getPredicatesForTrial(nct_id: string): Predicate[]
export function vectorSearch(embedding: Float32Array, k: number):
  Array<{ nct_id: string; distance: number }>
export function getAllTrialIds(): string[]
export function getTrialsWithoutEmbeddings(): string[]
export function getTrialsWithoutPredicates(): string[]
```

All use prepared statements cached at module load. The two `getTrialsWithout*` functions are added beyond the original spec to enable checkpoint/resume on crashes.

## 6. Ingestion Pipeline

### 6.1 API call

`GET https://clinicaltrials.gov/api/v2/studies`

Query:
- `query.cond=(non-small cell lung cancer) OR (NSCLC)`
- `filter.overallStatus=RECRUITING`
- `pageSize=100`
- `fields=protocolSection`
- `format=json`

Pagination via `nextPageToken`.

### 6.2 Flow

```
parse flags (--preview, --limit N)
  → fetch pages, accumulate studies, follow nextPageToken, stop at limit
  → if --preview: pretty-print first study, exit WITHOUT inserting
  → else: transform → validate → single db.transaction() bulk insert
  → log skipped/errored trials to logs/ingest-errors.jsonl
```

### 6.3 Field mapping (from `protocolSection`)

- `nct_id` ← `identificationModule.nctId`
- `title` ← `identificationModule.briefTitle`
- `brief_summary` ← `descriptionModule.briefSummary`
- `phase` ← `designModule.phases[0]`
- `status` ← `statusModule.overallStatus`
- `conditions` ← `conditionsModule.conditions`
- `interventions` ← `armsInterventionsModule.interventions[]` → `{name, type}`
- `locations` ← `contactsLocationsModule.locations[]` → `{facility, city, state, country}`
- `raw_eligibility` ← `eligibilityModule.eligibilityCriteria`
- `last_updated` ← `statusModule.lastUpdatePostDateStruct.date`

All field accesses use `?.` with fallbacks. Malformed studies are skipped with their `nct_id` logged, not propagated as crashes.

### 6.4 Pause points

1. `pnpm ingest --preview --limit 1` → print raw study, wait for user approval of mapping
2. `pnpm ingest --limit 20` → insert 20, show DB count + first 2 rows, wait for approval
3. `pnpm ingest --limit 500` → full batch

### 6.5 Safety

Single `db.transaction()` for the whole batch (500× faster than per-statement commit). Validation and error logging happens before the transaction, so only clean rows enter it.

## 7. Embedding Pipeline

### 7.1 Flow

```
verify model name against Gemini API
  → fetch nct_ids from getTrialsWithoutEmbeddings()
  → for each batch of 100:
      build text: title + "\n\n" + brief_summary + "\n\nConditions: " + conditions + "\nInterventions: " + interventions
      call batchEmbedContents (1 request, 100 embeddings)
      store each as Buffer.from(new Float32Array(embedding).buffer) via insertVector
      sleep 1s between batches
  → sanity check: vectorSearch a random trial, confirm it's its own nearest neighbor
```

### 7.2 Key decisions

- **`batchEmbedContents` not a loop** — free tier's 1500 RPD cap is per-request. 500 trials × 1-per-request would blow the cap; 500 in batches of 100 = 5 requests.
- **Single concatenated text** — simpler than multi-field embedding, adequate for k-NN retrieval in this domain.
- **End-to-end sanity check** — catches serialization bugs (wrong byte order, wrong dimensionality) cheaply.

## 8. Parsing Pipeline

### 8.1 Flow

```
verify model name
  → for each trial in getTrialsWithoutPredicates() (sequential):
      if trial.raw_eligibility is null or empty: skip, log to logs/parse-skipped.jsonl
      call Gemini with responseSchema
      Zod-validate
      on fail: log full input+output to logs/parse-errors.jsonl, skip
      on success: assert every raw_text is a verbatim substring of raw_eligibility; insert predicates in transaction
      log to logs/gemini-parse-{nct_id}.jsonl
      sleep to maintain ≤ 15 RPM (~4s/call)
  → summary: N trials, M predicates, K failures, S skipped-no-eligibility
```

### 8.2 Prompt structure

System instruction covers:
- Output contract (extract distinct criteria, preserve exact `raw_text`, classify type + polarity, produce `structured_form` per shape table, fall back to `null` for vague criteria, produce 8th-grade `plain_language`)
- Shape definitions for all 8 types
- 2-3 few-shot examples: one clean INCLUSION lab value, one EXCLUSION prior treatment with washout, one vague criterion → null

Full eligibility text is passed as the user message.

### 8.3 Audit-trail invariant

On every predicate insert: assert `trial.raw_eligibility.includes(predicate.raw_text)`. Enforced in application code because SQLite can't express it declaratively. This single check catches the worst class of LLM hallucination (fabricated citations) cheaply. Trials with null `raw_eligibility` are skipped at entry (see 8.1) — no eligibility text means no predicates to parse.

### 8.4 Rate limiting

Sequential, not concurrent. 15 RPM = 4s/call floor. Concurrent + retry handling under a rate limit is more code and more flaky. Sequential is boring and predictable.

### 8.5 Checkpoint/resume

`getTrialsWithoutPredicates()` IS the checkpoint. Kill the script mid-run, restart it, only unparsed trials get processed. No state file, no cursor table.

### 8.6 Pause point

After the prompt is drafted, run on 5 hand-picked NSCLC trials and show output to user before scaling to all 500.

## 9. Testing & Eval

### 9.1 Ground truth

`data/eval/predicates.jsonl` — 20 hand-labeled predicates across ~5 trials. Committed to git.

```jsonl
{"nct_id": "NCTXXXXXX", "expected": [
  {"type": "DIAGNOSIS", "polarity": "INCLUSION",
   "raw_text_contains": "histologically confirmed",
   "structured_form_must_have": {"condition": "NSCLC"}},
  ...
]}
```

### 9.2 Metrics

- **Type accuracy:** predicted type matches ground truth
- **Polarity accuracy:** INCLUSION/EXCLUSION match
- **Raw-text fidelity:** expected substring appears in a predicted `raw_text` (loose match)
- **Structured-form shape:** if ground truth specifies `structured_form_must_have`, predicted must be a superset

Report printed to console + saved to `eval-report.md`.

### 9.3 Why subset-match on structured fields

Exact-match is too strict — one predicate might legitimately have more detail than the ground truth specifies. Subset-match is forgiving enough to not flag correct variations but strict enough to catch wrong types or missing molecular markers. The `raw_text` substring invariant (section 8.3) is the hallucination backstop.

## 10. Logging

- `logs/gemini-parse-{nct_id}.jsonl` — per-trial parse traces
- `logs/ingest-errors.jsonl` — skipped/malformed trials
- `logs/parse-errors.jsonl` — Zod validation failures

Each entry: `{timestamp, model, prompt_tokens, output_tokens, input, output, validation_result}`.

## 11. Security & Env

`.env.local` (gitignored) holds `GEMINI_API_KEY`. `src/lib/gemini.ts` reads `process.env.GEMINI_API_KEY` and throws at module load if unset — no silent fallbacks.

**Note:** the original API key shared in this session's chat was exposed in conversation logs and has been marked for rotation. The user should regenerate before using.

### `.gitignore`

```
node_modules/
.next/
.env.local
data/*.db
data/*.db-journal
logs/
*.log
```

## 12. Dependencies

### Runtime

- `next` ^15.x
- `react`, `react-dom` ^19.x
- `better-sqlite3` ^11.x
- `sqlite-vec` ^0.1.x
- `@google/genai` ^1.x
- `zod` ^3.x

### Dev

- `@types/better-sqlite3`, `@types/node`, `@types/react`
- `typescript` ^5.x
- `tsx` ^4.x
- `tailwindcss` ^4.x, `@tailwindcss/postcss` ^4.x
- `dotenv` ^16.x

Exact versions verified at `pnpm install` time against the current registry.

## 13. Constraints (carried forward from the original brief)

- Every user-facing claim about a patient meeting/not meeting a criterion must be traceable to a specific `raw_text` in the DB. No free-floating LLM output in the product layer.
- No ORM, no migrations framework — just `CREATE TABLE IF NOT EXISTS` at init.
- Free-tier Gemini only.
- Demoable and explainable in 3 minutes.

## 14. Pause Points (summary)

1. After `pnpm ingest --preview --limit 1` — user approves field mapping
2. After `pnpm ingest --limit 20` — user approves DB shape
3. After embedding sanity check on first batch — user confirms retrieval works
4. After parsing output on 5 hand-picked trials — user approves prompt before scaling

## 15. Deliverables This Session

**Scaffold:**
- `package.json`, `pnpm-lock.yaml` (or `package-lock.json`)
- `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`
- `.gitignore`, `.env.local` (gitignored, user-populated)
- `src/app/` Next.js placeholder (empty layout + page)

**Core code:**
- `src/lib/db.ts`, `src/lib/gemini.ts`, `src/lib/types.ts`
- `scripts/ingest.ts`, `scripts/embed.ts`, `scripts/parse-eligibility.ts`, `scripts/eval-parser.ts`

**Data artifacts:**
- Populated `data/trials.db` with ~500 trials, embeddings, and parsed predicates
- `data/eval/predicates.jsonl` with 20 hand-labeled cases
- `eval-report.md` showing parser accuracy
- `logs/` with Gemini call traces
