// POST /api/logs/batch-verify (R5b). §11 evidence, with every request and response printed:
//   a. unauthenticated                       -> 401
//   b/c/d. wrong owner, department, or mixed  -> 403, nothing written
//   e. nonexistent id                        -> 403, body identical to b (SEC-34, not 404)
//   f/g. correct supervisor / HOD            -> 200
// A 404 from this route means "all yours, none still pending" (h). All data is synthetic.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { and, eq } from "drizzle-orm";
import { setup, request, accounts as a } from "./support.js";
import {
  engine, db, usersTable, auditTable, caseLogsTable, procedureLogsTable, academicLogsTable,
  conferencesTable, clinicalWorkLogsTable, procedureTypesTable,
} from "./database.js";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => { runtime = await setup(); });
after(async () => { if (runtime) await new Promise<void>((done) => runtime.server.close(() => done())); await engine.close(); });

const DENIED = { message: "Log not found or not assigned to you" };
const NONEXISTENT_ID = 999999999;

type LogType = "case" | "procedure" | "academic" | "conference" | "clinical_work";
type Item = { logType: LogType; logId: number };

const tables = {
  case: { table: caseLogsTable, tableName: "case_logs" },
  procedure: { table: procedureLogsTable, tableName: "procedure_logs" },
  academic: { table: academicLogsTable, tableName: "academic_logs" },
  conference: { table: conferencesTable, tableName: "conferences" },
  clinical_work: { table: clinicalWorkLogsTable, tableName: "clinical_work_logs" },
} as const;

async function send(label: string, who: string | undefined, body: unknown) {
  const actor = who ? a[who] : undefined;
  const response = await request(runtime.base, "/logs/batch-verify", actor, "POST", body);
  console.info(label, "POST /api/logs/batch-verify actor", who ? `${who}#${actor!.id}` : "anonymous",
    "request", JSON.stringify(body), "->", response.status, JSON.stringify(response.body));
  return response;
}

// Creates one pending entry for a student, assigned to a supervisor.
async function entry(logType: LogType, student = "student0", supervisor = "faculty0"): Promise<Item> {
  const owner = { studentId: a[student].studentId!, supervisorId: a[supervisor].id, date: "2026-09-01" };
  let row: { id: number };
  if (logType === "case") {
    [row] = await db.insert(caseLogsTable).values({ ...owner, patientAge: "30", patientGender: "other",
      diagnosisFinal: "Synthetic batch fixture" }).returning();
  } else if (logType === "procedure") {
    const [type] = await db.select().from(procedureTypesTable)
      .where(eq(procedureTypesTable.departmentId, a[student].departmentId));
    [row] = await db.insert(procedureLogsTable).values({ ...owner, procedureTypeId: type.id, procedureGroup: type.group,
      procedureName: type.name, patientUhid: "fixture", patientAge: "30", competencyLevel: "observed" }).returning();
  } else if (logType === "academic") {
    [row] = await db.insert(academicLogsTable).values({ ...owner, activityType: "discussion-0", topic: "Synthetic topic",
      facultyRemarks: "Synthetic earlier remark", facultyGrade: "B" }).returning();
  } else if (logType === "conference") {
    [row] = await db.insert(conferencesTable).values({ ...owner, conferenceName: "Synthetic meeting", role: "attended" }).returning();
  } else {
    [row] = await db.insert(clinicalWorkLogsTable).values({ ...owner, category: "Synthetic category", patientAge: "30",
      patientSex: "other", caseNumber: "SYN-1" }).returning();
  }
  return { logType, logId: row.id };
}

async function stored(item: Item): Promise<any> {
  const { table } = tables[item.logType];
  const [row] = await db.select().from(table as typeof conferencesTable).where(eq((table as typeof conferencesTable).id, item.logId));
  return row;
}

async function assertStatus(items: Item[], status: string) {
  for (const item of items) assert.equal((await stored(item)).status, status, `${item.logType} ${item.logId}`);
}

const auditCount = async () => (await db.select({ id: auditTable.id }).from(auditTable)).length;

const auditRows = (item: Item) => db.select().from(auditTable).where(and(
  eq(auditTable.tableName, tables[item.logType].tableName), eq(auditTable.recordId, String(item.logId))));

const outcomes = (items: Item[], outcome: string) => items.map((item) => ({ ...item, outcome }));

test("a. unauthenticated request is 401 and writes nothing", async () => {
  const item = await entry("case");
  const response = await send("[a 401]", undefined, { items: [item] });
  assert.equal(response.status, 401);
  await assertStatus([item], "pending");
});

test("b. a professor in the same department who is not the supervisor is 403", async () => {
  const item = await entry("case");
  const response = await send("[b 403 wrong owner]", "faculty20", { items: [item] });
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, DENIED);
  await assertStatus([item], "pending");
});

test("c. an HOD of another department is 403", async () => {
  const item = await entry("case");
  const response = await send("[c 403 wrong department]", "hod1", { items: [item] });
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, DENIED);
  await assertStatus([item], "pending");
});

test("c2. being named supervisor does not cross the department boundary", async () => {
  const item = await entry("case", "student1", "faculty0");
  const response = await send("[c2 403 supervisor, foreign student]", "faculty0", { items: [item] });
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, DENIED);
  await assertStatus([item], "pending");
});

test("d. one entry that is not the caller's rejects the whole batch", async () => {
  const items = [await entry("case"), await entry("conference"), await entry("case", "student0", "faculty20")];
  const auditBefore = await auditCount();
  const response = await send("[d 403 mixed batch]", "faculty0", { items });
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, DENIED);
  await assertStatus(items, "pending");
  assert.equal(await auditCount(), auditBefore);
});

test("e. a nonexistent id is indistinguishable from someone else's entry (SEC-34)", async () => {
  const foreign = await entry("case");
  const wrongOwner = await send("[e reference: wrong owner]", "faculty20", { items: [foreign] });
  const nonexistent = await send("[e 403 nonexistent]", "faculty0", { items: [{ logType: "case", logId: NONEXISTENT_ID }] });
  assert.equal(nonexistent.status, 403);
  assert.deepEqual(nonexistent.body, wrongOwner.body);
});

let verifiedByFaculty: Item[];

test("f. the supervisor verifies all five log types, with one audit row each", async () => {
  const items = [await entry("case"), await entry("procedure"), await entry("academic"),
    await entry("conference"), await entry("clinical_work")];
  const auditBefore = await auditCount();
  const response = await send("[f 200 supervisor]", "faculty0", { items });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { verifiedCount: 5, results: outcomes(items, "verified") });
  assert.equal(await auditCount(), auditBefore + 5);
  for (const item of items) {
    const row = await stored(item);
    assert.equal(row.status, "verified", item.logType);
    assert.equal(row.reviewedBy, a.faculty0.id);
    assert.ok(row.reviewedAt);
    assert.equal(row.facultyRemarks, null);
    if (item.logType === "academic") assert.equal(row.facultyGrade, null);
    if (item.logType === "procedure") assert.equal(row.facultyVerifiedLevel, null);
    const audit = await auditRows(item);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, "UPDATE");
    assert.equal(audit[0].performedById, a.faculty0.id);
    assert.deepEqual(audit[0].beforeState, { status: "pending" });
    assert.deepEqual(audit[0].afterState, { status: "verified", source: "batch_verify" });
  }
  verifiedByFaculty = items;
});

test("g. the HOD verifies a department entry supervised by someone else", async () => {
  const item = await entry("case");
  const response = await send("[g 200 HOD]", "hod0", { items: [item] });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { verifiedCount: 1, results: outcomes([item], "verified") });
  assert.equal((await stored(item)).reviewedBy, a.hod0.id);
  assert.equal((await auditRows(item))[0].performedById, a.hod0.id);
});

test("h. entries already reviewed are 404 when nothing is pending, not_pending otherwise", async () => {
  const auditBefore = await auditCount();
  const again = await send("[h 404 none pending]", "faculty0", { items: verifiedByFaculty });
  assert.equal(again.status, 404);
  assert.deepEqual(again.body, { message: "Log not found" });
  assert.equal(await auditCount(), auditBefore);

  const done = verifiedByFaculty[0];
  const reviewedAt = (await stored(done)).reviewedAt;
  const fresh = await entry("case");
  const mixed = await send("[h 200 not_pending + verified]", "faculty0", { items: [done, fresh] });
  assert.equal(mixed.status, 200);
  assert.deepEqual(mixed.body, { verifiedCount: 1, results: [{ ...done, outcome: "not_pending" }, { ...fresh, outcome: "verified" }] });
  assert.deepEqual((await stored(done)).reviewedAt, reviewedAt);
  assert.equal((await auditRows(done)).length, 1);
});

test("h2. soft-deleted entries are never verified", async () => {
  const deletedCase = await entry("case");
  const deletedWork = await entry("clinical_work");
  await db.update(caseLogsTable).set({ deletedAt: new Date() }).where(eq(caseLogsTable.id, deletedCase.logId));
  await db.update(clinicalWorkLogsTable).set({ deletedAt: new Date() }).where(eq(clinicalWorkLogsTable.id, deletedWork.logId));
  // Same answers as the single-item review: a deleted case is "not pending", a deleted clinical work is not found.
  const caseResponse = await send("[h2 404 deleted case]", "faculty0", { items: [deletedCase] });
  assert.equal(caseResponse.status, 404);
  const workResponse = await send("[h2 403 deleted clinical work]", "faculty0", { items: [deletedWork] });
  assert.equal(workResponse.status, 403);
  assert.deepEqual(workResponse.body, DENIED);
  await assertStatus([deletedCase, deletedWork], "pending");
});

test("i. procedures under a completion policy are left for individual review", async () => {
  const [adminRow] = await db.insert(usersTable).values({ fullName: "Fixture admin", email: "batch-admin@example.test",
    role: "admin", status: "approved", passwordHash: "unused" }).returning();
  const admin = { id: adminRow.id, departmentId: 0, role: "admin", email: adminRow.email,
    token: jwt.sign({ id: adminRow.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }) };
  const enrolment = await request(runtime.base, `/superadmin/departments/${a.student2.departmentId}/completion-enrolment`, admin, "POST", {});
  assert.equal(enrolment.status, 200, "fixture: department 2 enrolled");
  const [type] = await db.select().from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, a.student2.departmentId));
  const policy = await request(runtime.base, "/completion/policy", a.hod2, "POST", {
    expectedVersion: 1, cohort: "2026", effectiveFrom: "2026-01-01",
    schedule: { startMonth: "2026-01", endMonth: "2026-01", timezone: "Asia/Kolkata",
      coverage: ["cases", "procedures", "academics", "assessments", "conferences", "certifications", "postings", "appraisals", "thesis"],
      mandatoryEvidence: ["procedures"], allowRoleCorrection: true, emptyMonths: "require_entries",
      monthlySigner: "assigned_mentor", finalSigner: "department_hod", exemptMonths: [] },
    targets: [{ id: type.id, required: 1, roles: ["performed_independently"] }],
  });
  assert.equal(policy.status, 200, "fixture: completion policy published");

  const procedure = await entry("procedure", "student2", "faculty2");
  const caseItem = await entry("case", "student2", "faculty2");
  const response = await send("[i 200 procedure gate]", "faculty2", { items: [procedure, caseItem] });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { verifiedCount: 1,
    results: [{ ...procedure, outcome: "needs_individual_review" }, { ...caseItem, outcome: "verified" }] });
  await assertStatus([procedure], "pending");
  await assertStatus([caseItem], "verified");
  assert.equal((await auditRows(procedure)).length, 0);

  const onlyProcedure = await send("[i 200 procedure only, HOD]", "hod2", { items: [procedure] });
  assert.equal(onlyProcedure.status, 200);
  assert.deepEqual(onlyProcedure.body, { verifiedCount: 0, results: outcomes([procedure], "needs_individual_review") });
  await assertStatus([procedure], "pending");
});

test("j. role and request validation", async () => {
  const item = await entry("case");
  const student = await send("[j 403 student role]", "student0", { items: [item] });
  assert.equal(student.status, 403);

  const tooMany = Array.from({ length: 51 }, (_, index) => ({ logType: "case", logId: index + 1 }));
  const invalid: Array<[string, unknown]> = [
    ["empty", { items: [] }],
    ["51 items", { items: tooMany }],
    ["duplicate", { items: [item, item] }],
    ["unknown logType", { items: [{ logType: "leave", logId: item.logId }] }],
    ["non-integer id", { items: [{ logType: "case", logId: 1.5 }] }],
    ["string id", { items: [{ logType: "case", logId: String(item.logId) }] }],
    ["extra item key", { items: [{ ...item, status: "rejected" }] }],
    ["extra body key", { items: [item], comments: "x" }],
  ];
  for (const [name, body] of invalid) {
    const response = await send(`[j 400 ${name}]`, "faculty0", body);
    assert.equal(response.status, 400, name);
    if (name === "duplicate") assert.deepEqual(response.body, { message: "Duplicate entries in batch" });
  }
  await assertStatus([item], "pending");
});

test("j2. exactly 50 entries are accepted", async () => {
  const items: Item[] = [];
  for (let index = 0; index < 50; index++) items.push(await entry("case"));
  const response = await request(runtime.base, "/logs/batch-verify", a.faculty0, "POST", { items });
  console.info("[j2 200 fifty items] actor faculty0 ->", response.status, "verifiedCount", response.body.verifiedCount);
  assert.equal(response.status, 200);
  assert.equal(response.body.verifiedCount, 50);
  await assertStatus(items, "verified");
});

test("k. a failure while writing audit rows rolls the verification back", async (t) => {
  const items = [await entry("case"), await entry("conference")];
  const auditBefore = await auditCount();
  const original = db.transaction.bind(db);
  t.mock.method(db, "transaction", ((work: (tx: any) => Promise<unknown>) => original(async (tx) => {
    t.mock.method(tx, "insert", () => { throw new Error("forced audit failure"); });
    return work(tx);
  })) as typeof db.transaction);
  const response = await send("[k 500 rollback]", "faculty0", { items });
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { message: "Internal server error" });
  await assertStatus(items, "pending");
  assert.equal(await auditCount(), auditBefore);
});
