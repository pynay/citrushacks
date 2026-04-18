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

const RATE_LIMIT_MS = 6500; // ~10 RPM floor for gemini-2.5-flash free tier

type Status = "ok" | "skipped-no-elig" | "validation-failed" | "audit-failed" | "api-failed";

// Normalize both eligibility text and predicted raw_text for audit comparison.
// Handles:
//  - ClinicalTrials.gov markdown-style escapes (\>, \[, \*)
//  - Curly vs. straight quotes
//  - Whitespace collapsing across line breaks and indentation
function normalizeForAudit(s: string): string {
  return s
    .replace(/\\([<>\[\]()*_`])/g, "$1")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

// Try to recover a verbatim raw_text when the parser lightly edited the predicted one.
// Returns the longest prefix of predicted raw_text (length >= MIN_AUDIT_LEN) that appears
// verbatim in the normalized eligibility text. null if no substantial prefix matches.
const MIN_AUDIT_LEN = 30;
function findLongestMatchingPrefix(predicted: string, sourceNorm: string): string | null {
  const pred = normalizeForAudit(predicted);
  let lo = MIN_AUDIT_LEN;
  let hi = pred.length;
  let best: string | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = pred.slice(0, mid);
    if (sourceNorm.includes(candidate)) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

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
): Promise<{ predicates: number; status: Status }> {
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

  const normalizedElig = normalizeForAudit(trial.raw_eligibility);
  const accepted: typeof validated.data.predicates = [];
  let repaired = 0;
  let dropped = 0;
  for (const p of validated.data.predicates) {
    const predNorm = normalizeForAudit(p.raw_text);
    if (normalizedElig.includes(predNorm)) {
      accepted.push(p);
      continue;
    }
    // fuzzy fallback: longest verbatim prefix
    const recovered = findLongestMatchingPrefix(p.raw_text, normalizedElig);
    if (recovered && recovered.length >= MIN_AUDIT_LEN) {
      accepted.push({ ...p, raw_text: recovered });
      repaired += 1;
      appendFileSync(
        "logs/parse-errors.jsonl",
        JSON.stringify({
          timestamp: new Date().toISOString(),
          nct_id,
          reason: "audit-repaired",
          predicted: p.raw_text,
          used: recovered,
        }) + "\n",
      );
      continue;
    }
    dropped += 1;
    appendFileSync(
      "logs/parse-errors.jsonl",
      JSON.stringify({
        timestamp: new Date().toISOString(),
        nct_id,
        reason: "audit-dropped",
        offending_raw_text: p.raw_text,
      }) + "\n",
    );
  }

  if (dry) {
    console.log(`\n=== ${nct_id} → ${accepted.length} predicates (repaired ${repaired}, dropped ${dropped}) ===`);
    console.log(JSON.stringify({ predicates: accepted }, null, 2));
    return { predicates: accepted.length, status: "ok" };
  }

  const db = getDb();
  const tx = db.transaction(() => {
    for (const p of accepted) {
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

  return { predicates: accepted.length, status: "ok" };
}

async function main() {
  const { limit, trials: trialIds, dry } = parseArgs();
  getDb();

  const pending = trialIds ?? getTrialsWithoutPredicates().slice(0, limit ?? Infinity);
  console.log(`[parse] ${pending.length} trials to process${dry ? " (dry-run)" : ""}`);

  let totalPredicates = 0;
  const counts: Record<Status, number> = {
    ok: 0,
    "skipped-no-elig": 0,
    "validation-failed": 0,
    "audit-failed": 0,
    "api-failed": 0,
  };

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
