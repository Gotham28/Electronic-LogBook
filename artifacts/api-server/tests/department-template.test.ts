import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { setup, departmentIds, request } from "./support.js";
import {
  engine, db, collegesTable, departmentsTable, departmentConfigsTable, departmentCatalogTable,
  departmentPostingScheduleTable, departmentLabelOverridesTable, procedureTypesTable, usersTable, getTestCollegeId,
} from "./database.js";
import { applyDepartmentTemplate, departmentTemplateSchema } from "../src/lib/department-template.js";

let runtime: Awaited<ReturnType<typeof setup>>;
let radiology: ReturnType<typeof departmentTemplateSchema.parse>;
let radiologyId: number;

before(async () => {
  runtime = await setup();
  radiology = departmentTemplateSchema.parse(JSON.parse(await readFile(new URL("../scripts/department-templates/radiology.json", import.meta.url), "utf8")));
  const [department] = await db.insert(departmentsTable).values({ name: "Radiology", code: "TEST-RAD", collegeId: await getTestCollegeId() }).returning();
  radiologyId = department.id;
  await db.insert(departmentConfigsTable).values({ departmentId: radiologyId, enabledFeatures: { procedureExperience: true, keepMe: true } });
});
after(async () => { if (runtime) await new Promise<void>((done) => runtime.server.close(() => done())); await engine.close(); });

const catalogCount = (kind: "posting" | "academic" | "clinical_work_category") => db.select().from(departmentCatalogTable)
  .where(and(eq(departmentCatalogTable.departmentId, radiologyId), eq(departmentCatalogTable.kind, kind))).then((rows) => rows.length);

test("the radiology template matches the requested lists", () => {
  const names = (kind: string) => radiology.catalog.filter((item) => item.kind === kind).map((item) => item.name);
  assert.equal(names("clinical_work_category").length, 13);
  assert.equal(names("academic").length, 10);
  assert.equal(names("posting").length, 7);
  const months = (year: number) => radiology.postingSchedule.filter((row) => row.trainingYear === year).reduce((sum, row) => sum + row.months, 0);
  assert.deepEqual([months(1), months(2), months(3)], [12, 12, 12]);
  assert.equal(names("clinical_work_subtype").length, 56);
  assert.equal(names("competency_level").length, 4);
  assert.deepEqual(radiology.features, { hideCaseLogs: true, hideProcedureLogs: true, clinicalWorks: true, radiologyFields: true });
});

test("a template whose schedule names a posting it does not define is rejected", () => {
  const bad = departmentTemplateSchema.safeParse({ catalog: [{ kind: "posting", name: "A" }], postingSchedule: [{ trainingYear: 1, posting: "B", months: 1 }] });
  assert.equal(bad.success, false);
});

test("a dry run reports the changes and saves nothing", async () => {
  const result = await applyDepartmentTemplate({ departmentId: radiologyId, expectName: "Radiology", template: radiology, apply: false });
  assert.equal(result.applied, false);
  assert.equal(result.catalogAdded, 90);
  assert.equal(result.scheduleRowsWritten, 12);
  assert.equal(result.featuresAfter.clinicalWorks, true);
  assert.equal(await catalogCount("posting"), 0);
  const [config] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, radiologyId));
  assert.deepEqual(config.enabledFeatures, { procedureExperience: true, keepMe: true });
  assert.equal(config.requiredAcademic, null, "a dry run leaves the department totals alone");
});

test("applying merges flags without dropping existing ones and loads the catalog and schedule", async () => {
  const result = await applyDepartmentTemplate({ departmentId: radiologyId, expectName: "Radiology", template: radiology, apply: true });
  assert.equal(result.applied, true);
  assert.deepEqual(result.featuresAfter, { procedureExperience: true, keepMe: true, hideCaseLogs: true, hideProcedureLogs: true, clinicalWorks: true, radiologyFields: true });
  assert.equal(await catalogCount("clinical_work_category"), 13);
  assert.equal(await catalogCount("academic"), 10);
  assert.equal(await catalogCount("posting"), 7);
  const schedule = await db.select().from(departmentPostingScheduleTable).where(eq(departmentPostingScheduleTable.departmentId, radiologyId));
  assert.equal(schedule.length, 12);
});

test("applying a template sets the department totals from its targets", async () => {
  const [department] = await db.insert(departmentsTable).values({ name: "Targets", code: "TEST-TARGETS", collegeId: await getTestCollegeId() }).returning();
  const template = departmentTemplateSchema.parse({ catalog: [
    { kind: "academic", name: "Seminar", required: 4 }, { kind: "academic", name: "Journal club", required: 6 },
    { kind: "clinical_work_category", name: "CT scan", required: 9 }] });
  await applyDepartmentTemplate({ departmentId: department.id, expectName: "Targets", template, apply: true });
  const [config] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, department.id));
  assert.equal(config.requiredAcademic, 10);
  assert.equal(config.requiredCases, null, "no case categories, so no case total");
  // The radiology template sets no targets: its academic total is 0, not missing.
  const [radiologyConfig] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, radiologyId));
  assert.equal(radiologyConfig.requiredAcademic, 0);
});

test("applying twice changes nothing more", async () => {
  const result = await applyDepartmentTemplate({ departmentId: radiologyId, expectName: "Radiology", template: radiology, apply: true });
  assert.equal(result.catalogAdded, 0);
  assert.equal(result.catalogAlreadyPresent, 90);
  assert.equal(await catalogCount("posting"), 7);
  const schedule = await db.select().from(departmentPostingScheduleTable).where(eq(departmentPostingScheduleTable.departmentId, radiologyId));
  assert.equal(schedule.length, 12);
});

test("a single flag can be set for another department, keeping its other flags", async () => {
  const [before] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
  const result = await applyDepartmentTemplate({ departmentId: departmentIds[0], expectName: "Pediatrics", set: { splitThesisAndCertifications: true }, apply: true });
  assert.deepEqual(result.featuresAfter, { ...(before.enabledFeatures as object), splitThesisAndCertifications: true });
  assert.equal(result.catalogAdded, 0);
});

test("a wrong expected name aborts and changes nothing", async () => {
  await assert.rejects(applyDepartmentTemplate({ departmentId: departmentIds[1], expectName: "Radiology", set: { clinicalWorks: true }, apply: true }), /not "Radiology"/);
  const [config] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentIds[1]));
  assert.equal((config.enabledFeatures as Record<string, boolean>).clinicalWorks, undefined);
});

test("a test department that mirrors another is refused", async () => {
  const [mirror] = await db.insert(departmentsTable).values({ name: "Radiology Test", code: "TEST-RAD-M", isTest: true,
    configSourceDepartmentId: radiologyId, collegeId: await getTestCollegeId() }).returning();
  await assert.rejects(applyDepartmentTemplate({ departmentId: mirror.id, expectName: "Radiology Test", template: radiology, apply: true }), /mirrors another/);
});

test("a nonexistent department is refused", async () => {
  await assert.rejects(applyDepartmentTemplate({ departmentId: 999999, expectName: "Radiology", template: radiology, apply: true }), /does not exist/);
});

test("the NMC layout is exclusive to real Kozhikode Microbiology and inherited by its linked test workspace", async () => {
  const template = departmentTemplateSchema.parse(JSON.parse(await readFile(
    new URL("../scripts/department-templates/kozhikode-microbiology-nmc.json", import.meta.url), "utf8",
  )));
  const kannurCollegeId = await getTestCollegeId();
  let [kannur] = await db.select().from(departmentsTable).where(and(
    eq(departmentsTable.collegeId, kannurCollegeId), eq(departmentsTable.code, "MIC"),
  ));
  if (!kannur) {
    [kannur] = await db.insert(departmentsTable).values({ collegeId: kannurCollegeId, name: "Microbiology", code: "MIC" }).returning();
  }
  assert.equal(kannur.name, "Microbiology");
  const [kozhikode] = await db.insert(collegesTable).values({ name: "Kozhikode Medical College", code: "kozhikode-fixture" }).returning();
  const [microbiology, pediatrics, sameName, standaloneTest] = await db.insert(departmentsTable).values([
    { collegeId: kozhikode.id, name: "Microbiology", code: "MIC" },
    { collegeId: kozhikode.id, name: "Pediatrics", code: "PED" },
    { collegeId: kozhikode.id, name: "Microbiology", code: "OTHER-MIC" },
    { collegeId: kozhikode.id, name: "Microbiology", code: "TEST-MIC", isTest: true },
  ]).returning();
  const [mirror] = await db.insert(departmentsTable).values({
    collegeId: kozhikode.id, name: "Microbiology (Test)", code: "MIC-MIRROR", isTest: true,
    configSourceDepartmentId: microbiology.id,
  }).returning();

  const departmentId = microbiology.id;
  const existingField = { key: "localField", label: "Local teaching note", type: "text" } as const;
  const existingFeatures = { dailyAttendance: true, freeTextPostingUnit: false, freeTextProcedures: true, postingAttachments: true };
  await db.insert(departmentConfigsTable).values({
    departmentId, enabledFeatures: existingFeatures, requiredAcademic: 23, caseLogFields: [existingField],
  });
  await db.insert(departmentCatalogTable).values({ departmentId, kind: "academic", name: "Seminar", value: "Seminar", required: 6 });
  await db.insert(departmentLabelOverridesTable).values({ departmentId, key: "postings.unitTitle", value: "Existing Rotation Label" });
  await db.insert(departmentPostingScheduleTable).values({ departmentId, trainingYear: 1, postingValue: "Local rotation", months: 4, sortOrder: 0 });

  async function snapshot(id: number) {
    return {
      config: await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, id)),
      catalog: await db.select().from(departmentCatalogTable).where(eq(departmentCatalogTable.departmentId, id)).orderBy(departmentCatalogTable.id),
      procedures: await db.select().from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, id)).orderBy(procedureTypesTable.id),
      wording: await db.select().from(departmentLabelOverridesTable).where(eq(departmentLabelOverridesTable.departmentId, id)).orderBy(departmentLabelOverridesTable.id),
      schedule: await db.select().from(departmentPostingScheduleTable).where(eq(departmentPostingScheduleTable.departmentId, id)).orderBy(departmentPostingScheduleTable.id),
    };
  }

  const protectedDepartments = [kannur, pediatrics, sameName, standaloneTest, mirror];
  const beforeOthers = await Promise.all(protectedDepartments.map((department) => snapshot(department.id)));
  for (const department of protectedDepartments) {
    await assert.rejects(applyDepartmentTemplate({
      departmentId: department.id, expectName: department.name, template, apply: true,
    }), /reserved for the real Kozhikode Medical College|mirrors another department/);
  }
  const before = await snapshot(departmentId);
  const options = { departmentId, expectName: "Microbiology", template };
  const preview = await applyDepartmentTemplate({ ...options, apply: false });
  assert.equal(preview.collegeName, "Kozhikode Medical College");
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.layoutAdded, { caseFields: 4, wording: 7, procedures: 9 });
  assert.deepEqual(await snapshot(departmentId), before);

  const applied = await applyDepartmentTemplate({ ...options, apply: true });
  assert.equal(applied.applied, true);
  assert.deepEqual(applied.layoutAdded, preview.layoutAdded);
  const after = await snapshot(departmentId);
  assert.equal(after.config[0].requiredAcademic, 23);
  for (const [key, value] of Object.entries(existingFeatures)) {
    assert.equal(after.config[0].enabledFeatures[key], value);
  }
  assert.deepEqual(after.config[0].enabledFeatures.studentNavOrder, template.layout?.studentNavOrder);
  assert.deepEqual(after.config[0].caseLogFields?.[0], existingField);
  assert.equal(after.catalog.find((row) => row.value === "Seminar")?.required, 6);
  assert.equal(after.wording.find((row) => row.key === "postings.unitTitle")?.value, "Existing Rotation Label");
  assert.deepEqual(after.schedule, before.schedule);
  assert.equal(after.catalog.some((row) => row.value === "District Residency Programme"), true);

  const repeated = await applyDepartmentTemplate({ ...options, apply: true });
  assert.equal(repeated.catalogAdded, 0);
  assert.deepEqual(repeated.layoutAdded, { caseFields: 0, wording: 0, procedures: 0 });
  assert.deepEqual(await snapshot(departmentId), after);
  assert.deepEqual(await Promise.all(protectedDepartments.map((department) => snapshot(department.id))), beforeOthers);

  async function catalogFor(id: number) {
    const [user] = await db.insert(usersTable).values({
      fullName: "Layout fixture reviewer", email: `layout-fixture-${id}@example.test`,
      role: "hod", status: "approved", departmentId: id,
    }).returning();
    const account = { ...user, departmentId: id, token: jwt.sign({ id: user.id, sessionVersion: 0 }, process.env.JWT_SECRET!) };
    const response = await request(runtime.base, `/departments/${id}/catalog`, account);
    assert.equal(response.status, 200);
    return response.body;
  }
  const sourceCatalog = await catalogFor(departmentId);
  const mirrorCatalog = await catalogFor(mirror.id);
  assert.equal(mirrorCatalog.readOnlyConfig, true);
  for (const key of ["config", "caseLogFields", "postings", "academics", "procedures", "labels"]) {
    assert.deepEqual(mirrorCatalog[key], sourceCatalog[key]);
  }
});
