import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds } from "./support.js";
import { engine, db, studentsTable, usersTable, auditTable } from "./database.js";

let runtime: Awaited<ReturnType<typeof setup>>;
let otherDepartmentResponse: { status: number; body: any } | undefined;

before(async () => {
  runtime = await setup();
});

after(async () => {
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

type TestResponse = { status: number; body: any; headers: Headers };
const call = (path: string, who?: keyof typeof a, method = "GET", body?: unknown, headers = {}) =>
  request(runtime.base, path, who ? a[who] : undefined, method, body, headers) as Promise<TestResponse>;

async function resetStudentJoiningDate(userId: number, dateOfJoining = "2026-01-01") {
  await db.update(studentsTable).set({ dateOfJoining }).where(eq(studentsTable.userId, userId));
}

async function getStudentJoiningDate(userId: number): Promise<string> {
  const [row] = await db
    .select({ dateOfJoining: studentsTable.dateOfJoining })
    .from(studentsTable)
    .where(eq(studentsTable.userId, userId));
  assert.ok(row, `Expected students row for userId ${userId}`);
  return row.dateOfJoining;
}

test("unauthenticated request returns 401", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const auditFilter = and(
    eq(auditTable.tableName, "students"),
    eq(auditTable.recordId, String(a.student0.studentId)),
  );
  const beforeAuditCount = (await db.select({ id: auditTable.id }).from(auditTable).where(auditFilter)).length;
  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2025-06-15" };
  const res = await call(path, undefined, "PATCH", payload);
  t.diagnostic(`EVIDENCE unauthenticated | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.status, 401);
  assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");
  const afterAuditCount = (await db.select({ id: auditTable.id }).from(auditTable).where(auditFilter)).length;
  assert.equal(afterAuditCount, beforeAuditCount);
});

test("HOD of another department returns 403 and leaves database unchanged", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2025-06-15" };
  const res = await call(path, "hod1", "PATCH", payload);
  otherDepartmentResponse = { status: res.status, body: res.body };
  t.diagnostic(`EVIDENCE other department HOD | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.status, 403);
  assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");
});

test("HOD of own department updates date of joining and persists it", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2025-06-15" };
  const res = await call(path, "hod0", "PATCH", payload);
  t.diagnostic(`EVIDENCE own department HOD | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { id: a.student0.id, dateOfJoining: "2025-06-15" });
  assert.equal(await getStudentJoiningDate(a.student0.id), "2025-06-15");
  await resetStudentJoiningDate(a.student0.id);
});

test("nonexistent student id returns 403 identical to other-department response", async (t) => {
  if (!otherDepartmentResponse) {
    const otherRes = await call(`/admin/students/${a.student0.id}/date-of-joining`, "hod1", "PATCH", { dateOfJoining: "2025-06-15" });
    otherDepartmentResponse = { status: otherRes.status, body: otherRes.body };
  }
  const path = "/admin/students/999999/date-of-joining";
  const payload = { dateOfJoining: "2025-06-15" };
  const res = await call(path, "hod0", "PATCH", payload);
  t.diagnostic(`EVIDENCE nonexistent id | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.status, 403);
  assert.equal(res.status, otherDepartmentResponse.status);
  assert.deepEqual(res.body, otherDepartmentResponse.body);
});

test("non-student target in own department returns 403 identical to nonexistent id", async (t) => {
  const nonexistent = await call("/admin/students/999999/date-of-joining", "hod0", "PATCH", { dateOfJoining: "2025-06-15" });
  const path = `/admin/students/${a.faculty0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2025-06-15" };
  const res = await call(path, "hod0", "PATCH", payload);
  t.diagnostic(`EVIDENCE non-student target | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, nonexistent.body);
});

test("non-HOD roles (student and professor) return 403 and leave database unchanged", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2025-06-15" };

  const studentRes = await call(path, "student0", "PATCH", payload);
  t.diagnostic(`EVIDENCE non-HOD student | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${studentRes.status} ${JSON.stringify(studentRes.body)}`);
  assert.equal(studentRes.status, 403);
  assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");

  const facultyRes = await call(path, "faculty0", "PATCH", payload);
  t.diagnostic(`EVIDENCE non-HOD faculty | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${facultyRes.status} ${JSON.stringify(facultyRes.body)}`);
  assert.equal(facultyRes.status, 403);
  assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");
});

test("invalid dates and malformed payloads return 400 and leave database unchanged", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const invalidPayloads: Array<{ label: string; body: unknown }> = [
    { label: "invalid calendar date", body: { dateOfJoining: "2026-02-30" } },
    { label: "non-date string", body: { dateOfJoining: "not-a-date" } },
    { label: "missing dateOfJoining", body: {} },
    { label: "extra unknown key", body: { dateOfJoining: "2025-06-15", unexpected: true } },
  ];

  for (const item of invalidPayloads) {
    const res = await call(path, "hod0", "PATCH", item.body);
    t.diagnostic(`EVIDENCE ${item.label} | PATCH /api${path} | body ${JSON.stringify(item.body)} | -> ${res.status} ${JSON.stringify(res.body)}`);
    assert.equal(res.status, 400);
    assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");
  }
});

test("future date returns 400 for own department and 403 for another department", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2999-01-01" };

  const ownDeptRes = await call(path, "hod0", "PATCH", payload);
  t.diagnostic(`EVIDENCE future date own department | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${ownDeptRes.status} ${JSON.stringify(ownDeptRes.body)}`);
  assert.equal(ownDeptRes.status, 400);
  assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");

  const otherDeptRes = await call(path, "hod1", "PATCH", payload);
  t.diagnostic(`EVIDENCE future date other department | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${otherDeptRes.status} ${JSON.stringify(otherDeptRes.body)}`);
  assert.equal(otherDeptRes.status, 403);
  assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");
});

test("ID systems: updating usersTable.id only modifies matching studentsTable.userId row", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const beforeRows = await db.select().from(studentsTable).orderBy(asc(studentsTable.id));
  const collidingRowBefore = beforeRows.find((row) => row.id === a.student0.id);
  assert.ok(collidingRowBefore, "Expected a students row with studentsTable.id equal to a.student0.id");
  assert.notEqual(collidingRowBefore.userId, a.student0.id);

  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2025-06-15" };
  const res = await call(path, "hod0", "PATCH", payload);
  t.diagnostic(`EVIDENCE id systems check | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.status, 200);

  const afterRows = await db.select().from(studentsTable).orderBy(asc(studentsTable.id));
  assert.equal(afterRows.length, beforeRows.length);
  for (let i = 0; i < beforeRows.length; i++) {
    if (beforeRows[i].userId === a.student0.id) {
      assert.equal(afterRows[i].dateOfJoining, "2025-06-15");
      assert.deepEqual({ ...afterRows[i], dateOfJoining: beforeRows[i].dateOfJoining }, beforeRows[i]);
    } else {
      assert.deepEqual(afterRows[i], beforeRows[i]);
    }
  }
  const collidingRowAfter = afterRows.find((row) => row.id === a.student0.id);
  assert.deepEqual(collidingRowAfter, collidingRowBefore);

  await resetStudentJoiningDate(a.student0.id);
});

test("audit row is written only when date of joining actually changes", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const path = `/admin/students/${a.student0.id}/date-of-joining`;
  const payload = { dateOfJoining: "2025-06-15" };

  const beforeAuditIds = new Set((await db.select({ id: auditTable.id }).from(auditTable)).map((row) => row.id));
  const changedRes = await call(path, "hod0", "PATCH", payload);
  t.diagnostic(`EVIDENCE audit on change | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${changedRes.status} ${JSON.stringify(changedRes.body)}`);
  assert.equal(changedRes.status, 200);

  const afterChangeAudits = await db.select().from(auditTable);
  const newAudits = afterChangeAudits.filter((row) => !beforeAuditIds.has(row.id));
  assert.equal(newAudits.length, 1);
  assert.equal(newAudits[0].tableName, "students");
  assert.equal(newAudits[0].recordId, String(a.student0.studentId));
  assert.equal(newAudits[0].action, "UPDATE");
  assert.equal(newAudits[0].performedById, a.hod0.id);
  assert.deepEqual(newAudits[0].beforeState, {
    eventType: "date_of_joining_change",
    userId: a.student0.id,
    dateOfJoining: "2026-01-01",
  });
  assert.deepEqual(newAudits[0].afterState, {
    eventType: "date_of_joining_change",
    userId: a.student0.id,
    dateOfJoining: "2025-06-15",
  });

  const unchangedRes = await call(path, "hod0", "PATCH", payload);
  t.diagnostic(`EVIDENCE no audit when unchanged | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${unchangedRes.status} ${JSON.stringify(unchangedRes.body)}`);
  assert.equal(unchangedRes.status, 200);
  assert.equal((await db.select({ id: auditTable.id }).from(auditTable)).length, afterChangeAudits.length);

  const otherDeptFail = await call(path, "hod1", "PATCH", { dateOfJoining: "2025-05-01" });
  assert.equal(otherDeptFail.status, 403);
  const futureFail = await call(path, "hod0", "PATCH", { dateOfJoining: "2999-01-01" });
  assert.equal(futureFail.status, 400);
  const invalidFail = await call(path, "hod0", "PATCH", { dateOfJoining: "2026-02-30" });
  assert.equal(invalidFail.status, 400);
  assert.equal((await db.select({ id: auditTable.id }).from(auditTable)).length, afterChangeAudits.length);

  await resetStudentJoiningDate(a.student0.id);
});

test("GET /admin/roster returns dateOfJoining and excludes other departments", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  const path = "/admin/roster";
  const res = await call(path, "hod0", "GET");
  t.diagnostic(`EVIDENCE roster dateOfJoining | GET /api${path} | body undefined | -> ${res.status} ${JSON.stringify({ studentCount: res.body?.students?.length, sampleDateOfJoining: res.body?.students?.[0]?.dateOfJoining })}`);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.students));
  assert.ok(res.body.students.length > 0);
  for (const student of res.body.students) {
    assert.equal(typeof student.dateOfJoining, "string");
    assert.match(student.dateOfJoining, /^\d{4}-\d{2}-\d{2}$/);
  }
  const ownStudent = res.body.students.find((student: any) => student.id === a.student0.id);
  assert.ok(ownStudent);
  assert.equal(ownStudent.dateOfJoining, "2026-01-01");

  const otherDeptStudents = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(eq(usersTable.role, "student"), eq(usersTable.departmentId, departmentIds[1])));
  assert.ok(otherDeptStudents.length > 0);
  const otherDeptIds = new Set(otherDeptStudents.map((row) => row.id));
  for (const student of res.body.students) {
    assert.equal(otherDeptIds.has(student.id), false);
  }
});

test("department changes between the pre-read and the UPDATE: zero rows updated returns the collapsed 403 with no write and no audit", async (t) => {
  await resetStudentJoiningDate(a.student0.id);
  if (!otherDepartmentResponse) {
    const otherRes = await call(`/admin/students/${a.student0.id}/date-of-joining`, "hod1", "PATCH", { dateOfJoining: "2025-06-15" });
    otherDepartmentResponse = { status: otherRes.status, body: otherRes.body };
  }
  const expectedOtherDepartment = otherDepartmentResponse;

  const [studentUser] = await db
    .select({ departmentId: usersTable.departmentId })
    .from(usersTable)
    .where(eq(usersTable.id, a.student0.id))
    .limit(1);
  assert.ok(studentUser, `Expected users row for student0 (${a.student0.id})`);
  const originalDepartmentId = studentUser.departmentId;
  assert.equal(originalDepartmentId, departmentIds[0]);

  const auditFilter = and(
    eq(auditTable.tableName, "students"),
    eq(auditTable.recordId, String(a.student0.studentId)),
  );
  const beforeAuditCount = (await db.select({ id: auditTable.id }).from(auditTable).where(auditFilter)).length;

  const original = db.transaction.bind(db);
  const transactionMock = t.mock.method(
    db,
    "transaction",
    async (...args: Parameters<typeof original>) => {
      await db
        .update(usersTable)
        .set({ departmentId: departmentIds[1] })
        .where(eq(usersTable.id, a.student0.id));
      return original(...args);
    },
  );

  try {
    const path = `/admin/students/${a.student0.id}/date-of-joining`;
    const payload = { dateOfJoining: "2025-06-15" };
    const res = await call(path, "hod0", "PATCH", payload);
    t.diagnostic(`EVIDENCE zero rows updated after department change | PATCH /api${path} | body ${JSON.stringify(payload)} | -> ${res.status} ${JSON.stringify(res.body)}`);
    assert.equal(res.status, 403);
    assert.equal(res.status, expectedOtherDepartment.status);
    assert.deepEqual(res.body, expectedOtherDepartment.body);
    assert.equal(await getStudentJoiningDate(a.student0.id), "2026-01-01");
    const afterAuditCount = (await db.select({ id: auditTable.id }).from(auditTable).where(auditFilter)).length;
    assert.equal(afterAuditCount, beforeAuditCount);
    assert.equal(transactionMock.mock.callCount(), 1);
  } finally {
    transactionMock.mock.restore();
    await db
      .update(usersTable)
      .set({ departmentId: originalDepartmentId })
      .where(eq(usersTable.id, a.student0.id));
    await resetStudentJoiningDate(a.student0.id);
  }
});
