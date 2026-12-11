import { db, departmentCatalogTable, procedureTypesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { resolveConfigDepartmentId } from "../department-config-source.js";
import { getDepartmentFeatures } from "../department-features.js";
import { resolveProcedureFieldDefinitions, type ProcedureFieldDefinition, type VoiceLogCatalogKind } from "@workspace/api-zod";

const DEFAULT_ABBREVIATIONS = ["UHID", "IP", "OP", "LSCS", "NICU", "OT", "CBC", "ABG", "AST", "KOH"];

/** Catalog kinds that only the generic (schema-driven) log types read. */
const GENERIC_CATALOG_KINDS: VoiceLogCatalogKind[] = [
  "academic",
  "posting",
  "conference_level",
  "clinical_work_category",
  "clinical_work_subtype",
  "organ_system_option",
];

/** Case-insensitive dedupe, joined up to roughly 600 characters. */
function buildGlossary(terms: Iterable<string>): string {
  const seenUpper = new Set<string>();
  let glossary = "";
  for (const term of terms) {
    const trimmed = term.trim();
    if (!trimmed) continue;
    const upper = trimmed.toUpperCase();
    if (seenUpper.has(upper)) continue;
    seenUpper.add(upper);
    const candidate = glossary ? `${glossary}, ${trimmed}` : trimmed;
    if (candidate.length > 600) break;
    glossary = candidate;
  }
  return glossary;
}

export interface DepartmentCaseContext {
  caseCategories: Array<{ value: string; name: string }>;
  medicalSummaryCaseFields: boolean;
  microbiologyCaseFields: boolean;
  hideUhid: boolean;
}

export interface DepartmentProcedureContext {
  freeTextProcedures: boolean;
  freeTextProcedureGroups: boolean;
  dynamicProcedureFields: boolean;
  procedureFields: ProcedureFieldDefinition[];
  procedures: Array<{ group: string; name: string; requiredLogFields: string[] }>;
  competencyLevels: Array<{ value: string; name: string }>;
  procedureClinicalDetails: boolean;
  procedureExperience: boolean;
  hideProcedureAge: boolean;
  hideUhid: boolean;
}

export interface VoiceLogDepartmentContext {
  departmentId: number;
  configSourceId: number;
  case: DepartmentCaseContext;
  procedure: DepartmentProcedureContext;
  sttGlossary: string;
  /** Canonical catalog values per kind, for the generic log types. */
  catalogChoices: Partial<Record<VoiceLogCatalogKind, string[]>>;
  /** Display names per kind, so a spoken name resolves to its canonical value. */
  catalogNames: Partial<Record<VoiceLogCatalogKind, Array<{ value: string; name: string }>>>;
  /** Speech glossary for the generic log types; case and procedure keep `sttGlossary`. */
  genericSttGlossary: string;
}

export async function loadVoiceLogDepartmentContext(departmentId: number): Promise<VoiceLogDepartmentContext> {
  const configSourceId = await resolveConfigDepartmentId(departmentId);
  const { features, procedureLogFields } = await getDepartmentFeatures(departmentId);

  const [catalogItems, procedureRows] = await Promise.all([
    db
      .select({
        kind: departmentCatalogTable.kind,
        name: departmentCatalogTable.name,
        value: departmentCatalogTable.value,
      })
      .from(departmentCatalogTable)
      .where(eq(departmentCatalogTable.departmentId, configSourceId)),
    db
      .select({
        group: procedureTypesTable.group,
        name: procedureTypesTable.name,
        requiredLogFields: procedureTypesTable.requiredLogFields,
      })
      .from(procedureTypesTable)
      .where(eq(procedureTypesTable.departmentId, configSourceId)),
  ]);

  const caseCategories = catalogItems
    .filter((item) => item.kind === "case_category")
    .map((item) => ({ value: item.value, name: item.name }));

  const competencyLevels = catalogItems
    .filter((item) => item.kind === "competency_level")
    .map((item) => ({ value: item.value, name: item.name }));

  const dynamicProcedureFields = Boolean(features.dynamicProcedureFields);
  const procedureFields = resolveProcedureFieldDefinitions(procedureLogFields, dynamicProcedureFields);

  const procedures = procedureRows.map((p) => ({
    group: p.group,
    name: p.name,
    requiredLogFields: Array.isArray(p.requiredLogFields) ? p.requiredLogFields : [],
  }));

  const recordDetailsEnabled =
    dynamicProcedureFields ||
    Boolean(features.procedureClinicalDetails) ||
    procedures.some((p) => p.requiredLogFields && p.requiredLogFields.length > 0);

  const caseContext: DepartmentCaseContext = {
    caseCategories,
    medicalSummaryCaseFields: Boolean(features.medicalSummaryCaseFields),
    microbiologyCaseFields: Boolean(features.microbiologyCaseFields),
    hideUhid: Boolean(features.hideUhid),
  };

  const procedureContext: DepartmentProcedureContext = {
    freeTextProcedures: Boolean(features.freeTextProcedures),
    freeTextProcedureGroups: Boolean(features.freeTextProcedures && features.freeTextProcedureGroups),
    dynamicProcedureFields,
    procedureFields,
    procedures,
    competencyLevels,
    procedureClinicalDetails: Boolean(features.procedureClinicalDetails),
    procedureExperience: features.procedureExperience !== false,
    hideProcedureAge: dynamicProcedureFields
      ? !procedureFields.some((f) => f.id === "patientAge")
      : Boolean(features.hideProcedureAge),
    hideUhid: !recordDetailsEnabled,
  };

  // Choices for the generic log types, taken from the same department-scoped rows.
  const catalogChoices: VoiceLogDepartmentContext["catalogChoices"] = {};
  const catalogNames: VoiceLogDepartmentContext["catalogNames"] = {};
  for (const kind of [...GENERIC_CATALOG_KINDS, "competency_level" as const]) {
    const rows = catalogItems.filter((item) => item.kind === kind);
    if (rows.length === 0) continue;
    catalogChoices[kind] = [...new Set(rows.map((item) => item.value))];
    catalogNames[kind] = rows.map((item) => ({ value: item.value, name: item.name }));
  }

  // Build deduplicated sttGlossary (max ~600 chars)
  const terms = new Set<string>();

  for (const abbr of DEFAULT_ABBREVIATIONS) {
    terms.add(abbr);
  }

  for (const cat of caseCategories) {
    if (cat.name) terms.add(cat.name);
    if (cat.value && cat.value !== cat.name) terms.add(cat.value);
  }

  for (const proc of procedures) {
    if (proc.name) terms.add(proc.name);
    if (proc.group) terms.add(proc.group);
  }

  for (const comp of competencyLevels) {
    if (comp.name) terms.add(comp.name);
  }

  // The generic types put their own catalog names ahead of the clinical terms within the same cap.
  const genericNames = GENERIC_CATALOG_KINDS.flatMap((kind) => (catalogNames[kind] ?? []).map((item) => item.name));

  return {
    departmentId,
    configSourceId,
    case: caseContext,
    procedure: procedureContext,
    sttGlossary: buildGlossary(terms),
    catalogChoices,
    catalogNames,
    genericSttGlossary: buildGlossary([...DEFAULT_ABBREVIATIONS, ...genericNames, ...terms]),
  };
}
