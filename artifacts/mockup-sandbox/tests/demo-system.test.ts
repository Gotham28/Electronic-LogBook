import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { DemoConfiguration } from "../../../lib/api-zod/src/demo-configuration";
import { defaultLogbookCategories } from "../../../lib/api-zod/src/logbook-section-settings";
import { PSYCHIATRY_UNITS } from "../../../lib/api-zod/src/psychiatry-short-cases";

class MemoryStorage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
  removeItem(key: string) { this.values.delete(key); }
  clear() { this.values.clear(); }
}
const browser = Object.assign(new EventTarget(), { sessionStorage: new MemoryStorage(), localStorage: new MemoryStorage() });
let departments: typeof import("../src/lib/demoDepartments");
let session: typeof import("../src/lib/demoSession");
let auth: typeof import("../src/lib/session");
let handle: typeof import("../src/lib/demoData")["handleDemoRequest"];
const configuration: DemoConfiguration = {
  sourceCollege: { code: "kannur-medical-college", name: "Government Medical College Kannur" }, fetchedAt: "2026-12-03T10:00:00Z",
  departments: [41, 52, 63].map((id, index) => ({
    department: { id, code: `D-${id}`, name: ["Pediatrics", "Radiology", "Psychiatry"][index] },
    config: { requiredCases: 12 + index, requiredProcedures: 8, requiredAcademic: 5,
      enabledFeatures: { procedureExperience: true, psychiatryWorkspace: index === 2, studentNavOrder: ["/cases", "/postings"] },
      procedureLogFields: null, caseLogFields: [{ key: "sample", label: "Sample field", type: "text" }], academicLogbookProfile: null },
    procedures: [{ id: id * 10, name: `Source procedure ${id}`, group: "Source group", required: 8, requiredLogFields: [] }],
    catalog: [{ id: id * 20, kind: "case_category", name: "Source category", value: "source", required: 12 + index, period: "total", parentValue: null },
      { id: id * 20 + 1, kind: "academic", name: "Source seminar", value: "seminar", required: 5, period: "total", parentValue: null }],
    labels: { "nav.postings": "Source rotations" }, postingSchedule: [{ trainingYear: 1, postingValue: "ward", months: 6 }],
    academicLogbook: null, logbookSections: { sections: [], categories: structuredClone(defaultLogbookCategories) },
  })),
};

describe("Disposable demo workspace", () => {
  before(async () => {
    Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
    departments = await import("../src/lib/demoDepartments");
    session = await import("../src/lib/demoSession");
    auth = await import("../src/lib/session");
    ({ handleDemoRequest: handle } = await import("../src/lib/demoData"));
  });
  beforeEach(() => {
    auth.clearSession();
    departments.initializeDemoDepartments(structuredClone(configuration));
    session.startDemoSession("student");
  });

  it("starts each department with its exact Kannur configuration and three fictional names", async () => {
    for (const source of configuration.departments) {
      departments.setActiveDemoDepartmentId(source.department.id);
      const catalog = await handle("GET", `/api/departments/${source.department.id}/catalog`);
      assert.equal(catalog.config.requiredCases, source.config.requiredCases);
      assert.deepEqual(catalog.config.enabledFeatures, source.config.enabledFeatures);
      assert.deepEqual(catalog.caseLogFields, source.config.caseLogFields);
      assert.equal(catalog.procedures[0].name, source.procedures[0].name);
      assert.equal(catalog.labels["nav.postings"], "Source rotations");
      assert.deepEqual(departments.demoData.students.map((resident) => resident.fullName), ["Kavya Nair", "Arjun Menon", "Meera Krishnan"]);
      assert.ok(departments.demoData.students.every((resident) => resident.overallCompletion <= 100));
    }
  });

  it("keeps generated entries free of generic sample text and uses catalog case names", () => {
    assert.ok(departments.demoDepartmentProfiles.length > 0, "expected at least one demo department profile");
    let checkedCaseEntries = 0;
    for (const profile of departments.demoDepartmentProfiles) {
      const catalog = profile.data.departmentCatalog;
      for (const resident of profile.data.residents) {
        const entries = [
          ...resident.logs.cases,
          ...resident.logs.procedures,
          ...resident.logs.academics,
          ...resident.logs.clinicalWorks,
          ...resident.postings,
        ];
        const serialized = JSON.stringify(entries);
        for (const phrase of ["Sample entry", "Sample case entry", "Generic sample", "Sample activity", "Sample procedure", "Sample posting", "Sample rotation", "demo sample"]) {
          assert.ok(!serialized.includes(phrase), `${catalog.department.name} contains ${phrase}`);
        }
        if (!catalog.config.enabledFeatures.microbiologyCaseFields) {
          const categoryNames = catalog.caseCategories.map(({ name }) => name);
          for (const entry of resident.logs.cases) {
            checkedCaseEntries += 1;
            if (categoryNames.length > 0) {
              assert.ok(categoryNames.includes(entry.diagnosisProvisional), `${catalog.department.name} provisional diagnosis must match a case category`);
              assert.ok(categoryNames.includes(entry.diagnosisFinal), `${catalog.department.name} final diagnosis must match a case category`);
            } else {
              assert.equal(entry.diagnosisProvisional, "", `${catalog.department.name} provisional diagnosis must be blank without case categories`);
              assert.equal(entry.diagnosisFinal, "", `${catalog.department.name} final diagnosis must be blank without case categories`);
            }
          }
        }
      }
    }
    assert.ok(checkedCaseEntries > 0, "expected to check at least one non-microbiology case entry");
  });

  it("connects all three residents to the selected faculty/HOD and preserves review decisions", async () => {
    for (const residentId of [1, 4, 7]) {
      session.startDemoSession("student"); departments.setSelectedDemoResident(residentId);
      const supervisorId = residentId === 4 ? 3 : 2;
      const created = await handle("POST", `/api/students/${residentId}/case-logs`, { supervisorId, date: "2026-12-03", diagnosisFinal: "Sample entry", customFields: { sample: "Demo" } });
      session.startDemoSession("faculty", { skipLoginSummary: true });
      const facultyQueue = await handle("GET", "/api/professors/2/review-queue");
      assert.equal(facultyQueue.pendingReviews.some((entry: any) => entry.dbId === created.id), supervisorId === 2);
      session.startDemoSession(supervisorId === 3 ? "hod" : "faculty", { skipLoginSummary: true });
      await handle("PATCH", `/api/logs/case/${created.id}/review`, { status: "verified", comments: "Demo reviewed" });
      session.startDemoSession("student");
      const logs = await handle("GET", `/api/students/${residentId}/logs`);
      const saved = logs.caseLogs.find((entry: any) => entry.id === created.id);
      assert.equal(saved.status, "verified"); assert.equal(saved.supervisorId, supervisorId);
      assert.equal(saved.facultyRemarks, "Demo reviewed"); assert.equal(saved.customFields.sample, "Demo");
    }
  });

  it("routes procedures and structured academic descriptions through the same review workflow", async () => {
    const procedure = await handle("POST", "/api/students/1/procedure-logs", { supervisorId: 2, date: "2026-12-03", procedureName: "Source procedure 41", procedureGroup: "Source group" });
    const academic = await handle("POST", "/api/students/1/academic-logs", { supervisorId: 3, date: "2026-12-03", activityType: "seminar", topic: "Demo", description: "Structured demo details" });
    session.startDemoSession("faculty");
    await handle("PATCH", `/api/logs/procedure/${procedure.id}/review`, { status: "rejected", comments: "Revise demo" });
    await assert.rejects(handle("PATCH", `/api/logs/academic/${academic.id}/review`, { status: "verified" }), /not assigned/);
    session.startDemoSession("hod");
    await handle("PATCH", `/api/logs/academic/${academic.id}/review`, { status: "verified" });
    const logs = await handle("GET", "/api/students/1/logs");
    assert.equal(logs.procedureLogs.find((row: any) => row.id === procedure.id).status, "rejected");
    assert.equal(logs.academicLogs.find((row: any) => row.id === academic.id).description, "Structured demo details");
  });

  it("lets the demo HOD change requirements, flags, wording, menu order and logbook sections without altering the baseline", async () => {
    session.startDemoSession("hod");
    await handle("PATCH", "/api/admin/department/config/settings/freeTextProcedures", { value: true, expectedValue: null });
    await handle("PATCH", "/api/admin/department/config/settings/studentNavOrder", { value: ["/postings", "/cases"], expectedValue: ["/cases", "/postings"] });
    await handle("PATCH", "/api/admin/department/labels/nav.postings", { value: "My rotations", revision: 0 });
    await handle("PATCH", "/api/admin/department/catalog/820", { required: 55 });
    await handle("POST", "/api/admin/department/logbook-sections", { name: "Demo teaching", categoryId: "teaching-learning", sortOrder: 1,
      years: [1, 2], topicLabel: "Topic", multilineTopic: false, fields: [], archived: false, required: 4, period: "total" });
    assert.equal(departments.demoData.departmentCatalog.config.requiredCases, 55);
    assert.equal(departments.demoData.departmentCatalog.labels?.["nav.postings"], "My rotations");
    assert.ok(departments.demoData.departmentCatalog.academicLogbook?.sections.some((section) => section.name === "Demo teaching"));
    assert.equal(configuration.departments[0].config.requiredCases, 12);
    session.startDemoSession("student");
    assert.equal((await handle("GET", "/api/departments/41/catalog")).config.enabledFeatures.freeTextProcedures, true);
    await assert.rejects(handle("PATCH", "/api/admin/department/catalog/820", { required: 1 }), /demo HOD/);
  });

  it("keeps department sessions separate while switching and restores all starting values on reset", async () => {
    session.startDemoSession("hod");
    await handle("PATCH", "/api/admin/department/catalog/820", { required: 55 });
    departments.setActiveDemoDepartmentId(52);
    assert.equal(departments.demoData.departmentCatalog.config.requiredCases, 13);
    departments.setActiveDemoDepartmentId(41);
    assert.equal(departments.demoData.departmentCatalog.config.requiredCases, 55);
    departments.resetDemoWorkspace();
    assert.equal(departments.demoData.departmentCatalog.config.requiredCases, 12);
  });

  it("removes session data on exit and fetches the latest source configuration on the next entry", async () => {
    await handle("POST", "/api/students/1/case-logs", { supervisorId: 2, diagnosisFinal: "Transient sample" });
    auth.clearSession();
    assert.equal(departments.demoDepartmentProfiles.length, 0);
    assert.equal(browser.sessionStorage.getItem("elogbook-demo-workspace"), null);
    const latest = structuredClone(configuration); latest.departments[0].config.requiredCases = 99;
    let calls = 0;
    globalThis.fetch = (async (_url: any, init: any) => { calls++; assert.equal(init.credentials, "omit"); return { ok: true, json: async () => latest }; }) as any;
    await session.beginDemoSession();
    assert.equal(calls, 1); assert.equal(departments.demoData.departmentCatalog.config.requiredCases, 99);
    assert.ok(!departments.demoData.logs.cases.some((row) => row.diagnosisFinal === "Transient sample"));
  });

  it("restores active demo submissions and HOD changes after a page reload", async () => {
    const created = await handle("POST", "/api/students/1/case-logs", { supervisorId: 2, diagnosisFinal: "Keep until exit" });
    session.startDemoSession("hod");
    await handle("PATCH", "/api/admin/department/catalog/820", { required: 44 });
    const savedWorkspace = browser.sessionStorage.getItem("elogbook-demo-workspace")!;
    departments.clearDemoWorkspace();
    browser.sessionStorage.setItem("elogbook-demo-workspace", savedWorkspace);
    await departments.ensureDemoDepartmentsLoaded();
    assert.equal(departments.demoData.departmentCatalog.config.requiredCases, 44);
    assert.equal(departments.demoData.students.length, 3);
    assert.ok(getSavedCase());
    function getSavedCase() { return departments.getDemoResident(1).logs.cases.some((row) => row.id === created.id); }
    await handle("PATCH", "/api/admin/department/catalog/820", { required: 45 });
    assert.equal((await handle("GET", "/api/departments/41/catalog")).caseCategories[0].required, 45);
  });

  it("derives dashboard gaps from this department and resident rather than fixed Pediatrics examples", async () => {
    const gaps = await handle("GET", "/api/arogya/progress-gaps");
    assert.equal(gaps.gaps.find((gap: any) => gap.label === "Cases").target, 12);
    assert.ok(gaps.gaps.some((gap: any) => gap.label === "Source group: Source procedure 41"));
    assert.ok(!gaps.gaps.some((gap: any) => gap.label.includes("CPR Pediatrics")));
    const dashboard = await handle("GET", "/api/students/1/dashboard");
    assert.equal(dashboard.categories.find((category: any) => category.id === "cases").required, 12);
    assert.ok(dashboard.categories.find((category: any) => category.id === "cases").logged > 0);
  });

  it("can enable dynamic procedure forms within the demo", async () => {
    session.startDemoSession("hod");
    await handle("PATCH", "/api/admin/department/config/settings/dynamicProcedureFields", { value: true, expectedValue: null });
    const catalog = await handle("GET", "/api/departments/41/catalog");
    assert.ok(catalog.procedureFields.some((field: any) => field.id === "patientAge"));
    assert.ok(catalog.competencyLevels.length > 0);
  });

  it("does not resurrect a demo after exiting during a configuration request", async () => {
    auth.clearSession();
    let finish: (value: any) => void = () => {};
    globalThis.fetch = (() => new Promise((resolve) => { finish = resolve; })) as any;
    const pending = session.beginDemoSession();
    auth.clearSession();
    finish({ ok: true, json: async () => configuration });
    await assert.rejects(pending, /ended/);
    assert.equal(auth.getCurrentUser(), null);
    assert.equal(departments.demoDepartmentProfiles.length, 0);
  });

  it("fails visibly when Kannur settings are unavailable and never falls back to old profiles", async () => {
    auth.clearSession();
    globalThis.fetch = (async () => ({ ok: false })) as any;
    await assert.rejects(session.beginDemoSession(), /unavailable/);
    assert.equal(departments.demoDepartmentProfiles.length, 0);
    assert.equal(auth.getCurrentUser(), null);
  });

  it("supports Psychiatry submissions and HOD/faculty review in the disposable workspace", async () => {
    departments.setActiveDemoDepartmentId(63);
    const saved = await handle("POST", "/api/psychiatry/entries/a_cp", { values: { date: "2026-12-03", topic: "Demo presentation", reviewerId: "2" }, rows: [] });
    session.startDemoSession("faculty");
    const reviews = await handle("GET", "/api/psychiatry/reviews");
    assert.ok(reviews.some((entry: any) => entry.id === saved.id));
    await handle("PATCH", `/api/psychiatry/reviews/${saved.id}`, { status: "verified", revision: saved.revision });
    session.startDemoSession("student");
    assert.equal((await handle("GET", "/api/psychiatry/entries"))[0].status, "verified");
  });

  it("retains Psychiatry short-case details and routes the case to its demo unit chief", async () => {
    departments.setActiveDemoDepartmentId(63);
    const saved = await handle("POST", "/api/students/1/case-logs", { supervisorId: 3, patientAge: "25", patientGender: "female",
      diagnosisFinal: "Sample short case", learningPoints: "Demo learning", psychiatryShortCase: {
        seenIn: "OPD", diagnosisCode: "evaluation", additionalDiagnosisCodes: [], tags: [], activities: [], unit: PSYCHIATRY_UNITS[0] } });
    const entry = departments.getDemoResident(1).logs.cases.find((row) => row.id === saved.id);
    assert.equal(entry.supervisorId, 2); assert.equal(entry.patientAge, "25");
    assert.equal(entry.customFields.psychiatryConsultantId, "3");
    assert.equal(entry.customFields.psychiatryUnit, PSYCHIATRY_UNITS[0]);
    assert.equal(entry.learningPoints, "Demo learning");
    session.startDemoSession("faculty");
    await handle("PATCH", `/api/logs/case/${saved.id}/review`, { status: "verified" });
    assert.equal(departments.getDemoResident(1).logs.cases.find((row) => row.id === saved.id).status, "verified");
  });

  it("actually deletes demo cases and saves appraisals instead of reporting a no-op success", async () => {
    const saved = await handle("POST", "/api/students/1/case-logs", { supervisorId: 2, diagnosisFinal: "Delete sample" });
    await handle("DELETE", `/api/students/1/case-logs/${saved.id}`);
    assert.ok(!departments.demoData.logs.cases.some((row) => row.id === saved.id));
    session.startDemoSession("faculty");
    await handle("POST", "/api/appraisals/students/1", { facultyRemarks: "Demo appraisal" });
    assert.equal((await handle("GET", "/api/appraisals/students/1"))[0].facultyRemarks, "Demo appraisal");
    await assert.rejects(handle("POST", "/api/unsupported-demo-operation", {}), /not available/);
  });
});
