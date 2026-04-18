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

async function parallelMap<T, U>(items: T[], concurrency: number, worker: (t: T) => Promise<U>): Promise<Array<U | Error>> {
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

/**
 * For each predicate, classify MEETS / DOESNT_MEET / UNKNOWN.
 * Structured predicates that can be resolved by resolveStructuredPredicate use TS.
 * Everything else falls back to an LLM call (parallel 10).
 * Hard-exclusion violation = any EXCLUSION predicate the patient MEETS.
 */
export async function classifyTrial(
  nct_id: string,
  profile: PatientProfile,
  predicates: Predicate[],
): Promise<TrialMatch> {
  const results = await parallelMap(predicates, 10, async (p): Promise<ClassifiedPredicate> => {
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

  for (const r of results) {
    if (r instanceof Error) continue;
    if (r.classification === "MEETS") meets.push(r);
    else if (r.classification === "DOESNT_MEET") doesnt_meet.push(r);
    else unknown.push(r);
    if (r.predicate.polarity === "EXCLUSION" && r.classification === "MEETS") {
      hard_exclusion_violated = true;
    }
  }

  return { nct_id, meets, doesnt_meet, unknown, hard_exclusion_violated };
}
