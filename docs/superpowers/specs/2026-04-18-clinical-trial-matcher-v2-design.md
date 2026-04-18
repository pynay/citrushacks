# Clinical Trial Matcher v2 — Build Spec

**Date:** 2026-04-18 (supersedes `2026-04-18-clinical-trial-matcher-design.md`)
**Scope pivot:** Condition-agnostic corpus (~60-80K recruiting trials), lazy parsing at query time, agentic parser with critic/repair/ambiguity-router, reasoner with hybrid programmatic + LLM classification, and an end-to-end CLI.

## Context

I'm building a 24-hour hackathon project: a clinical trial matcher that helps patients find trials on ClinicalTrials.gov. The user describes their situation in natural language via a chat interface; the system returns ranked trials with a MEETS / DOESN'T / UNKNOWN breakdown of each trial's eligibility criteria. For unknown criteria, we surface the specific question the patient should ask their doctor.

Core architectural commitment: **lazy parsing.** We ingest and embed all currently-recruiting trials upfront (fast, cheap), but we do NOT pre-parse eligibility criteria. Parsing happens on-demand at query time, only for the ~50 trials returned by vector search, and results are cached to disk. Subsequent queries that hit the same trials read from cache. This means:

- Full coverage of every recruiting trial from minute one
- No offline parsing marathon
- Query latency improves naturally as popular trials get cached
- Honest story for judges: "our parser runs lazily — we only do the expensive work on trials users actually care about"

Tracks targeted: Health & Wellness, Social Impact, AI/ML, Gemini API.

## Scope For This Session

Build the data layer, ingestion, embedding pipeline, and the lazy-parse + reasoning pipeline that runs at query time. Do NOT build the frontend yet — that's a separate prompt. Produce a working `npm run query "<patient description>"` CLI that exercises the full pipeline end-to-end and prints ranked results with MEETS/DOESN'T/UNKNOWN breakdowns.

## Stack

- Next.js 15 (App Router), TypeScript, Tailwind — scaffold for later frontend work
- SQLite via `better-sqlite3`
- `sqlite-vec` extension for vector search (load at DB init, verify with `SELECT vec_version()`)
- Google Gemini API via `@google/genai` SDK
  - `gemini-embedding-001` for embeddings (768-dim). DO NOT use `text-embedding-004` — deprecated Jan 14 2026.
  - `gemini-2.0-flash` or newer Flash for parsing/reasoning. Verify against https://ai.google.dev/gemini-api/docs/models.
- Node.js tsx scripts for ingestion and embedding (not serverless — batch work)
- Zod for all LLM structured output validation
- NO ORM. Thin typed data-access module with prepared statements.

## Scope: Trials To Ingest

Only currently-recruiting trials. Use ClinicalTrials.gov API v2 with `filter.overallStatus=RECRUITING`. Roughly 60-80K trials total. Do not filter by condition — ingest every recruiting trial. Vector search + lazy parsing handles cross-condition coverage.

## Data Model

### `trials`
- `nct_id` TEXT PRIMARY KEY
- `title` TEXT
- `brief_summary` TEXT
- `detailed_description` TEXT
- `phase` TEXT
- `status` TEXT (RECRUITING for all ingested rows)
- `conditions_json` TEXT (JSON array)
- `interventions_json` TEXT (JSON array)
- `locations_json` TEXT (JSON array of `{facility, city, state, country, lat, lng}`)
- `raw_eligibility` TEXT
- `min_age` TEXT, `max_age` TEXT, `sex` TEXT
- `last_updated` TEXT, `ingested_at` TEXT

### `trial_vectors` (virtual `vec0`)
- `nct_id` TEXT PRIMARY KEY
- `embedding` float[768]

### `parsed_trials`
- `nct_id` TEXT PRIMARY KEY, references `trials.nct_id`
- `parsed_at` TEXT
- `parser_version` TEXT (bump manually on prompt changes; invalidates cache)
- `needs_review` BOOLEAN (true if critic flagged unresolvable issues)

### `eligibility_predicates`
- `id` INTEGER PK AUTOINCREMENT
- `nct_id` TEXT
- `type` TEXT — DIAGNOSIS | STAGE | PRIOR_TREATMENT | LAB_VALUE | DEMOGRAPHIC | COMORBIDITY | PERFORMANCE_STATUS | OTHER
- `polarity` TEXT — INCLUSION | EXCLUSION
- `raw_text` TEXT (verbatim source)
- `structured_form` TEXT (JSON, nullable)
- `plain_language` TEXT (8th-grade rephrasing)
- `confidence` REAL (0-1, from parser)
- `ambiguity_type` TEXT nullable — NEEDS_LAB_VALUES | NEEDS_CLINICAL_JUDGMENT | NEEDS_DEFINITION | NEEDS_RECENT_IMAGING
- `doctor_question` TEXT nullable

Index: `CREATE INDEX idx_predicates_trial ON eligibility_predicates(nct_id)`

### Exported DAO functions
- `insertTrial`, `getTrial`, `getAllTrialIds`, `countTrials`
- `insertVector`, `vectorSearch(emb, k): {nct_id, distance}[]`
- `isParsed`, `markParsed`, `getParserVersion`
- `insertPredicate`, `getPredicatesForTrial`, `deletePredicatesForTrial`

## Pipeline 1: Ingestion (`scripts/ingest.ts`)

Idempotent UPSERT. Fetch all RECRUITING trials from ClinicalTrials.gov API v2, paginate via `pageToken`. Print raw API response of trial 1 on first page, wait for confirmation, then batch the rest.

## Pipeline 2: Embedding (`scripts/embed.ts`)

Resumable: skip trials already in `trial_vectors`. Embed `${title}\n\n${brief_summary}\n\nConditions: ${conditions}\nInterventions: ${interventions}`. Use `gemini-embedding-001`, `outputDimensionality: 768`, `taskType: "RETRIEVAL_DOCUMENT"`. Batch 100, parallelism 5. Exponential backoff on 429. Print estimated cost upfront.

## Pipeline 3: Lazy Parse + Query

### `queryTrials(patientDescription): Promise<RankedTrial[]>`

1. Extract structured PatientProfile via Gemini Flash (age, sex, diagnosis, stage, biomarkers, prior_treatments, ecog, location, lab_values). Missing fields are `null`, not omitted.
2. Embed query with `taskType: "RETRIEVAL_QUERY"`.
3. `vectorSearch(queryVector, 50)`.
4. For each of 50 candidates: if `isParsed` with current parser_version → use cache. Else run parsing pipeline. Parallelism 10.
5. For each trial run reasoning pipeline → `TrialMatch` with MEETS[]/DOESNT_MEET[]/UNKNOWN[].
6. Rank: `meets_ratio` (0.5) + `distance_factor` (0.2) + `phase_preference` (0.15) + `no_hard_exclusions` (0.15). Hard exclusion violators demoted to bottom.
7. Return top-ranked `RankedTrial[]`.

### Parsing pipeline (`src/lib/parser.ts`)

Agentic, 4 stages:

1. **Parser pass** — Flash structured output → array of predicates with `{raw_text, type, polarity, structured_form, plain_language, confidence}`. System prompt enforces verbatim raw_text, type-specific shapes, 8th-grade plain_language.
2. **Critic pass** — Separate Flash call, different prompt, checks coverage/polarity/schema/splits/duplicates. Returns `{issues[], should_repair}`.
3. **Repair pass** (conditional) — If `should_repair`, Flash call with original + critic issues → corrected predicates. Re-run critic. Max 2 repair iterations. If still failing, set `needs_review: true`.
4. **Ambiguity router** — For each predicate with `structured_form === null`, Flash call classifies `{ambiguity_type, doctor_question}`.

Persistence: transaction deletes existing predicates for nct_id, inserts new, upserts `parsed_trials` with current parser_version + needs_review flag.

Every LLM call logged to `logs/parser-{nct_id}-{timestamp}.jsonl`.

### Reasoning pipeline (`src/lib/reasoner.ts`)

`classifyTrial(profile, predicates): Promise<TrialMatch>`

Hybrid:
- Predicates with `structured_form !== null` AND type in [LAB_VALUE, PERFORMANCE_STATUS, DEMOGRAPHIC, STAGE]: programmatic comparators in TS.
- All others: Gemini Flash per predicate with `{classification: MEETS|DOESNT_MEET|UNKNOWN, reasoning: string}`. Parallelism 10.

Returns `{nct_id, meets[], doesnt_meet[], unknown[], hard_exclusion_violated}`.

### CLI (`scripts/query.ts`)

```bash
npm run query -- "58yo woman, stage IV NSCLC, EGFR+, progressed on osimertinib, based in San Diego"
```

Prints top 10 ranked trials with rank, nct_id, title (truncated), meets/doesnt/unknown counts, score, distance to nearest site. Top 3 get full predicate breakdown with doctor_question for each UNKNOWN.

## Order Of Operations

1. Scaffold + `src/lib/db.ts`. Verify `SELECT vec_version()`, verify throwaway vectorSearch roundtrip.
2. `scripts/ingest.ts`. Run on first page only (20 trials). Print raw API shape for trial 1, wait for confirmation, then full ingest.
3. `scripts/embed.ts`. Verify one embedding roundtrips via vectorSearch. Then run on all.
4. `src/lib/parser.ts` — all 4 stages. Show each prompt first. Test on 5 hand-picked trials spanning different conditions. Show full 4-stage output per trial. Wait for feedback.
5. `src/lib/reasoner.ts`. Test on 2-3 parsed trials with hand-written profiles. Show output.
6. `src/lib/query.ts` + `scripts/query.ts`. End-to-end with example query. Show full output.

## Constraints

- Every user-facing claim about eligibility must trace to a specific `raw_text` in DB.
- No ORM. No migrations framework. `CREATE TABLE IF NOT EXISTS`.
- No auth, accounts, features outside scope.
- Demoable and explainable in 3 minutes.
- All LLM structured outputs validated with Zod. Never trust raw output.
- All LLM calls logged to disk.
- Parallelism capped at 10 concurrent Gemini calls. Exponential backoff from 2s on 429.

## Out Of Scope

- Frontend UI (next prompt)
- Accounts / auth / notifications / payments / admin / analytics / fine-tuning / EHR integration
- Any condition-specific logic

## Relationship To v1 Spec

Supersedes `2026-04-18-clinical-trial-matcher-design.md`. That spec's implementation (scripts and schemas) has been scorched. Keep from v1:
- `src/app/*` Next.js scaffold
- `src/lib/gemini.ts` (thin SDK wrapper with JSONL logging + retry)
- `src/lib/clinical-trials.ts` (API client — will be modified to drop condition filter)
- `src/lib/db.ts` (will be extended with new schema)
- `src/lib/types.ts` (will be extended)

Drop from v1:
- All old scripts (`ingest.ts`, `embed.ts`, `parse-eligibility.ts`, `eval-parser.ts`)
- `src/lib/parser-prompt.ts`
- `data/trials.db` and associated 500 NSCLC-only rows
- `logs/` contents (from v1 parse attempts)
- `eval-report.md` and `data/eval/`
