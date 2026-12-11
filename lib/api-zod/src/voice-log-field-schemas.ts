/**
 * Server-owned field definitions for Mochi write.
 *
 * The client sends only a `logType`; the API builds its prompt and output schema from this
 * file plus the department's own catalog. Keys equal each page's form-state keys. Faculty ids,
 * files and URLs are deliberately absent: they are never AI-filled.
 */
import { voiceLogGenderSchema, voiceLogSettingSchema, type VoiceLogType } from "./voice-log.js";

/** Department catalog kinds a field may take its choices from. */
export type VoiceLogCatalogKind =
  | "academic"
  | "case_category"
  | "clinical_work_category"
  | "clinical_work_subtype"
  | "competency_level"
  | "conference_level"
  | "organ_system_option"
  | "posting";

export interface VoiceLogFieldDefinition {
  key: string;
  label: string;
  kind: "text" | "textarea" | "date" | "month" | "number" | "select" | "radio" | "chips";
  choices?: readonly string[];
  choicesFrom?: VoiceLogCatalogKind;
  optional?: boolean;
  maxLength?: number;
  aiFillable: boolean;
}

export interface VoiceLogFieldSchema {
  readonly fields: readonly VoiceLogFieldDefinition[];
}

const field = (
  key: string,
  label: string,
  kind: VoiceLogFieldDefinition["kind"],
  extra: Partial<Omit<VoiceLogFieldDefinition, "key" | "label" | "kind">> = {},
): VoiceLogFieldDefinition => ({ key, label, kind, aiFillable: true, ...extra });

export const VOICE_LOG_FIELD_SCHEMAS: Readonly<Record<VoiceLogType, VoiceLogFieldSchema>> = {
  // Case and procedure describe today's keys for the log-type registry only.
  case: {
    fields: [
      field("date", "Date", "date"),
      field("patientUhid", "UHID", "text", { optional: true }),
      field("age", "Age", "text"),
      field("gender", "Gender", "select", { choices: voiceLogGenderSchema.options }),
      field("category", "Case category", "select", { choicesFrom: "case_category" }),
      field("sampleProcessing", "Sample processing", "textarea", { optional: true }),
      field("medicalSummary", "Medical summary", "textarea", { optional: true }),
      field("chiefComplaints", "Chief complaints", "textarea", { optional: true }),
      field("history", "Relevant history", "textarea", { optional: true }),
      field("examination", "Clinical examination", "textarea", { optional: true }),
      field("investigations", "Investigations", "textarea", { optional: true }),
      field("diagnosis", "Diagnosis", "text"),
      field("differentialDiagnosis", "Differential diagnosis", "text", { optional: true }),
      field("management", "Management and interventions", "textarea", { optional: true }),
      field("outcome", "Outcome / follow-up", "textarea", { optional: true }),
      field("learningPoints", "Learning points", "textarea", { optional: true }),
    ],
  },
  procedure: {
    fields: [
      field("date", "Date", "date"),
      field("group", "Procedure group", "select", { optional: true }),
      field("procedureName", "Procedure", "select"),
      field("patientUhid", "UHID", "text", { optional: true }),
      field("diagnosis", "Diagnosis", "text", { optional: true }),
      field("sex", "Sex", "select", { choices: voiceLogGenderSchema.options, optional: true }),
      field("age", "Age", "text", { optional: true }),
      field("setting", "Setting", "select", { choices: voiceLogSettingSchema.options, optional: true }),
      field("experience", "Competency level", "select", { choicesFrom: "competency_level", optional: true }),
    ],
  },
  academic: {
    fields: [
      field("date", "Date", "date"),
      field("type", "Activity category", "select", { choicesFrom: "academic" }),
      field("presentationType", "Presentation format", "text", { optional: true, maxLength: 160 }),
      field("topic", "Topic", "text", { maxLength: 4000 }),
      field("description", "Description", "textarea", { optional: true, maxLength: 2000 }),
    ],
  },
  "clinical-work": {
    fields: [
      field("date", "Date", "date"),
      field("category", "Category", "select", { choicesFrom: "clinical_work_category" }),
      field("subType", "Sub-type", "select", { choicesFrom: "clinical_work_subtype", optional: true }),
      field("patientAge", "Age", "text", { maxLength: 160 }),
      field("patientSex", "Sex", "select", { choices: ["male", "female", "other"] }),
      field("caseNumber", "Case number", "text", { maxLength: 160 }),
      field("organSystem", "Organ system", "select", { choicesFrom: "organ_system_option", optional: true }),
      field("clinicalFindings", "Clinical findings", "textarea", { optional: true, maxLength: 5000 }),
      field("competency", "Competency level", "select", { choicesFrom: "competency_level", optional: true }),
    ],
  },
  conference: {
    fields: [
      field("date", "Date", "date"),
      field("conferenceName", "Workshop / Conference / CME name", "text", { maxLength: 160 }),
      field("conferenceType", "Workshop / Conference / CME", "select", { choices: ["conference", "cme", "workshop"] }),
      field("level", "Level", "select", { choicesFrom: "conference_level", optional: true }),
      field("category", "Category", "text", { optional: true, maxLength: 160 }),
      field("role", "Role", "select", { choices: ["attended", "presented"] }),
      field("location", "Location", "text", { optional: true, maxLength: 160 }),
    ],
  },
  posting: {
    fields: [
      field("ward", "Posting", "select", { choicesFrom: "posting", maxLength: 160 }),
      field("startDate", "Start date", "date"),
      field("endDate", "End date", "date"),
    ],
  },
  thesis: {
    fields: [
      field("thesisTitle", "Topic", "text", { maxLength: 4000 }),
      field("protocolSubmissionDate", "Protocol submission", "date", { optional: true }),
      field("iecClearanceDate", "IEC clearance", "date", { optional: true }),
      field("dataCollectionStartDate", "Data collection start", "date", { optional: true }),
      field("dataCollectionEndDate", "Data collection end", "date", { optional: true }),
      field("submissionDate", "Thesis submission", "date", { optional: true }),
    ],
  },
  certification: {
    fields: [
      field("title", "Certificate", "text", { maxLength: 160 }),
      field("provider", "Issuing body", "text", { maxLength: 160 }),
      field("issueDate", "Date issued", "date"),
      field("expiryDate", "Expiry date", "date"),
    ],
  },
  award: {
    fields: [
      field("date", "Date", "date"),
      field("description", "Description", "text", { maxLength: 2000 }),
    ],
  },
};

/** The AI-fillable field keys of one log type. */
export function voiceLogAiFillableKeys(logType: VoiceLogType): string[] {
  return VOICE_LOG_FIELD_SCHEMAS[logType].fields.filter((item) => item.aiFillable).map((item) => item.key);
}

const ACTION_ALIASES: Readonly<Record<string, VoiceLogType>> = {
  "milestone-thesis": "thesis",
  "milestone-certification": "certification",
};

/** The field schema for a log-type registry action id, or null when the id is unknown. */
export function voiceLogFieldSchemaFor(actionId: string): VoiceLogFieldSchema | null {
  const logType = Object.prototype.hasOwnProperty.call(ACTION_ALIASES, actionId) ? ACTION_ALIASES[actionId] : actionId;
  return Object.prototype.hasOwnProperty.call(VOICE_LOG_FIELD_SCHEMAS, logType)
    ? VOICE_LOG_FIELD_SCHEMAS[logType as VoiceLogType]
    : null;
}
