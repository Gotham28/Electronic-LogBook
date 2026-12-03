import type { AcademicLogbookProfile } from "./academic-logbook.js";
import type { LogbookSectionSettingsResponse } from "./logbook-section-settings.js";
import type { LogCustomFieldDefinition } from "./log-custom-fields.js";
import type { ProcedureFieldDefinition } from "./procedure-log-fields.js";

/** Public department configuration only. Never include people, records, or audit data. */
export type DemoDepartmentSnapshot = {
  department: { id: number; name: string; code: string };
  config: {
    requiredCases: number | null;
    requiredProcedures: number | null;
    requiredAcademic: number | null;
    enabledFeatures: Record<string, boolean | string[]>;
    procedureLogFields: ProcedureFieldDefinition[] | null;
    caseLogFields: LogCustomFieldDefinition[] | null;
    academicLogbookProfile: string | null;
  };
  procedures: Array<{ id: number; name: string; group: string; required: number; requiredLogFields: string[] }>;
  catalog: Array<{ id: number; kind: string; name: string; value: string; required: number; period: "total" | "month"; parentValue: string | null }>;
  postingSchedule: Array<{ trainingYear: number; postingValue: string; months: number }>;
  labels: Record<string, string>;
  academicLogbook: AcademicLogbookProfile | null;
  logbookSections: Omit<LogbookSectionSettingsResponse, "readOnly">;
};

export type DemoConfiguration = {
  sourceCollege: { name: string; code: string };
  fetchedAt: string;
  departments: DemoDepartmentSnapshot[];
};
