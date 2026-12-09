import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { setup, departmentIds, request } from "./support.js";
import {
  engine, db, collegesTable, departmentsTable, departmentConfigsTable, departmentCatalogTable,
  departmentPostingScheduleTable, departmentLabelOverridesTable, departmentLogbookSectionsTable, procedureTypesTable, usersTable, getTestCollegeId,
} from "./database.js";
import { applyDepartmentTemplate, departmentTemplateSchema } from "../src/lib/department-template.js";
import { getAcademicLogbook } from "../src/lib/academic-logbook.js";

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

const kozhikodeTemplateJson = async () => JSON.parse(await readFile(
  new URL("../scripts/department-templates/kozhikode-microbiology-nmc.json", import.meta.url), "utf8",
));

// Titles from the department's paper "PG LOG BOOK".
const benches = ["Media", "Bacteriology", "Mycobacteriology", "Serology", "Mycology", "Virology", "Parasitology",
  "Molecular Laboratory", "Hospital Infection Control"];
const otherDepartments = ["Clinical Pathology", "Blood Bank", "Clinical Biochemistry", "ICTC/PPTCT/ART", "General Medicine",
  "Respiratory Medicine", "Skin and Venereal Disease", "Pediatrics", "General Surgery", "Orthopedics", "Obstetrics & Gynecology",
  "Medical ICU", "Surgical ICU", "Neonatal ICU", "Pediatrics ICU", "CSSD", "Dialysis", "Oncology", "Cardiology"];
const externalPages = ["Sample Collection Area", "Clinical Pathology", "Clinical Biochemistry", "ICTC/PPTCT/ART",
  "Tuberculosis & NTEP", "District Residency Programme (DRP)", "Clinical Locations", "Critical Care Units",
  "Institutional Superspeciality Wing"];

test("the Kozhikode Microbiology template follows the paper PG log book", async () => {
  const template = departmentTemplateSchema.parse(await kozhikodeTemplateJson());
  assert.deepEqual(template.layout?.target, { college: "Govt. Medical College Kozhikode", name: "Microbiology", code: "MIC" });

  const postings = template.catalog.filter((item) => item.kind === "posting").map((item) => item.name);
  assert.equal(postings.length, 34);
  assert.deepEqual(postings, [...benches, ...otherDepartments, "Sample Collection Area", "Tuberculosis & NTEP",
    "District Residency Programme", "Clinical Locations", "Critical Care Units", "Institutional Superspeciality Wing"]);
  assert.equal(template.catalog.every((item) => item.required === 0), true);
  assert.equal(template.postingSchedule.length, 0);
  assert.equal(template.layout?.procedures.length, 0);
  assert.equal(template.features.procedureExperience, false);
  assert.equal(template.features.postingOtherOption, true);
  assert.equal(template.features.attendedConferences, true);
  assert.equal(template.features.logbookRelatedPages, true);
  // The book's registers are the logbook sections; no generic academic options sit beside them.
  assert.equal(template.catalog.some((item) => item.kind === "academic"), false);

  const sections = template.layout?.logbookSections ?? [];
  const names = (categoryId: string) => sections.filter((item) => item.definition.categoryId === categoryId).map((item) => item.definition.name);
  assert.equal(sections.length, 24);
  assert.deepEqual(names("teaching-learning"), ["Seminars / Symposia Presented", "Journal Clubs", "Clinical Clubs",
    "Clinical Microbiology Case Discussions", "Teaching Assignment"]);
  assert.deepEqual(names("practicals-postings"), [...benches.map((bench) => `${bench} \u2014 Procedures Performed`),
    ...externalPages.map((page) => `${page} \u2014 Work Done`)]);
  assert.deepEqual(names("daily-attendance"), ["Special Duties"]);
  for (const { definition } of sections) {
    assert.deepEqual(definition.years, [1, 2, 3]);
    assert.equal(definition.required, 0);
    assert.equal(definition.period, "total");
    assert.equal(definition.archived, false);
  }
  const section = (name: string) => sections.find((item) => item.definition.name === name)!.definition;
  assert.equal(section("Clinical Microbiology Case Discussions").topicLabel, "Case");
  assert.equal(section("Clinical Microbiology Case Discussions").multilineTopic, true);
  assert.deepEqual(section("Teaching Assignment").fields, [{ key: "batch", label: "Batch", type: "text", required: true }]);
  assert.equal(section("Special Duties").topicLabel, "Duty");
  for (const bench of benches) {
    assert.equal(section(`${bench} \u2014 Procedures Performed`).topicLabel, "Procedure performed");
    assert.equal(section(`${bench} \u2014 Procedures Performed`).multilineTopic, true);
  }
  for (const page of externalPages) {
    assert.equal(section(`${page} \u2014 Work Done`).topicLabel, "Work done");
    assert.equal(section(`${page} \u2014 Work Done`).multilineTopic, true);
  }
});

test("a template section with an unknown navigation group is rejected", async () => {
  const raw = await kozhikodeTemplateJson();
  raw.layout.logbookSections[0].categoryId = "not-a-group";
  const result = departmentTemplateSchema.safeParse(raw);
  assert.equal(result.success, false);
  assert.deepEqual(result.error?.issues.map((issue) => issue.path), [["layout", "logbookSections", 0, "categoryId"]]);
});

test("a template with a duplicate section value is rejected", async () => {
  const raw = await kozhikodeTemplateJson();
  raw.layout.logbookSections.push({ ...raw.layout.logbookSections[0], name: "Another name" });
  const result = departmentTemplateSchema.safeParse(raw);
  assert.equal(result.success, false);
  assert.deepEqual(result.error?.issues.map((issue) => issue.message), ["Logbook section values must be unique"]);
});

test("the NMC layout is exclusive to real Kozhikode Microbiology and inherited by its linked test workspace", async () => {
  const template = departmentTemplateSchema.parse(await kozhikodeTemplateJson());
  const kannurCollegeId = await getTestCollegeId();
  let [kannur] = await db.select().from(departmentsTable).where(and(
    eq(departmentsTable.collegeId, kannurCollegeId), eq(departmentsTable.code, "MIC"),
  ));
  if (!kannur) {
    [kannur] = await db.insert(departmentsTable).values({ collegeId: kannurCollegeId, name: "Microbiology", code: "MIC" }).returning();
  }
  assert.equal(kannur.name, "Microbiology");
  const [kozhikode] = await db.insert(collegesTable).values({ name: "Govt. Medical College Kozhikode", code: "kozhikode-fixture" }).returning();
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
      sections: await db.select().from(departmentLogbookSectionsTable).where(eq(departmentLogbookSectionsTable.departmentId, id)).orderBy(departmentLogbookSectionsTable.id),
    };
  }

  const protectedDepartments = [kannur, pediatrics, sameName, standaloneTest, mirror];
  const beforeOthers = await Promise.all(protectedDepartments.map((department) => snapshot(department.id)));
  for (const department of protectedDepartments) {
    await assert.rejects(applyDepartmentTemplate({
      departmentId: department.id, expectName: department.name, template, apply: true,
    }), /reserved for the real Govt\. Medical College Kozhikode|mirrors another department/);
  }
  const before = await snapshot(departmentId);
  const options = { departmentId, expectName: "Microbiology", template };
  const preview = await applyDepartmentTemplate({ ...options, apply: false });
  assert.equal(preview.collegeName, "Govt. Medical College Kozhikode");
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.layoutAdded, { caseFields: 4, wording: 7, procedures: 0, logbookSections: 24 });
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
  assert.equal(after.sections.length, 24);
  assert.equal(after.procedures.length, 0);

  // The HOD renames a seeded section through the settings route; a later apply must keep that edit.
  async function hodFor(id: number) {
    const [user] = await db.insert(usersTable).values({
      fullName: "Layout fixture reviewer", email: `layout-fixture-${id}@example.test`,
      role: "hod", status: "approved", departmentId: id,
    }).returning();
    return { ...user, departmentId: id, token: jwt.sign({ id: user.id, sessionVersion: 0 }, process.env.JWT_SECRET!) };
  }
  // One account per department: only one approved HOD is allowed.
  const hodAccount = await hodFor(departmentId);
  const seeded = template.layout!.logbookSections![0];
  const edit = await request(runtime.base, `/admin/department/logbook-sections/${seeded.value}`, hodAccount, "PATCH",
    { definition: { ...seeded.definition, name: "Renamed by HOD", archived: true }, revision: 1 });
  assert.equal(edit.status, 200);
  const edited = await snapshot(departmentId);

  const repeated = await applyDepartmentTemplate({ ...options, apply: true });
  assert.equal(repeated.catalogAdded, 0);
  assert.deepEqual(repeated.layoutAdded, { caseFields: 0, wording: 0, procedures: 0, logbookSections: 0 });
  const reapplied = await snapshot(departmentId);
  assert.deepEqual(reapplied, edited);
  assert.equal(reapplied.sections.find((row) => row.value === seeded.value)?.definition.name, "Renamed by HOD");
  assert.equal(reapplied.sections.find((row) => row.value === seeded.value)?.revision, 2);
  assert.deepEqual(await Promise.all(protectedDepartments.map((department) => snapshot(department.id))), beforeOthers);

  async function catalogFor(account: Awaited<ReturnType<typeof hodFor>>) {
    const response = await request(runtime.base, `/departments/${account.departmentId}/catalog`, account);
    assert.equal(response.status, 200);
    return response.body;
  }
  const sourceCatalog = await catalogFor(hodAccount);
  const mirrorCatalog = await catalogFor(await hodFor(mirror.id));
  assert.equal(mirrorCatalog.readOnlyConfig, true);
  for (const key of ["config", "caseLogFields", "postings", "academics", "procedures", "labels", "academicLogbook"]) {
    assert.deepEqual(mirrorCatalog[key], sourceCatalog[key]);
  }

  // The grouped menu replaces the page links, so the groups carry them.
  const links = (logbook: { navigationCategories: Array<{ id: string; relatedPages?: Array<{ title: string; href: string }> }> }) =>
    Object.fromEntries(logbook.navigationCategories.filter((category) => category.relatedPages).map((category) => [category.id, category.relatedPages]));
  assert.deepEqual(links(sourceCatalog.academicLogbook), {
    "practicals-postings": [{ title: "Postings & District Residency", href: "/postings" }],
    "research-events": [{ title: "Thesis", href: "/thesis" }, { title: "CME and Conferences", href: "/conferences" }],
    "assessments-appraisal": [{ title: "Assessments", href: "/assessments" }],
  });
});

test("a department with its own sections gets no record-page links unless its configuration asks", async () => {
  const [department] = await db.insert(departmentsTable).values({ name: "No links", code: "TEST-NOLINKS", collegeId: await getTestCollegeId() }).returning();
  const template = departmentTemplateSchema.parse(await kozhikodeTemplateJson());
  await db.insert(departmentLogbookSectionsTable).values({ departmentId: department.id, ...template.layout!.logbookSections![0] });
  const linked = async () => (await getAcademicLogbook(department.id))!.navigationCategories!.flatMap((category) => category.relatedPages ?? []);
  assert.deepEqual(await linked(), []);

  await db.insert(departmentConfigsTable).values({ departmentId: department.id, enabledFeatures: { logbookRelatedPages: true, hidePostings: true } });
  assert.deepEqual((await linked()).map((page) => page.href), ["/thesis", "/assessments"]);
});

test("a template with an unknown academicLogbookProfile is rejected by the schema", () => {
  const unknown = departmentTemplateSchema.safeParse({ academicLogbookProfile: "unknown-profile" });
  assert.equal(unknown.success, false);
  assert.equal(unknown.error?.issues[0]?.message, "Unknown academic logbook profile");
  assert.equal(departmentTemplateSchema.safeParse({ academicLogbookProfile: "physiology" }).success, true);
  assert.equal(departmentTemplateSchema.safeParse({ academicLogbookProfile: "forensic" }).success, true);
});

test("applying a template with an academicLogbookProfile sets it once, dry run saves nothing, re-apply is a no-op, and a conflicting profile fails closed", async () => {
  const collegeId = await getTestCollegeId();
  const [freshDept] = await db.insert(departmentsTable).values({ name: "Profile Fresh", code: "TEST-PROF-FRESH", collegeId }).returning();
  const [existingDept] = await db.insert(departmentsTable).values({ name: "Profile Existing", code: "TEST-PROF-EXIST", collegeId }).returning();
  await db.insert(departmentConfigsTable).values({
    departmentId: existingDept.id,
    enabledFeatures: { procedureExperience: true },
    academicLogbookProfile: null,
  });

  const physiologyTemplate = departmentTemplateSchema.parse({
    academicLogbookProfile: "physiology",
    features: { summaryPage: true },
    catalog: [{ kind: "academic", name: "Profile Seminar", required: 0 }],
  });

  // Dry run on a department with no config row reports the change and saves nothing.
  const dryFresh = await applyDepartmentTemplate({ departmentId: freshDept.id, expectName: "Profile Fresh", template: physiologyTemplate, apply: false });
  assert.equal(dryFresh.applied, false);
  assert.deepEqual(dryFresh.academicLogbookProfile, { before: null, after: "physiology" });
  assert.equal((await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, freshDept.id))).length, 0);
  assert.equal((await db.select().from(departmentCatalogTable).where(eq(departmentCatalogTable.departmentId, freshDept.id))).length, 0);

  // Applying on the insert branch sets academicLogbookProfile.
  const appliedFresh = await applyDepartmentTemplate({ departmentId: freshDept.id, expectName: "Profile Fresh", template: physiologyTemplate, apply: true });
  assert.equal(appliedFresh.applied, true);
  assert.deepEqual(appliedFresh.academicLogbookProfile, { before: null, after: "physiology" });
  const [freshConfig] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, freshDept.id));
  assert.equal(freshConfig.academicLogbookProfile, "physiology");

  // Dry run on an existing config row with academicLogbookProfile=null saves nothing; applying updates it.
  const dryExisting = await applyDepartmentTemplate({ departmentId: existingDept.id, expectName: "Profile Existing", template: physiologyTemplate, apply: false });
  assert.deepEqual(dryExisting.academicLogbookProfile, { before: null, after: "physiology" });
  assert.equal((await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, existingDept.id)))[0].academicLogbookProfile, null);

  const appliedExisting = await applyDepartmentTemplate({ departmentId: existingDept.id, expectName: "Profile Existing", template: physiologyTemplate, apply: true });
  assert.deepEqual(appliedExisting.academicLogbookProfile, { before: null, after: "physiology" });
  assert.equal((await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, existingDept.id)))[0].academicLogbookProfile, "physiology");

  // Applying the same profile a second time is a no-op.
  const repeated = await applyDepartmentTemplate({ departmentId: existingDept.id, expectName: "Profile Existing", template: physiologyTemplate, apply: true });
  assert.deepEqual(repeated.academicLogbookProfile, { before: "physiology", after: "physiology" });
  assert.equal(repeated.catalogAdded, 0);
  assert.equal(repeated.catalogAlreadyPresent, 1);
  assert.equal((await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, existingDept.id)))[0].academicLogbookProfile, "physiology");

  // Applying a template without academicLogbookProfile omits the field from result and preserves existing profile.
  const noProfile = await applyDepartmentTemplate({ departmentId: existingDept.id, expectName: "Profile Existing", set: { awards: true }, apply: true });
  assert.equal(noProfile.academicLogbookProfile, undefined);
  assert.equal((await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, existingDept.id)))[0].academicLogbookProfile, "physiology");

  // Applying a different profile throws in both dry-run and apply mode, leaving flags and catalog unchanged.
  const configBeforeConflict = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, existingDept.id));
  const catalogBeforeConflict = await db.select().from(departmentCatalogTable).where(eq(departmentCatalogTable.departmentId, existingDept.id)).orderBy(departmentCatalogTable.id);
  const forensicTemplate = departmentTemplateSchema.parse({
    academicLogbookProfile: "forensic",
    features: { dailyAttendance: true },
    catalog: [{ kind: "academic", name: "Forensic Autopsy", required: 2 }],
  });
  for (const apply of [false, true]) {
    await assert.rejects(
      applyDepartmentTemplate({ departmentId: existingDept.id, expectName: "Profile Existing", template: forensicTemplate, apply }),
      new RegExp(`Department ${existingDept.id} already uses the "physiology" academic logbook profile, not "forensic"\\. Nothing was changed\\.`),
    );
  }
  assert.deepEqual(await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, existingDept.id)), configBeforeConflict);
  assert.deepEqual(await db.select().from(departmentCatalogTable).where(eq(departmentCatalogTable.departmentId, existingDept.id)).orderBy(departmentCatalogTable.id), catalogBeforeConflict);
});
