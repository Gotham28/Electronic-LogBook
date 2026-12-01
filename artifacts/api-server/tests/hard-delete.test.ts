import { before, after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setup, request, accounts as a, departmentIds, password } from "./support.js";
import { engine, db, usersTable, studentsTable, caseLogsTable, assignmentTypesTable, assignmentsTable, assignmentRecipientsTable, conferencesTable, awardsTable, psychiatryEntriesTable, psychiatryUnitChiefsTable } from "./database.js";
import { and, eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

let runtime: Awaited<ReturnType<typeof setup>>;
let adminAccount: { id: number; token: string };
before(async () => {
  runtime = await setup();
  const hash = await bcrypt.hash(password, 10);
  const [admin] = await db.insert(usersTable).values({
    fullName: "Test Admin Hard Delete", email: "admin-hard-delete@example.test",
    role: "admin", status: "approved", departmentId: null, passwordHash: hash,
  }).returning();
  adminAccount = { id: admin.id, token: jwt.sign({ id: admin.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }) };
});
after(async () => { if (runtime) await new Promise<void>((done) => runtime.server.close(() => done())); await engine.close(); });

// HOD call helper (uses the accounts fixture)
const call = (path: string, who?: keyof typeof a | "admin", method?: string, body?: unknown) => {
  const account = who === "admin" ? { ...adminAccount, role: "admin", email: "admin-hard-delete@example.test", departmentId: 0 }
    : who ? a[who] : undefined;
  return request(runtime.base, path, account as any, method, body);
};

function evidence(t: TestContext, label: string, method: string, path: string, who: string, res: { status: number; body: any }) {
  t.diagnostic(`${label}: ${method} /api${path} as ${who} -> ${res.status} ${JSON.stringify({ message: res.body?.message })}`);
}

// ---------------------------------------------------------------------------
// §11 cases for the REMOVED route DELETE /api/admin/users/:id/hard
// After Part 1 lands, every request hits the router's catch-all and returns
// 404 {"message":"Route not found"}. Until Part 1 lands these tests fail;
// that is intentional per the dispatch brief.
// ---------------------------------------------------------------------------

test("HOD hard-delete removed: unauthenticated request gets 401", async (t) => {
  const path = `/admin/users/${a.student0.id}/hard`;
  const res = await call(path, undefined, "DELETE");
  evidence(t, "unauthenticated", "DELETE", path, "nobody", res);
  assert.equal(res.status, 401);
});

test("HOD hard-delete removed: student gets 403", async (t) => {
  const path = `/admin/users/${a.student0.id}/hard`;
  const res = await call(path, "student0", "DELETE");
  evidence(t, "wrong role (student0)", "DELETE", path, "student0", res);
  assert.equal(res.status, 403);
  // Row must still exist
  const [still] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, a.student0.id));
  assert.ok(still, "student0 must still exist after a refused request");
});

test("HOD hard-delete removed: faculty gets 403", async (t) => {
  const path = `/admin/users/${a.student0.id}/hard`;
  const res = await call(path, "faculty0", "DELETE");
  evidence(t, "wrong role (faculty0)", "DELETE", path, "faculty0", res);
  assert.equal(res.status, 403);
  // Row must still exist
  const [still] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, a.student0.id));
  assert.ok(still, "student0 must still exist after a refused request");
});

test("HOD hard-delete removed: hod0 on own-department student0 gets 404; rows still exist", async (t) => {
  // Seed a case log for student0 so the cascade row-existence check is meaningful
  await db.insert(caseLogsTable).values({
    studentId: a.student0.studentId!,
    date: "2026-10-01",
    patientUhid: "HD-REMOVED-01",
    patientAge: "25",
    patientGender: "male",
    diagnosisProvisional: "Test",
    diagnosisFinal: "Test",
    status: "pending",
  });

  const path = `/admin/users/${a.student0.id}/hard`;
  const res = await call(path, "hod0", "DELETE");
  evidence(t, "hod0 on own-department student0", "DELETE", path, "hod0", res);
  assert.equal(res.status, 404);

  // usersTable row still exists
  const [userRow] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, a.student0.id));
  assert.ok(userRow, "usersTable row for student0 must still exist");
  // studentsTable row still exists
  const [studentRow] = await db.select({ id: studentsTable.id }).from(studentsTable).where(eq(studentsTable.id, a.student0.studentId!));
  assert.ok(studentRow, "studentsTable row for student0 must still exist");
  // seeded case log still exists
  const cases = await db.select().from(caseLogsTable).where(eq(caseLogsTable.studentId, a.student0.studentId!));
  assert.ok(cases.length > 0, "caseLogsTable rows for student0 must still exist");
});

test("HOD hard-delete removed: hod0 on another department's student1 gets 404; row still exists", async (t) => {
  const path = `/admin/users/${a.student1.id}/hard`;
  const res = await call(path, "hod0", "DELETE");
  evidence(t, "hod0 on another department student1", "DELETE", path, "hod0", res);
  assert.equal(res.status, 404);
  const [still] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, a.student1.id));
  assert.ok(still, "student1 must still exist after a refused request");
});

test("HOD hard-delete removed: hod0 on nonexistent id 99999 gets 404", async (t) => {
  const path = `/admin/users/99999/hard`;
  const res = await call(path, "hod0", "DELETE");
  evidence(t, "hod0 on nonexistent id", "DELETE", path, "hod0", res);
  assert.equal(res.status, 404);
});

test("HOD hard-delete removed: hod0 on own-department faculty0 gets 404; row still exists", async (t) => {
  const path = `/admin/users/${a.faculty0.id}/hard`;
  const res = await call(path, "hod0", "DELETE");
  evidence(t, "hod0 on own-department faculty0", "DELETE", path, "hod0", res);
  assert.equal(res.status, 404);
  const [still] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, a.faculty0.id));
  assert.ok(still, "faculty0 must still exist after a refused request");
});

// ---------------------------------------------------------------------------
// HOD soft-deactivate still works (DELETE /admin/users/:id, no /hard suffix)
// ---------------------------------------------------------------------------

test("HOD soft-deactivate: hod0 deactivates own-department student0, status becomes rejected, case log preserved", async (t) => {
  const path = `/admin/users/${a.student0.id}`;
  const res = await call(path, "hod0", "DELETE");
  evidence(t, "hod0 soft-deactivates student0", "DELETE", path, "hod0", res);
  assert.equal(res.status, 200);

  // User status becomes rejected
  const [row] = await db.select({ status: usersTable.status }).from(usersTable).where(eq(usersTable.id, a.student0.id));
  assert.equal(row.status, "rejected");

  // The case log seeded in the removed-route test still exists (soft-deactivate never deletes logs)
  const cases = await db.select().from(caseLogsTable).where(eq(caseLogsTable.studentId, a.student0.studentId!));
  assert.ok(cases.length > 0, "student0's case logs must survive a soft-deactivate");
});

// ---------------------------------------------------------------------------
// Admin hard-delete cascade tests (ported from HOD path; now use
// DELETE /superadmin/users/:id/hard called as a local admin account).
// IDs in the URL are usersTable.id (§4).
// ---------------------------------------------------------------------------

// Port 1: professor cascade across another student's case logs + assignments +
// assignment recipients; assignment type reassigned to the department HOD;
// student kept.
test("admin hard-delete: professor cascade across student records, assignment type reassigned to HOD, student kept", async () => {
  // Use faculty2 and student2 in department index 2
  await db.insert(caseLogsTable).values({
    studentId: a.student2.studentId!,
    reviewedBy: a.faculty2.id,
    date: "2026-09-01",
    patientUhid: "HD-PROF-01",
    patientAge: "30",
    patientGender: "male",
    diagnosisProvisional: "Test",
    diagnosisFinal: "Test",
    status: "verified",
  });

  const [at] = await db.insert(assignmentTypesTable).values({
    departmentId: departmentIds[2],
    name: "Test Assignment Type (admin hard-delete)",
    description: "Test description",
    createdBy: a.faculty2.id,
  }).returning();

  const [assign] = await db.insert(assignmentsTable).values({
    departmentId: departmentIds[2],
    typeId: at.id,
    facultyId: a.faculty2.id,
    title: "Test Assignment (admin hard-delete)",
    instructions: "Test instructions",
    dueAt: new Date("2026-10-01T00:00:00Z"),
  }).returning();

  await db.insert(assignmentRecipientsTable).values({
    assignmentId: assign.id,
    studentId: a.student2.studentId!,
    status: "assigned",
  });

  const res = await call(`/superadmin/users/${a.faculty2.id}/hard`, "admin", "DELETE");
  assert.equal(res.status, 200);
  assert.ok(res.body.message.includes("permanently deleted"));
  assert.equal(res.body.deletedRecords.caseLogs, 1);
  assert.equal(res.body.deletedRecords.assignments, 1);
  assert.equal(res.body.deletedRecords.assignmentRecipients, 1);
  assert.equal(res.body.deletedRecords.users, 1);

  // Case log of student2 was deleted (faculty2 was reviewedBy)
  const cases = await db.select().from(caseLogsTable).where(eq(caseLogsTable.studentId, a.student2.studentId!));
  assert.equal(cases.length, 0, "Other student's clinical record should be deleted");

  // Assignment types preserved and reassigned to HOD of department 2
  const types = await db.select().from(assignmentTypesTable).where(eq(assignmentTypesTable.id, at.id));
  assert.equal(types.length, 1, "Assignment types created by professor should be preserved");
  assert.equal(types[0].createdBy, a.hod2.id, "Assignment type should be reassigned to the HOD");

  const assigns = await db.select().from(assignmentsTable).where(eq(assignmentsTable.facultyId, a.faculty2.id));
  assert.equal(assigns.length, 0);

  const recipients = await db.select().from(assignmentRecipientsTable).where(eq(assignmentRecipientsTable.assignmentId, assign.id));
  assert.equal(recipients.length, 0);

  // User deleted
  const users = await db.select().from(usersTable).where(eq(usersTable.id, a.faculty2.id));
  assert.equal(users.length, 0);

  // student2 still exists
  const students = await db.select().from(studentsTable).where(eq(studentsTable.id, a.student2.studentId!));
  assert.equal(students.length, 1, "The student themselves should NOT be deleted");
});

// Port 2: student with conference and award records
// conferences and awards reference students (and a supervising user). Both delete paths must
// clear them, or the database refuses the delete and the caller sees a 409.
test("admin hard-delete: student with conference and award records", async () => {
  await db.insert(conferencesTable).values({ studentId: a.student21.studentId!, conferenceName: "Synthetic conference",
    role: "attended", date: "2026-03-01", supervisorId: a.faculty1.id });
  await db.insert(awardsTable).values({ studentId: a.student21.studentId!, date: "2026-03-02",
    description: "Synthetic award", supervisorId: a.hod1.id });

  const res = await call(`/superadmin/users/${a.student21.id}/hard`, "admin", "DELETE");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.deletedRecords.conferences, 1);
  assert.equal(res.body.deletedRecords.awards, 1);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, a.student21.id))).length, 0);
});

// Port 3: professor who supervised or reviewed a conference
test("admin hard-delete: professor who supervised or reviewed a conference", async () => {
  await db.insert(conferencesTable).values({ studentId: a.student1.studentId!, conferenceName: "Supervised conference",
    role: "presented", date: "2026-03-03", supervisorId: a.faculty21.id, reviewedBy: a.faculty21.id, status: "verified" });

  const res = await call(`/superadmin/users/${a.faculty21.id}/hard`, "admin", "DELETE");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.deletedRecords.conferences, 1);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, a.faculty21.id))).length, 0);
});

// Port 4: unit chief and reviewer hard-delete is blocked (409), while consultant_id / previous_verified_by / updated_by alone are cleared (200)
test("admin hard-delete: unit chief and reviewer blocked with 409; consultant_id and previous_verified_by cleared with 200", async () => {
  await db.insert(psychiatryUnitChiefsTable).values([
    { departmentId: departmentIds[0], unit: "Unit 1", userId: a.faculty0.id, updatedBy: a.faculty20.id },
    { departmentId: departmentIds[0], unit: "Unit 2", userId: a.faculty20.id, updatedBy: a.hod0.id },
  ]);

  const [entry] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: a.student20.studentId!,
    section: "long",
    month: "2026-10",
    reviewerId: a.faculty0.id,
    consultantId: a.faculty20.id,
    previousVerifiedBy: a.faculty20.id,
    previousVerifiedAt: new Date("2026-10-15T10:00:00.000Z"),
    status: "pending",
    values: { age: "28", sex: "Female", month: "2026-10", unit: "Unit 1" },
    diagnosisRows: [],
  }).returning();

  // Deleting Unit 1 chief (also reviewerId on entry) -> 409 with counts; entries, chief row, and user survive
  const chiefBlocked = await call(`/superadmin/users/${a.faculty0.id}/hard`, "admin", "DELETE");
  assert.equal(chiefBlocked.status, 409, JSON.stringify(chiefBlocked.body));
  assert.equal(chiefBlocked.body.message, "This faculty member is a Psychiatry unit chief or reviewer on Psychiatry entries. Reassign the unit chief and pending entries before deleting the account.");
  assert.deepEqual(chiefBlocked.body.conflicts, { psychiatryEntries: 1, unitChiefAssignments: 1 });
  assert.equal((await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, entry.id))).length, 1);
  assert.equal((await db.select().from(psychiatryUnitChiefsTable).where(and(
    eq(psychiatryUnitChiefsTable.departmentId, departmentIds[0]),
    eq(psychiatryUnitChiefsTable.unit, "Unit 1"),
  ))).length, 1);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, a.faculty0.id))).length, 1);

  // Deleting Unit 2 chief (faculty20) while still assigned -> 409 with counts
  const unit2Blocked = await call(`/superadmin/users/${a.faculty20.id}/hard`, "admin", "DELETE");
  assert.equal(unit2Blocked.status, 409, JSON.stringify(unit2Blocked.body));
  assert.deepEqual(unit2Blocked.body.conflicts, { psychiatryEntries: 0, unitChiefAssignments: 1 });
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, a.faculty20.id))).length, 1);

  // After removing Unit 2 chief assignment, faculty20 only has consultantId, previousVerifiedBy, and updatedBy -> 200
  await db.delete(psychiatryUnitChiefsTable).where(and(
    eq(psychiatryUnitChiefsTable.departmentId, departmentIds[0]),
    eq(psychiatryUnitChiefsTable.unit, "Unit 2"),
  ));

  const res = await call(`/superadmin/users/${a.faculty20.id}/hard`, "admin", "DELETE");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.deletedRecords.users, 1);

  const [entryAfter] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, entry.id));
  assert.ok(entryAfter, "psychiatry_entries row assigned to another reviewer must survive");
  assert.equal(entryAfter.consultantId, null);
  assert.equal(entryAfter.previousVerifiedBy, null);

  const [unit1Chief] = await db.select().from(psychiatryUnitChiefsTable).where(and(
    eq(psychiatryUnitChiefsTable.departmentId, departmentIds[0]),
    eq(psychiatryUnitChiefsTable.unit, "Unit 1"),
  ));
  assert.ok(unit1Chief, "other unit chief assignment must survive");
  assert.equal(unit1Chief.updatedBy, null, "updated_by referencing deleted professor must be nulled");

  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, a.faculty20.id))).length, 0);
});

test("admin hard-delete: professor who is only reviewedBy on a verified psychiatry entry gets 409 and entry is unchanged", async () => {
  const [verifiedEntry] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[1],
    studentId: a.student1.studentId!,
    section: "cl",
    month: "2026-09",
    reviewerId: a.hod1.id,
    reviewedBy: a.faculty1.id,
    reviewedAt: new Date("2026-09-20T10:00:00.000Z"),
    status: "verified",
    values: { month: "2026-09" },
    diagnosisRows: [],
  }).returning();

  const res = await call(`/superadmin/users/${a.faculty1.id}/hard`, "admin", "DELETE");
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.message, "This faculty member is a Psychiatry unit chief or reviewer on Psychiatry entries. Reassign the unit chief and pending entries before deleting the account.");
  assert.deepEqual(res.body.conflicts, { psychiatryEntries: 1, unitChiefAssignments: 0 });

  const [entryAfter] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, verifiedEntry.id));
  assert.ok(entryAfter, "verified psychiatry entry must still exist");
  assert.equal(entryAfter.status, "verified");
  assert.equal(entryAfter.reviewedBy, a.faculty1.id);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, a.faculty1.id))).length, 1);
});
