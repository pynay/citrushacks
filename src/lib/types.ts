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

export interface VectorSearchResult {
  nct_id: string;
  distance: number;
}
