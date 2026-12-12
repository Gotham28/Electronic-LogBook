import { z } from "zod";
import {
  additionalDiagnosisSchema,
  normalizePsychiatryOther,
  psychiatryAdditionalDiagnosisLimit,
  psychiatryChipArraySchema,
  psychiatryDiagnosisSelectionSchema,
  psychiatryDiagnosisTextLimit,
  psychiatryOtherPrefix,
  psychiatryOtherTextLimit,
  PSYCHIATRY_UNITS,
  resolvePsychiatryDiagnosis,
  SHORT_CASE_ACTIVITIES,
  SHORT_CASE_REFERRALS,
  SHORT_CASE_TAGS,
  validatePsychiatryChipList,
} from "./psychiatry-short-cases.js";

export const PSYCHIATRY_BASE = "/psychiatry";
export const PSYCHIATRY_ICUS = ["GICU", "MICU", "PICU", "NSICU", "Burns ICU", "TICU", "SICU", "Cardiac ICU"] as const;
export const PSYCHIATRY_PROCEDURE_ROLES = ["Observed", "Assisted", "Performed under supervision", "Performed independently"] as const;
export { PSYCHIATRY_UNITS } from "./psychiatry-short-cases.js";
export const PSYCHIATRY_OPD_LOCATIONS = [
  "OPD",
  "IP care (ward)",
  "DRP OPD",
  "Community outreach",
  "Neurology",
  "Child and adolescent clinic",
  "De-addiction clinic",
  "Geriatric clinic",
] as const;

export function normalizePsychiatryOpdLocation(value: string): string | undefined {
  const trimmed = value.trim();
  if ((PSYCHIATRY_OPD_LOCATIONS as readonly string[]).includes(trimmed)) return trimmed;
  return normalizePsychiatryOther(trimmed);
}

export const psychiatryNavigation = [
  { label: "Clinical", links: [
    ["home", "Home"], ["opd", "OPD log"], ["ward", "Ward log", true], ["short-cases", "Short cases"],
    ["long", "Long cases", true], ["cl", "Consultation liaison", true], ["emer", "Psychiatric emergencies", true],
    ["psy", "Clinical psychology", true], ["comm", "Community outreach", true], ["proc", "Procedures"],
  ] },
  { label: "Academics", links: [
    ["a_cp", "Case presentations"], ["a_sem", "Lecture / Seminar"],
    ["a_jc", "Journal clubs"], ["a_ug", "UG teaching"], ["a_intern", "Intern training", true], ["a_cme", "CME & conferences"],
  ] },
  { label: "Research & records", links: [
    ["thesis", "Thesis"], ["research", "Other research", true], ["ach", "Achievements", true], ["postings", "Postings"],
    ["rem", "Remarks", true], ["summary", "Summary & print", true],
  ] },
] as const;

type FieldKind = "text" | "textarea" | "date" | "month" | "number" | "select" | "radio" | "faculty" | "attendees" | "chips" | "diagnosis";
export type PsychiatryField = { key: string; label: string; kind: FieldKind; choices?: readonly string[]; optional?: boolean; legacyOptional?: boolean; maxLength?: number; visibleWhen?: { key: string; values: readonly string[] } };
export type PsychiatryPage = {
  title: string; add: string; fields: PsychiatryField[]; columns: Array<[string, string]>;
  monthly?: "counts" | "tally" | "referrals" | "signoff"; shared?: boolean; draft?: boolean; review?: boolean;
  reviewer?: "hod"; rowDetails?: boolean; unitChief?: boolean; noComment?: boolean;
};

const field = (key: string, label: string, kind: FieldKind = "text", options?: Pick<PsychiatryField, "choices" | "optional" | "legacyOptional" | "maxLength" | "visibleWhen">): PsychiatryField => ({ key, label, kind, ...options });
export const longCaseAdditionalDiagnosisFields = Array.from({ length: psychiatryAdditionalDiagnosisLimit }, (_, index) =>
  field(`additionalDiagnosis${index + 1}`, `Additional psychiatric diagnosis ${index + 1}`, "diagnosis", { optional: true }));
const date = field("date", "Date", "date");
const month = field("month", "Month", "month");
const unit = field("unit", "Unit", "select", { choices: PSYCHIATRY_UNITS });
const topic = field("topic", "Topic");
const consultant = field("reviewerId", "Consultant", "faculty");
const chair = field("reviewerId", "Chair / moderator (verifies)", "faculty");
const attendees = field("attendees", "Attended by", "attendees", { optional: true });
const facultyAttendees = field("facultyAttendees", "Faculty who attended", "attendees", { optional: true });
const pgAttendees = field("attendees", "Residents who attended (PGs)", "attendees", { optional: true });
const coPresenters = field("coPresenters", "Co-presented with (PGs)", "attendees", { optional: true });
const facultyCoPresenters = field("facultyCoPresenters", "Co-presented with (faculty)", "attendees", { optional: true });
const cmeCoPresenterVisibility = { key: "role", values: ["Paper presented", "Poster presented"] } as const;
const points = field("discussion", "Discussion points", "textarea", { optional: true });
const sessionColumns: Array<[string, string]> = [["date", "Date"], ["topic", "Topic"], ["reviewerName", "Chair"], ["attendeeCount", "Attended"], ["role", "My role"], ["status", "Status"]];
const casePresentationColumns: Array<[string, string]> = sessionColumns.map(([key, label]) => key === "topic" ? [key, "Diagnosis"] : [key, label]);
const internColumns: Array<[string, string]> = sessionColumns.map(([key, label]) => key === "reviewerName" ? [key, "Reviewer"] : [key, label]);

// Faculty and HOD rate some verified entries. "met" is the default choice. Entries verified before
// ratings existed keep a null rating and show none.
export const PSYCHIATRY_REVIEW_RATINGS = ["below", "met", "exceeds"] as const;
export type PsychiatryReviewRating = typeof PSYCHIATRY_REVIEW_RATINGS[number];
export const psychiatryReviewRatingSchema = z.enum(PSYCHIATRY_REVIEW_RATINGS);
export const PSYCHIATRY_REVIEW_RATING_LABELS: Record<PsychiatryReviewRating, string> = {
  below: "Below expectations", met: "Met expectations", exceeds: "Exceeds expectations",
};
export const PSYCHIATRY_REVIEW_REMARK_REQUIRED_ERROR = "Please add a remark so the resident knows what to improve.";
export const PSYCHIATRY_SESSION_TYPES = ["Seminar", "Lecture"] as const;
const ratedSections = new Set(["a_cp", "a_sem", "a_jc", "emer", "long", "a_ug"]);

/** A seminar entry saved before the Type choice existed counts as a Seminar. */
export function psychiatrySessionType(values: Record<string, unknown> | null | undefined): typeof PSYCHIATRY_SESSION_TYPES[number] {
  return values?.sessionType === "Lecture" ? "Lecture" : "Seminar";
}

/** Whether verifying this workspace entry takes a rating. Lectures get a remark but no rating. */
export function psychiatryEntryTakesRating(section: string, values?: Record<string, unknown> | null) {
  if (!ratedSections.has(section)) return false;
  return section !== "a_sem" || psychiatrySessionType(values) === "Seminar";
}

/** The rating and remark rules shared by every verification screen and by the API. */
export function psychiatryReviewIssue(input: { status: "verified" | "rejected"; rating?: PsychiatryReviewRating | null; remark?: string | null; takesRating: boolean }) {
  if (input.status !== "verified") return undefined;
  if (!input.takesRating) return input.rating ? "This entry does not take a rating." : undefined;
  if (!input.rating) return "Choose a rating before verifying.";
  if (input.rating === "below" && !input.remark?.trim()) return PSYCHIATRY_REVIEW_REMARK_REQUIRED_ERROR;
  return undefined;
}

function monthly(title: string, add: string, mode: "counts" | "tally" | "referrals", rowDetails = false): PsychiatryPage {
  const modeColumns: Array<[string, string]> = mode === "counts"
    ? [["visit", "Fresh / Review"], ["location", "Location"], ["tags", "Tags"]]
    : mode === "tally"
      ? [["tags", "Tags"]]
      : [["department", "Department"]];
  const detailColumns: Array<[string, string]> = rowDetails && mode === "referrals"
    ? [["tags", "Tags"], ["activities", "What you did"], ["outcome", "Management / learning outcome"]]
    : [];
  return {
    title, add,
    fields: mode === "referrals" ? [month, consultant] : [month, unit, consultant],
    monthly: mode, review: true,
    ...(mode !== "referrals" ? { unitChief: true } : {}),
    ...(rowDetails ? { rowDetails: true } : {}),
    // OPD and Ward logs no longer show a medical diagnosis; stored values are kept, just not shown.
    columns: [["diagnosis", "Psychiatric diagnosis"], ...(mode === "referrals" ? [["medical", "Medical diagnosis"] as [string, string]] : []), ["count", "No."], ...modeColumns, ...detailColumns],
  };
}

export const psychiatryPages: Record<string, PsychiatryPage> = {
  opd: monthly("OPD log", "Add OPD month", "counts"),
  ward: monthly("Ward log", "Add ward month", "tally"),
  long: { title: "Long cases", add: "Add long case", draft: true, review: true, unitChief: true, fields: [
    field("age", "Age", "number"), field("sex", "Sex", "select", { choices: ["Male", "Female", "Other"] }),
    field("month", "Month and year of admission", "month"),
    field("diagnosis", "Psychiatric diagnosis", "diagnosis"), ...longCaseAdditionalDiagnosisFields,
    field("medicalDiagnosis", "Medical diagnosis", "text", { optional: true, maxLength: psychiatryDiagnosisTextLimit }),
    field("tags", "Tags", "chips", { choices: SHORT_CASE_TAGS, optional: true }),
    field("history", "Brief history and key MSE findings", "textarea", { optional: true }),
    field("activities", "What you did", "chips", { choices: SHORT_CASE_ACTIVITIES, optional: true }),
    field("scales", "Scales/test administered", "text", { optional: true }), field("outcome", "Management / learning outcome", "textarea", { optional: true }),
    field("unit", "Unit", "select", { choices: PSYCHIATRY_UNITS }), consultant,
  ], columns: [["period", "Dates / month"], ["diagnosis", "Diagnosis"], ["tags", "Tags"], ["scales", "Scales/test administered"], ["unit", "Unit"], ["status", "Status"]] },
  cl: monthly("Consultation liaison", "Add C-L month", "referrals", true),
  emer: monthly("Psychiatric emergencies", "Add emergencies month", "referrals", true),
  "psy-intervention": { title: "Interventions", add: "Add intervention", fields: [month, field("name", "Name of intervention"), field("role", "Your role", "radio", { choices: ["Observed", "Performed"] })], columns: [["period", "Month"], ["name", "Name of intervention"], ["role", "Observed / Performed"]] },
  "psy-assessment": { title: "Assessments", add: "Add assessment", fields: [month, field("name", "Name of assessment"), field("role", "Your role", "radio", { choices: ["Observed", "Performed"] })], columns: [["period", "Month"], ["name", "Name of assessment"], ["role", "Observed / Performed"]] },
  "psy-month": { title: "Clinical psychology monthly sign-off", add: "Submit month for sign-off", fields: [month, { ...consultant, label: "Verifier (faculty)" }], monthly: "signoff", review: true, columns: [["period", "Month"], ["reviewerName", "Verifier"], ["status", "Status"]] },
  comm: { title: "Community outreach programmes", add: "Add outreach programme", fields: [date, field("activity", "Activity"), field("location", "Location"), { ...attendees, label: "Attended by (PGs)" }], columns: [["date", "Date"], ["activity", "Activity"], ["location", "Location"], ["attendeeNames", "Attended by"]] },
  proc: { title: "Procedures", add: "Add procedure", fields: [field("name", "Procedure"), month, field("role", "Your role", "radio", { choices: PSYCHIATRY_PROCEDURE_ROLES, legacyOptional: true })], columns: [["name", "Procedure"], ["month", "Month"], ["role", "Role"]] },
  a_cp: { title: "Case presentations", add: "Add session", fields: [date, field("diagnosis", "Diagnosis", "diagnosis"), ...longCaseAdditionalDiagnosisFields, coPresenters, facultyCoPresenters, chair, facultyAttendees, pgAttendees, points], columns: casePresentationColumns, shared: true, review: true },
  a_sem: { title: "Lecture / Seminar", add: "Add session", fields: [date, field("sessionType", "Type", "radio", { choices: PSYCHIATRY_SESSION_TYPES, optional: true }), topic, coPresenters, facultyCoPresenters, chair, facultyAttendees, pgAttendees, points],
    columns: [["date", "Date"], ["sessionType", "Type"], ...sessionColumns.slice(1)], shared: true, review: true },
  a_jc: { title: "Journal clubs", add: "Add session", fields: [date, field("topic", "Article title"), field("journal", "Journal and year"), coPresenters, facultyCoPresenters, chair, facultyAttendees, pgAttendees, points], columns: sessionColumns, shared: true, review: true },
  a_ug: { title: "UG teaching", add: "Add UG class", fields: [date, topic, coPresenters, facultyCoPresenters, { ...chair, label: "Consultant / moderator (verifies)" }, facultyAttendees, pgAttendees, { ...points, label: "Comments" }], columns: sessionColumns, shared: true, review: true },
  a_intern: { title: "Intern training", add: "Add session", fields: [date, topic, facultyAttendees, pgAttendees], columns: internColumns, shared: true, review: true, reviewer: "hod" },
  a_cme: { title: "CME & conferences", add: "Add CME / conference", fields: [date, field("role", "Your role", "select", { choices: ["Attended", "Paper presented", "Poster presented"] }), field("topic", "Name and venue"), { ...coPresenters, visibleWhen: cmeCoPresenterVisibility }, { ...facultyCoPresenters, visibleWhen: cmeCoPresenterVisibility }, attendees], columns: sessionColumns.filter(([key]) => key !== "reviewerName"), shared: true },
  thesis: { title: "Thesis", add: "Add thesis discussion", fields: [date, { ...consultant, label: "Discussed with" }, field("discussion", "What was discussed", "textarea"), field("nextStep", "Next step")], columns: [["date", "Date"], ["reviewerName", "With"], ["discussion", "Discussed"], ["nextStep", "Next step"]] },
  research: { title: "Other research projects", add: "Add research project", fields: [field("topic", "Project title"), field("role", "Your role", "select", { choices: ["Principal investigator", "Co-investigator"] }), field("projectStatus", "Status")], columns: [["topic", "Project"], ["role", "Role"], ["projectStatus", "Status"]] },
  ach: { title: "Other achievements", add: "Add achievement", fields: [field("name", "Achievement"), date], columns: [["date", "Date"], ["name", "Achievement"]] },
  rem: { title: "Remarks", add: "Add remark", fields: [date, field("remark", "Remark", "textarea")], columns: [["date", "Date"], ["remark", "Remark"]] },
};

export type PsychiatryValue = string | string[];
export type PsychiatryValues = Record<string, PsychiatryValue>;
export const psychiatryValuesSchema = z.record(z.string(), z.union([z.string().trim().max(4000), z.array(z.string().trim().max(160)).max(50)]));
const diagnosisRow = z.object({
  diagnosisCode: psychiatryDiagnosisSelectionSchema,
  additionalDiagnosisCodes: additionalDiagnosisSchema.optional(),
  medical: z.string().trim().max(500), count: z.number().int().min(1).max(50),
  visit: z.enum(["Fresh", "Review"]).optional(),
  location: z.string().trim().max(psychiatryOtherPrefix.length + psychiatryOtherTextLimit).optional(),
  tags: psychiatryChipArraySchema(SHORT_CASE_TAGS).default([]),
  activities: psychiatryChipArraySchema(SHORT_CASE_ACTIVITIES).optional(),
  outcome: z.string().trim().max(1000).optional(),
  department: z.enum(SHORT_CASE_REFERRALS), icu: z.union([z.enum(PSYCHIATRY_ICUS), z.literal("")]),
}).strict();
export type PsychiatryDiagnosisRow = z.infer<typeof diagnosisRow>;
export const psychiatryEntrySchema = z.object({ values: psychiatryValuesSchema, rows: z.array(diagnosisRow).max(50).default([]), draft: z.boolean().default(false) }).strict();
export const psychiatryUnitChiefSchema = z.object({
  unit: z.enum(PSYCHIATRY_UNITS),
  userId: z.number().int().positive(),
}).strict();

export function psychiatryFieldVisible(field: PsychiatryField, values: Record<string, unknown>) {
  if (!field.visibleWhen) return true;
  const current = values[field.visibleWhen.key];
  return typeof current === "string" && field.visibleWhen.values.includes(current);
}

export function psychiatryPresentedByMe(entry: { section: string; own?: boolean; coPresenter?: boolean; values: Record<string, unknown> }) {
  if (!entry.own && !entry.coPresenter) return false;
  if (["a_cp", "a_sem", "a_jc", "a_ug"].includes(entry.section)) return true;
  if (entry.section !== "a_cme") return false;
  const role = entry.values.role;
  // A co-presenter's summary row omits the role; co-presenters can only be saved on paper or poster entries.
  if (role === undefined) return Boolean(entry.coPresenter);
  return role === "Paper presented" || role === "Poster presented";
}

export function psychiatrySessionTitle(values: Record<string, unknown> | null | undefined): string | undefined {
  if (!values) return undefined;
  const diagnosis = values.diagnosis;
  if (diagnosis && typeof diagnosis === "object" && !Array.isArray(diagnosis) && "title" in diagnosis && typeof diagnosis.title === "string" && diagnosis.title) {
    return diagnosis.title;
  }
  if (typeof diagnosis === "string" && diagnosis) {
    return resolvePsychiatryDiagnosis(diagnosis)?.title;
  }
  return typeof values.topic === "string" && values.topic ? values.topic : undefined;
}

function calendarDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function validatePsychiatryEntry(
  page: PsychiatryPage,
  input: z.infer<typeof psychiatryEntrySchema>,
  options?: { allowLegacyOptional?: boolean; existingValues?: Record<string, unknown> },
) {
  if (input.draft && !page.draft) return "This section does not support drafts.";
  const expectsRows = Boolean(page.monthly) && page.monthly !== "signoff";
  if (expectsRows ? input.rows.length === 0 : input.rows.length > 0) return "Check the diagnosis rows for this entry.";
  if (input.rows.some((row) => row.location !== undefined && row.location !== "" && !normalizePsychiatryOpdLocation(row.location))) return "Select a valid location.";
  if (!page.rowDetails && input.rows.some((row) => (row.activities?.length ?? 0) > 0 || Boolean(row.outcome))) return "Row details are not supported for this section.";
  if (page.monthly === "counts" && input.rows.some((row) => !row.visit)) return "Select Fresh or Review for each OPD row.";
  if (page.monthly === "referrals" && input.rows.some((row) => row.department === "ICU" && !row.icu)) return "Select the ICU for each ICU referral.";
  if (Object.keys(input.values).some((key) => !page.fields.some((item) => item.key === key))) return "Unexpected field for this section.";
  for (const item of page.fields) {
    if (!psychiatryFieldVisible(item, input.values)) continue;
    const value = input.values[item.key];
    if (value === undefined || value === "") {
      const legacySkipped = item.legacyOptional && (
        options?.allowLegacyOptional ||
        (options?.existingValues !== undefined && options.existingValues[item.key] === undefined)
      );
      if (!item.optional && !legacySkipped && !input.draft) return `${item.label} is required.`;
      continue;
    }
    if (item.kind === "attendees" || item.kind === "chips") {
      if (!Array.isArray(value) || new Set(value).size !== value.length || (
        item.kind === "attendees"
          ? value.some((choice) => !/^[1-9]\d{0,9}$/.test(choice))
          : !validatePsychiatryChipList(value, item.choices ?? [])
      )) return `Check ${item.label.toLowerCase()}.`;
    } else if (typeof value !== "string" || (item.maxLength !== undefined && value.length > item.maxLength) ||
      (item.kind === "date" && !calendarDate(value)) || (item.kind === "month" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) ||
      (item.kind === "number" && !/^\d{1,3}$/.test(value)) || ((item.kind === "select" || item.kind === "radio") && !item.choices?.includes(value)) ||
      (item.kind === "faculty" && !/^[1-9]\d{0,9}$/.test(value)) || (item.kind === "diagnosis" && !resolvePsychiatryDiagnosis(value))) return `Check ${item.label.toLowerCase()}.`;
  }
  return undefined;
}
