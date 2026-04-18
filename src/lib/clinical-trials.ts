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
