import { before, after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { setup, request, accounts, departmentIds } from "./support.js";
import { db, collegesTable, departmentsTable, departmentConfigsTable, departmentLabelOverridesTable,
  departmentLogbookSectionsTable, getTestCollegeId } from "./database.js";

describe("Public Kannur demo configuration", () => {
  let server: any;
  let base: string;
  before(async () => {
    ({ server, base } = await setup());
    const [other] = await db.insert(collegesTable).values({ name: "Other College", code: "demo-other-college" }).returning();
    await db.insert(departmentsTable).values({ collegeId: other.id, name: "Private other department", code: "TEST-0" });
    await db.insert(departmentsTable).values({ collegeId: await getTestCollegeId(), name: "Hidden mirror", code: "DEMO-MIRROR",
      isTest: true, configSourceDepartmentId: departmentIds[0] });
    await db.update(departmentConfigsTable).set({ enabledFeatures: { freeTextProcedures: true, studentNavOrder: ["/postings", "/cases"], privateString: "must-not-be-public", privateObject: { internal: true } } as any,
      caseLogFields: [{ key: "learning", label: "Learning", type: "text" }] }).where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
    await db.insert(departmentLabelOverridesTable).values({ departmentId: departmentIds[0], key: "nav.postings", value: "Rotations" });
    await db.insert(departmentLogbookSectionsTable).values({ departmentId: departmentIds[0], value: "local-seminar",
      definition: { name: "Local seminar", categoryId: "teaching-learning", sortOrder: 1, years: [1, 2, 3], topicLabel: "Topic",
        multilineTopic: false, fields: [], archived: false, required: 3, period: "total" } });
  });
  after(() => server?.close());

  it("publishes only Kannur real departments and explicitly selected configuration fields", async () => {
    const result = await request(base, "/demo/departments");
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.body.sourceCollege.code, "kannur-medical-college");
    assert.ok(!result.body.departments.some((item: any) => ["Private other department", "Hidden mirror"].includes(item.department.name)));
    const snapshot = result.body.departments.find((item: any) => item.department.id === departmentIds[0]);
    assert.equal(snapshot.config.requiredCases, 7);
    assert.equal(snapshot.config.enabledFeatures.freeTextProcedures, true);
    assert.deepEqual(snapshot.config.enabledFeatures.studentNavOrder, ["/postings", "/cases"]);
    assert.equal(snapshot.config.caseLogFields[0].key, "learning");
    assert.equal(snapshot.procedures[0].name, "Test procedure 0");
    assert.equal(snapshot.labels["nav.postings"], "Rotations");
    assert.ok(snapshot.logbookSections.sections.some((section: any) => section.value === "local-seminar"));
    assert.ok(snapshot.academicLogbook.sections.some((section: any) => section.value === "local-seminar"));
    const serialized = JSON.stringify(result.body);
    for (const privateField of ["passwordHash", "email", "userId", "createdBy", "studentId", "caseLogs", "leaveRecords", "reviewedBy"]) {
      assert.ok(!serialized.includes(`"${privateField}"`), `Must not publish ${privateField}`);
    }
    assert.ok(!serialized.includes(accounts.hod0.email));
    assert.ok(!serialized.includes("must-not-be-public"));
    assert.ok(!serialized.includes("privateObject"));
    assert.deepEqual(Object.keys(snapshot.department).sort(), ["code", "id", "name"]);
  });

  it("reads fresh HOD configuration on the next load without changing the source", async () => {
    await db.update(departmentConfigsTable).set({ requiredCases: 321 }).where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
    const response = await request(base, "/demo/departments");
    assert.equal(response.body.departments.find((item: any) => item.department.id === departmentIds[0]).config.requiredCases, 321);
    const [saved] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
    assert.equal(saved.requiredCases, 321);
  });

  it("does not permit writes or a request-selected source college", async () => {
    assert.equal((await request(base, "/demo/departments?collegeId=999")).status, 400);
    const write = await request(base, "/demo/departments", undefined, "POST", { requiredCases: 1 });
    assert.equal(write.status, 405);
    const [saved] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
    assert.equal(saved.requiredCases, 321);
    assert.equal((await request(base, `/departments/${departmentIds[0]}/catalog`)).status, 401);
  });
});
