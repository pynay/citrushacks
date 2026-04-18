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
const MIN_AUDIT_LEN = 30;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalize both eligibility text and predicted raw_text for audit comparison.
 * Strips markdown escapes, curly quotes, and collapses whitespace so minor
 * formatting differences don't cause false-hallucination drops.
 */
function normalizeForAudit(s: string): string {
  return s
    .replace(/\\([<>\[\]()*_`])/g, "$1")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Binary-search for the longest prefix or suffix of `predicted` (normalized)
 * that appears in `sourceNorm`. Returns the longer of the two if both match,
 * or whichever one matches if only one does. Returns null if nothing of
 * length >= minLen matches.
 *
 * Why prefix + suffix: models sometimes prepend a hallucinated preamble to
 * otherwise-verbatim text; the suffix search recovers the verbatim portion.
 * Why binary search: a linear scan from longest-to-shortest is O(n²) on large
 * texts. A binary search with substring checks gives O(n log n) in the average
 * case.
 */
function findLongestMatchingSubstring(
  predicted: string,
  sourceNorm: string,
  minLen: number,
): string | null {
  const pred = normalizeForAudit(predicted);

  function longestPrefix(): string | null {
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

  function longestSuffix(): string | null {
    let lo = minLen;
    let hi = pred.length;
    let best: string | null = null;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const cand = pred.slice(pred.length - mid);
      if (sourceNorm.includes(cand)) { best = cand; lo = mid + 1; }
      else hi = mid - 1;
    }
    return best;
  }

  const prefix = longestPrefix();
  const suffix = longestSuffix();
  if (prefix && suffix) return prefix.length >= suffix.length ? prefix : suffix;
  return prefix ?? suffix;
}

/**
 * Re-serialize each predicate's structured_form back to a JSON string so that
 * when we embed predicates into repair/critic prompts the model sees the exact
 * JSON-as-string shape it originally emitted — not a raw object, which would
 * confuse a model trained to expect `"structured_form": "{...}"`.
 *
 * This is the mitigation for the known risk: Zod's preprocess already
 * coerced the string → object. We must reverse that for prompt serialization.
 */
function predicatesForPrompt(predicates: ParserOutput["predicates"]): string {
  const wireForm = predicates.map((p) => ({
    ...p,
    structured_form:
      p.structured_form === null ? "null" : JSON.stringify(p.structured_form),
  }));
  return JSON.stringify(wireForm, null, 2);
}

// ---------------------------------------------------------------------------
// Stage functions
// ---------------------------------------------------------------------------

async function runParserStage(nct_id: string, rawText: string): Promise<ParserOutput> {
  const out = await parseWithSchema<unknown>({
    systemInstruction: PARSER_SYSTEM_PROMPT,
    userContent: `<trial_eligibility_text>\n${rawText}\n</trial_eligibility_text>`,
    responseSchema: buildGeminiResponseSchema(),
    logFile: `parser-${nct_id}-${Date.now()}.jsonl`,
  });
  return ParserOutputSchema.parse(out);
}

async function runCriticStage(
  nct_id: string,
  rawText: string,
  preds: ParserOutput,
): Promise<CriticOutput> {
  // Re-stringify structured_form so the critic sees the same wire shape the
  // parser emitted (JSON-string or "null"), preventing shape confusion.
  const userContent =
    `<raw_eligibility>\n${rawText}\n</raw_eligibility>\n\n` +
    `<extracted_predicates>\n${predicatesForPrompt(preds.predicates)}\n</extracted_predicates>`;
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
  // Same re-stringify mitigation applied here for the original_predicates block.
  const userContent =
    `<raw_eligibility>\n${rawText}\n</raw_eligibility>\n\n` +
    `<original_predicates>\n${predicatesForPrompt(preds.predicates)}\n</original_predicates>\n\n` +
    `<critic_issues>\n${JSON.stringify(critic.issues, null, 2)}\n</critic_issues>`;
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
  // structured_form is already null here (ambiguity stage only fires on nulls),
  // but re-stringify for consistency with wire shape expectations.
  const wirePredicateJson = JSON.stringify(
    { ...predicate, structured_form: "null" },
    null,
    2,
  );
  const userContent =
    `<raw_eligibility>\n${rawText}\n</raw_eligibility>\n\n` +
    `<predicate>\n${wirePredicateJson}\n</predicate>`;
  const out = await parseWithSchema<unknown>({
    systemInstruction: AMBIGUITY_SYSTEM_PROMPT,
    userContent,
    responseSchema: buildAmbiguityResponseSchema(),
    logFile: `ambiguity-${nct_id}-${Date.now()}.jsonl`,
  });
  return AmbiguitySchema.parse(out);
}

// ---------------------------------------------------------------------------
// Concurrency helper
// ---------------------------------------------------------------------------

/**
 * Map over `items` with at most `concurrency` workers running in parallel.
 * Workers are created eagerly and each pulls the next available item via a
 * shared index — no external queue library needed.
 */
async function parallelMap<T, U>(
  items: T[],
  concurrency: number,
  worker: (t: T) => Promise<U>,
): Promise<Array<U | Error>> {
  const results: Array<U | Error> = new Array(items.length);
  let i = 0;
  async function next(): Promise<void> {
    while (i < items.length) {
      const idx = i++;
      try {
        results[idx] = await worker(items[idx]);
      } catch (e) {
        results[idx] = e instanceof Error ? e : new Error(String(e));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ParseResult {
  predicates: Predicate[];
  needs_review: boolean;
  parser_version: string;
}

/**
 * Agentic parser: parse -> critic -> (optional) repair loop -> ambiguity router.
 *
 * Stages:
 *   1. Parser:   raw eligibility text -> ParserOutput (Gemini structured output)
 *   2. Critic:   checks coverage, polarity, schema; emits should_repair flag
 *   3. Repair:   applies critic fixes; runs at most MAX_REPAIR_ITERATIONS times
 *   4. Audit:    drops predicates whose raw_text isn't a substring (or long
 *                recoverable prefix) of the source text
 *   5. Ambiguity router: per-predicate classification for null-structured_form
 *                predicates into 4 ambiguity types + doctor_question
 *
 * Persistence: delete-then-insert transaction + markParsed(version, needs_review).
 * needs_review=true if repairs were exhausted and the critic was still unhappy.
 *
 * All stages log to logs/<stage>-<nct_id>-<timestamp>.jsonl via parseWithSchema.
 */
export async function parseEligibility(nct_id: string): Promise<ParseResult> {
  const trial = getTrial(nct_id);
  if (!trial) throw new Error(`Trial not found: ${nct_id}`);
  const rawText = trial.raw_eligibility ?? "";

  // Short-circuit: no text to parse — record as cleanly parsed with no predicates.
  if (rawText.trim().length === 0) {
    const db = getDb();
    db.transaction(() => {
      deletePredicatesForTrial(nct_id);
      markParsed(nct_id, PARSER_VERSION, false);
    })();
    return { predicates: [], needs_review: false, parser_version: PARSER_VERSION };
  }

  // -------------------------------------------------------------------------
  // Stage 1: initial parser pass
  // -------------------------------------------------------------------------
  let parserOutput = await runParserStage(nct_id, rawText);

  // -------------------------------------------------------------------------
  // Stages 2-3: critic + repair loop (max MAX_REPAIR_ITERATIONS iterations)
  //
  // Pattern: run critic first. If it wants repair, run repair then re-check.
  // On the final iteration, run one last critic after repair; if it *still*
  // wants to repair, we set needs_review=true (human should look at this trial).
  // -------------------------------------------------------------------------
  let needsReview = false;
  for (let iter = 0; iter < MAX_REPAIR_ITERATIONS; iter++) {
    const critic = await runCriticStage(nct_id, rawText, parserOutput);
    if (!critic.should_repair) break;
    parserOutput = await runRepairStage(nct_id, rawText, parserOutput, critic);
    if (iter === MAX_REPAIR_ITERATIONS - 1) {
      // Final iteration exhausted — run one last critic pass to check if repair
      // was successful; flag for human review if not.
      const finalCritic = await runCriticStage(nct_id, rawText, parserOutput);
      if (finalCritic.should_repair) needsReview = true;
    }
  }

  // -------------------------------------------------------------------------
  // Audit: verify each predicate's raw_text is verbatim (or a recoverable
  // longest prefix) in the source text.
  //
  // Accept:   exact substring match after normalization
  // Recover:  if the predicate is a lightly paraphrased fragment, recover
  //           the longest matching prefix (≥ MIN_AUDIT_LEN chars)
  // Drop:     anything else — it's a hallucination and is silently discarded
  // -------------------------------------------------------------------------
  const normSource = normalizeForAudit(rawText);
  const accepted: ParserOutput["predicates"] = [];
  for (const p of parserOutput.predicates) {
    const predNorm = normalizeForAudit(p.raw_text);
    if (normSource.includes(predNorm)) {
      accepted.push(p);
      continue;
    }
    const recovered = findLongestMatchingSubstring(p.raw_text, normSource, MIN_AUDIT_LEN);
    if (recovered) {
      accepted.push({ ...p, raw_text: recovered });
    }
    // else: drop — audit-hallucination, no suffix in source
  }

  // -------------------------------------------------------------------------
  // Stage 4: ambiguity router
  //
  // Runs only for predicates where structured_form is null (too vague to
  // structure). Each predicate is classified independently; up to 10 run in
  // parallel to keep latency manageable without flooding the API.
  //
  // Errors per-predicate are caught and silently treated as "no classification"
  // (ambiguity_type=null, doctor_question=null) so one bad predicate doesn't
  // abort the whole trial.
  // -------------------------------------------------------------------------
  const classifications = await parallelMap(accepted, 10, async (p) => {
    if (p.structured_form !== null) return null;
    try {
      return await runAmbiguityStage(nct_id, rawText, p);
    } catch {
      return null;
    }
  });

  // -------------------------------------------------------------------------
  // Build final Predicate[] attaching nct_id and ambiguity fields
  // -------------------------------------------------------------------------
  const predicates: Predicate[] = accepted.map((p, idx) => {
    const c = classifications[idx];
    const isValid = c !== null && !(c instanceof Error);
    return {
      nct_id,
      type: p.type,
      polarity: p.polarity,
      raw_text: p.raw_text,
      structured_form: p.structured_form,
      plain_language: p.plain_language,
      confidence: p.confidence,
      ambiguity_type: isValid ? c.ambiguity_type : null,
      doctor_question: isValid ? c.doctor_question : null,
    };
  });

  // -------------------------------------------------------------------------
  // Persist: delete-then-insert in a single transaction so partial failures
  // never leave the DB in a mixed state, then record the parse in parsed_trials.
  // -------------------------------------------------------------------------
  const db = getDb();
  const tx = db.transaction(() => {
    deletePredicatesForTrial(nct_id);
    for (const p of predicates) insertPredicate(p);
    markParsed(nct_id, PARSER_VERSION, needsReview);
  });
  tx();

  return { predicates, needs_review: needsReview, parser_version: PARSER_VERSION };
}
