import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import {
  db, collegesTable, departmentsTable, departmentConfigsTable, departmentCatalogTable,
  departmentPostingScheduleTable, departmentLabelOverridesTable, departmentLogbookSectionsTable, procedureTypesTable,
} from "@workspace/db";
import {
  defaultLogbookCategories, departmentLabelValueSchema, isDepartmentLabelKey, logbookSectionSettingsSchema,
  logCustomFieldDefinitionsSchema, studentNavOrderSchema,
} from "@workspace/api-zod";
import { recomputeCatalogRequirements } from "./department-requirements.js";
import { academicLogbookProfileIds } from "./academic-logbook.js";

const templateKinds = ["posting", "academic", "case_category", "clinical_work_category", "clinical_work_subtype", "competency_level", "organ_system_option"] as const;
const catalogLabel = z.string().trim().min(1).max(160);

// A template lists each section flat: its stable value beside the same settings the HOD edits.
const templateLogbookSectionSchema = z.object({ value: catalogLabel }).passthrough().transform(({ value, ...settings }, ctx) => {
  const definition = logbookSectionSettingsSchema.safeParse(settings);
  if (!definition.success) {
    for (const issue of definition.error.issues) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    return z.NEVER;
  }
  if (!defaultLogbookCategories.some((category) => category.id === definition.data.categoryId)) {
    ctx.addIssue({ code: "custom", path: ["categoryId"], message: "Unknown logbook navigation group" });
    return z.NEVER;
  }
  return { value, definition: definition.data };
});

const scopedLayoutSchema = z.object({
  target: z.object({ college: catalogLabel, name: catalogLabel, code: catalogLabel }).strict(),
  studentNavOrder: studentNavOrderSchema,
  wording: z.record(z.string().refine(isDepartmentLabelKey, "Unknown department label"), departmentLabelValueSchema),
  caseFields: logCustomFieldDefinitionsSchema,
  procedures: z.array(z.object({ group: catalogLabel, name: catalogLabel }).strict())
    .refine((items) => new Set(items.map(({ group, name }) => JSON.stringify([group, name]))).size === items.length,
      "Laboratory activity group and name pairs must be unique"),
  logbookSections: z.array(templateLogbookSectionSchema).max(200)
    .refine((items) => new Set(items.map(({ value }) => value)).size === items.length, "Logbook section values must be unique")
    .optional(),
}).strict();

export const departmentTemplateSchema = z.object({
  features: z.record(z.string(), z.boolean()).default({}),
  academicLogbookProfile: z.string().refine((id) => academicLogbookProfileIds.includes(id), "Unknown academic logbook profile").optional(),
  catalog: z.array(z.object({ kind: z.enum(templateKinds), name: z.string().trim().min(1).max(160), value: z.string().trim().min(1).max(160).optional(),
    required: z.number().int().min(0).max(100000).default(0),
    // For clinical_work_subtype: the value of the parent clinical_work_category
    parentValue: z.string().trim().min(1).max(160).optional() }).strict()).default([]),
  postingSchedule: z.array(z.object({ trainingYear: z.number().int().positive(), posting: z.string().trim().min(1).max(160),
    months: z.number().int().positive() }).strict()).default([]),
  layout: scopedLayoutSchema.optional(),
}).strict().superRefine((template, ctx) => {
  if (template.layout && (template.catalog.some((item) => item.required > 0) || template.postingSchedule.length)) {
    ctx.addIssue({ code: "custom", path: ["layout"], message: "Scoped layouts preserve existing training targets and posting schedules" });
  }
  const postings = new Set(template.catalog.filter((item) => item.kind === "posting").map((item) => item.name));
  template.postingSchedule.forEach((row, index) => {
    if (!postings.has(row.posting)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["postingSchedule", index, "posting"], message: `"${row.posting}" is not a posting in this template` });
    }
  });
  // Validate that subtypes have a parentValue
  template.catalog.forEach((item, index) => {
    if (item.kind === "clinical_work_subtype" && !item.parentValue) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["catalog", index, "parentValue"], message: "clinical_work_subtype must have a parentValue" });
    }
  });
});
export type DepartmentTemplate = z.infer<typeof departmentTemplateSchema>;

export type ApplyTemplateOptions = {
  departmentId: number;
  expectName: string;
  template?: DepartmentTemplate;
  set?: Record<string, boolean>;
  apply: boolean;
};

export type ApplyTemplateResult = {
  departmentName: string;
  collegeName?: string;
  applied: boolean;
  featuresBefore: Record<string, boolean | string[]>;
  featuresAfter: Record<string, boolean | string[]>;
  academicLogbookProfile?: { before: string | null; after: string | null };
  catalogAdded: number;
  catalogAlreadyPresent: number;
  scheduleRowsWritten: number;
  layoutAdded?: { caseFields: number; wording: number; procedures: number; logbookSections: number };
};

class DryRun extends Error {}

// Adds what is missing and merges feature flags; never deletes or replaces existing rows or flags.
export async function applyDepartmentTemplate(options: ApplyTemplateOptions): Promise<ApplyTemplateResult> {
  const { departmentId, expectName, template, set = {}, apply } = options;
  const layout = template?.layout;
  let result: ApplyTemplateResult | undefined;
  try {
    await db.transaction(async (tx) => {
      const departmentQuery = tx.select({
        name: departmentsTable.name, code: departmentsTable.code, collegeId: departmentsTable.collegeId,
        isTest: departmentsTable.isTest, configSourceDepartmentId: departmentsTable.configSourceDepartmentId,
      }).from(departmentsTable).where(eq(departmentsTable.id, departmentId)).limit(1);
      const [department] = await (layout ? departmentQuery.for("update") : departmentQuery);
      if (!department) throw new Error(`Department ${departmentId} does not exist`);
      if (department.name !== expectName) {
        throw new Error(`Department ${departmentId} is named "${department.name}", not "${expectName}". Nothing was changed.`);
      }
      if (department.configSourceDepartmentId !== null) {
        throw new Error(`Department ${departmentId} is a test department that mirrors another department's settings. Apply the template to the real department instead.`);
      }

      let collegeName: string | undefined;
      if (layout) {
        const { target } = layout;
        const colleges = await tx.select({ id: collegesTable.id, name: collegesTable.name }).from(collegesTable)
          .where(eq(collegesTable.name, target.college)).limit(2).for("update");
        if (department.isTest || colleges.length !== 1 || colleges[0].id !== department.collegeId
          || department.name !== target.name || department.code !== target.code) {
          throw new Error(`This layout is reserved for the real ${target.college} → ${target.name} (${target.code}) department`);
        }
        collegeName = colleges[0].name;
      }

      const configQuery = tx.select({
        enabledFeatures: departmentConfigsTable.enabledFeatures, caseLogFields: departmentConfigsTable.caseLogFields,
        academicLogbookProfile: departmentConfigsTable.academicLogbookProfile,
      }).from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentId)).limit(1);
      const [existing] = await (layout ? configQuery.for("update") : configQuery);
      const requestedProfile = template?.academicLogbookProfile;
      const existingProfile = existing?.academicLogbookProfile ?? null;
      if (requestedProfile !== undefined && existingProfile !== null && existingProfile !== requestedProfile) {
        throw new Error(`Department ${departmentId} already uses the "${existingProfile}" academic logbook profile, not "${requestedProfile}". Nothing was changed.`);
      }
      const profileUpdate = requestedProfile !== undefined && existingProfile === null
        ? { academicLogbookProfile: requestedProfile }
        : {};
      const featuresBefore: Record<string, boolean | string[]> = existing?.enabledFeatures ?? {};
      const flags: Record<string, boolean | string[]> = { ...(template?.features ?? {}), ...set };
      const existingCaseFields = existing?.caseLogFields ?? [];
      const caseFields = layout?.caseFields.filter((field) => !existingCaseFields.some((current) => current.key === field.key
        || current.label.trim().toLowerCase() === field.label.toLowerCase())) ?? [];
      const caseFieldUpdate = caseFields.length
        ? { caseLogFields: logCustomFieldDefinitionsSchema.parse([...existingCaseFields, ...caseFields]) }
        : {};
      if (layout && !Object.hasOwn(featuresBefore, "studentNavOrder")) flags.studentNavOrder = layout.studentNavOrder;

      const configUpdate = existing
        ? tx.update(departmentConfigsTable)
          .set({
            enabledFeatures: sql`COALESCE(${departmentConfigsTable.enabledFeatures}, '{}'::jsonb) || ${JSON.stringify(flags)}::jsonb`,
            ...caseFieldUpdate,
            ...profileUpdate,
          }).where(eq(departmentConfigsTable.departmentId, departmentId))
          .returning({ enabledFeatures: departmentConfigsTable.enabledFeatures, academicLogbookProfile: departmentConfigsTable.academicLogbookProfile })
        : tx.insert(departmentConfigsTable)
          .values({
            departmentId,
            enabledFeatures: sql`${JSON.stringify({ procedureExperience: true, ...flags })}::jsonb`,
            ...caseFieldUpdate,
            ...profileUpdate,
          }).returning({ enabledFeatures: departmentConfigsTable.enabledFeatures, academicLogbookProfile: departmentConfigsTable.academicLogbookProfile });
      const [after] = await configUpdate;

      let layoutAdded: ApplyTemplateResult["layoutAdded"];
      if (layout) {
        const wording = Object.entries(layout.wording).map(([key, value]) => ({ departmentId, key, value }));
        const insertedLabels = wording.length
          ? await tx.insert(departmentLabelOverridesTable).values(wording)
            .onConflictDoNothing({ target: [departmentLabelOverridesTable.departmentId, departmentLabelOverridesTable.key] })
            .returning({ key: departmentLabelOverridesTable.key })
          : [];
        const existingProcedures = await tx.select({ group: procedureTypesTable.group, name: procedureTypesTable.name })
          .from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, departmentId));
        const procedures = layout.procedures.filter((item) => !existingProcedures.some((current) =>
          current.group === item.group && current.name === item.name));
        if (procedures.length) {
          await tx.insert(procedureTypesTable).values(procedures.map((item) => ({ departmentId, ...item })));
        }
        const sections = (layout.logbookSections ?? []).map((item) => ({ departmentId, ...item }));
        const insertedSections = sections.length
          ? await tx.insert(departmentLogbookSectionsTable).values(sections)
            .onConflictDoNothing({ target: [departmentLogbookSectionsTable.departmentId, departmentLogbookSectionsTable.value] })
            .returning({ value: departmentLogbookSectionsTable.value })
          : [];
        layoutAdded = {
          caseFields: caseFields.length, wording: insertedLabels.length, procedures: procedures.length,
          logbookSections: insertedSections.length,
        };
      }

      let catalogAdded = 0;
      for (const item of template?.catalog ?? []) {
        const inserted = await tx.insert(departmentCatalogTable)
          .values({ departmentId, kind: item.kind, name: item.name, value: item.value || item.name,
            required: item.required, period: "total",
            ...(item.parentValue ? { parentValue: item.parentValue } : {}) })
          .onConflictDoNothing({ target: [departmentCatalogTable.departmentId, departmentCatalogTable.kind, departmentCatalogTable.value] })
          .returning({ id: departmentCatalogTable.id });
        catalogAdded += inserted.length;
      }

      let scheduleRowsWritten = 0;
      for (const [index, row] of (template?.postingSchedule ?? []).entries()) {
        const [posting] = await tx.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
          eq(departmentCatalogTable.departmentId, departmentId), eq(departmentCatalogTable.kind, "posting"),
          eq(departmentCatalogTable.value, row.posting))).limit(1);
        if (!posting) throw new Error(`Posting "${row.posting}" is not in this department's catalog`);
        const written = await tx.insert(departmentPostingScheduleTable)
          .values({ departmentId, trainingYear: row.trainingYear, postingValue: row.posting, months: row.months, sortOrder: index })
          .onConflictDoUpdate({
            target: [departmentPostingScheduleTable.departmentId, departmentPostingScheduleTable.trainingYear, departmentPostingScheduleTable.postingValue],
            set: { months: row.months, sortOrder: index },
          }).returning({ id: departmentPostingScheduleTable.id });
        scheduleRowsWritten += written.length;
      }

      const academicLogbookProfile = requestedProfile !== undefined
        ? { before: existingProfile, after: after.academicLogbookProfile }
        : undefined;
      result = {
        departmentName: department.name, collegeName, applied: apply, featuresBefore,
        featuresAfter: after.enabledFeatures,
        ...(academicLogbookProfile ? { academicLogbookProfile } : {}),
        catalogAdded, catalogAlreadyPresent: (template?.catalog.length ?? 0) - catalogAdded, scheduleRowsWritten, layoutAdded,
      };
      if (!apply) throw new DryRun();
    });
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  }
  // The department totals are sums of catalog targets. Without this, a department set up from a
  // template keeps an empty total, which the HOD page showed as "Not tracked".
  if (apply && !layout) await recomputeCatalogRequirements(departmentId);
  return result!;
}
