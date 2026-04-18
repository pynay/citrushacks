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
