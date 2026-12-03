import { Router } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { db, collegesTable, departmentsTable, departmentConfigsTable, procedureTypesTable,
  departmentCatalogTable, departmentPostingScheduleTable, departmentLabelOverridesTable } from "@workspace/db";
import type { DemoConfiguration, DemoDepartmentSnapshot } from "../../../../lib/api-zod/src/demo-configuration.js";
import { getAcademicLogbook, getLogbookSectionConfiguration } from "../lib/academic-logbook.js";
import { isDepartmentLabelKey, studentNavOrderSchema } from "@workspace/api-zod";

const router = Router();
const SOURCE_COLLEGE_CODE = "kannur-medical-college";

// Intentionally public: only the configuration the developer selected for the demo.
// This route never queries user, resident, clinical, assessment, or audit tables.
// All demo edits are browser-local; there is deliberately no backend write endpoint.
router.get("/departments", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (Object.keys(req.query).length) {
    res.status(400).json({ message: "The demo source cannot be changed by a request" }); return;
  }
  try {
    const [college] = await db.select({ id: collegesTable.id, name: collegesTable.name, code: collegesTable.code })
      .from(collegesTable).where(eq(collegesTable.code, SOURCE_COLLEGE_CODE)).limit(1);
    if (!college) { res.status(503).json({ message: "Kannur demo settings are currently unavailable" }); return; }
    const departments = await db.select({ id: departmentsTable.id, name: departmentsTable.name, code: departmentsTable.code })
      .from(departmentsTable).where(and(eq(departmentsTable.collegeId, college.id),
        eq(departmentsTable.isTest, false), isNull(departmentsTable.configSourceDepartmentId)))
      .orderBy(departmentsTable.name);
    if (!departments.length) { res.status(503).json({ message: "No Kannur departments are available for the demo" }); return; }
    const snapshots: DemoDepartmentSnapshot[] = [];
    for (const department of departments) {
      const [[config], procedures, catalog, postingSchedule, labelRows, academicLogbook, sections] = await Promise.all([
        db.select({ requiredCases: departmentConfigsTable.requiredCases, requiredProcedures: departmentConfigsTable.requiredProcedures,
          requiredAcademic: departmentConfigsTable.requiredAcademic, enabledFeatures: departmentConfigsTable.enabledFeatures,
          procedureLogFields: departmentConfigsTable.procedureLogFields, caseLogFields: departmentConfigsTable.caseLogFields,
          academicLogbookProfile: departmentConfigsTable.academicLogbookProfile })
          .from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, department.id)).limit(1),
        db.select({ id: procedureTypesTable.id, name: procedureTypesTable.name, group: procedureTypesTable.group,
          required: procedureTypesTable.required, requiredLogFields: procedureTypesTable.requiredLogFields })
          .from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, department.id)).orderBy(procedureTypesTable.name),
        db.select({ id: departmentCatalogTable.id, kind: departmentCatalogTable.kind, name: departmentCatalogTable.name,
          value: departmentCatalogTable.value, required: departmentCatalogTable.required, period: departmentCatalogTable.period,
          parentValue: departmentCatalogTable.parentValue }).from(departmentCatalogTable)
          .where(eq(departmentCatalogTable.departmentId, department.id)).orderBy(departmentCatalogTable.name),
        db.select({ trainingYear: departmentPostingScheduleTable.trainingYear, postingValue: departmentPostingScheduleTable.postingValue,
          months: departmentPostingScheduleTable.months }).from(departmentPostingScheduleTable)
          .where(eq(departmentPostingScheduleTable.departmentId, department.id)).orderBy(departmentPostingScheduleTable.sortOrder),
        db.select({ key: departmentLabelOverridesTable.key, value: departmentLabelOverridesTable.value })
          .from(departmentLabelOverridesTable).where(eq(departmentLabelOverridesTable.departmentId, department.id)),
        getAcademicLogbook(department.id), getLogbookSectionConfiguration(department.id),
      ]);
      const enabledFeatures: Record<string, boolean | string[]> = {};
      for (const [key, value] of Object.entries(config?.enabledFeatures ?? {})) {
        if (typeof value === "boolean") enabledFeatures[key] = value;
        else if (key === "studentNavOrder") {
          const order = studentNavOrderSchema.safeParse(value);
          if (order.success) enabledFeatures[key] = order.data;
        }
      }
      snapshots.push({ department, config: config ? { ...config, enabledFeatures } : { requiredCases: null, requiredProcedures: null, requiredAcademic: null,
        enabledFeatures: {}, procedureLogFields: null, caseLogFields: null, academicLogbookProfile: null },
        procedures, catalog, postingSchedule, labels: Object.fromEntries(labelRows.filter(({ key }) => isDepartmentLabelKey(key)).map(({ key, value }) => [key, value])),
        academicLogbook, logbookSections: { sections: sections.sections, categories: sections.categories } });
    }
    const result: DemoConfiguration = { sourceCollege: { name: college.name, code: college.code }, fetchedAt: new Date().toISOString(), departments: snapshots };
    res.json(result);
  } catch {
    req.log.error({ status: 503 }, "Could not load public demo department configuration");
    res.status(503).json({ message: "Could not load Kannur demo settings. Please try again." });
  }
});
router.all("/departments", (_req, res) => {
  res.setHeader("Allow", "GET");
  res.status(405).json({ message: "Demo configuration is read-only" });
});

export default router;
