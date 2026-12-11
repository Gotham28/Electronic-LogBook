// ── Types for the /progress response ──────────────────────────────────────────

export type ProgressCaseCategory = {
  value: string | null;
  verified: number;
  pending: number;
};

export type ProgressProcedure = {
  group: string;
  name: string;
  verified: number;
  pending: number;
  byCompetency: { level: string; verified: number; pending: number }[];
};

export type ProgressAcademic = {
  value: string;
  verified: number;
  pending: number;
};

export type ProgressClinicalWork = {
  value: string;
  verified: number;
  pending: number;
};

export type MenteeProgress = {
  caseCategories: ProgressCaseCategory[];
  procedures: ProgressProcedure[];
  academics: ProgressAcademic[];
  clinicalWorks?: ProgressClinicalWork[];
};

// ── Click-through filter state ─────────────────────────────────────────────────

export type LogFilter =
  | { tab: "case-logs"; category: string | null; label: string }
  | { tab: "proc-logs"; group: string; name: string; label: string }
  | { tab: "acad-logs"; activityType: string; label: string }
  | { tab: "clinical-works"; category: string; label: string }
  | null;

export const PROFESSOR_REVIEW_FLAG_LABELS: Record<string, string> = {
  missing_required_fields: "A required field is empty",
  outside_posting_dates: "Date is outside verified posting dates",
  duplicate_uhid_date: "Another pending log has the same patient ID and date",
};

export type DeptProcedure = { id: number; name: string; group: string; required: number };
export type CatalogItem = { id: number; name: string; value: string; required: number; period: "total" | "month" };
