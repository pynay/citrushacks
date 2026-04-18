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
  if (typeof x === "number" && Number.isFinite(x)) return x;
  if (typeof x === "string") {
    const n = parseFloat(x);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeStage(s: string): string {
  return s.toUpperCase().replace(/\s+/g, "").replace(/^STAGE/, "");
}

/**
 * Attempts to classify a predicate programmatically from structured_form.
 * Returns null if the predicate cannot be resolved this way (caller should
 * fall back to an LLM classifier).
 *
 * Currently handles DEMOGRAPHIC (age), LAB_VALUE, PERFORMANCE_STATUS (ECOG),
 * and STAGE. DIAGNOSIS, COMORBIDITY, PRIOR_TREATMENT, OTHER always return
 * null to force LLM fallback.
 */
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
      const patientStage = normalizeStage(profile.stage);
      const allowed = stages.map(normalizeStage);
      return allowed.some((st) => patientStage === st || patientStage.startsWith(st)) ? "MEETS" : "DOESNT_MEET";
    }
    default:
      return null;
  }
}
