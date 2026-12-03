import { before, after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setup, request, accounts as a, departmentIds, mail, password, simulateFailure, sentEmails, type Account } from "./support.js";
import { engine, db, departmentsTable, usersTable, studentsTable, assignmentsTable, assignmentRecipientsTable, auditTable, subscriptionPlansTable, paymentsTable, getTestCollegeId } from "./database.js";
import { eq, and } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { provisionDepartment } from "../src/lib/department-provisioning.js";
import { departmentCatalogTable } from "@workspace/db";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => { runtime = await setup(); });
after(async () => { if (runtime) await new Promise<void>((done) => runtime.server.close(() => done())); await engine.close(); });
const call = (path: string, who?: keyof typeof a, method?: string, body?: unknown, headers?: Record<string, string>) =>
  request(runtime.base, path, who ? a[who] : undefined, method, body, headers);

test("public directory exposes only registration metadata, never staff or student tables", async () => {
  const directory = await call("/departments");
  assert.equal(directory.status, 200);
  assert.deepEqual(directory.body.map((d: any) => d.name).sort(), ["Cardiology", "Dermatology", "Pediatrics"]);
  assert.ok(directory.body.every((d: any) => Object.keys(d).sort().join(",") === "code,collegeId,collegeName,id,name"));
  for (const path of ["/admin/roster", "/admin/students/pending", "/assignments", "/assignments/types",
    "/departments/1/catalog", "/departments/1/professors", "/departments/1/analytics", "/students/1/postings", "/student/1/thesis"]) {
    assert.equal((await call(path)).status, 401, path);
  }
});

test("each HOD sees only their own students, faculty and registration requests", async () => {
  for (let i = 0; i < departmentIds.length; i++) {
    const roster = await call("/admin/roster", "hod" + i);
    assert.equal(roster.status, 200);
    assert.equal(roster.body.students.length, 3);
    assert.equal(roster.body.professors.length, 2);
    assert.ok([...roster.body.students, ...roster.body.professors].every((u: any) => u.email.endsWith(i + "@example.test")));
    const pending = await call("/admin/students/pending", "hod" + i);
    assert.equal(pending.body.length, 1);
    assert.equal(pending.body[0].id, a["pending" + i].id);
  }
  assert.equal((await call("/admin/roster", "student0")).status, 403);
  assert.equal((await call("/admin/roster", "faculty0")).status, 403);
  assert.equal((await call("/admin/students/" + a.pending1.id + "/approve", "hod0", "POST")).status, 403);
  assert.equal((await call("/admin/users/" + a.faculty1.id, "hod0", "DELETE")).status, 403);
});

test("department data is dynamic and same-department only; analytics is HOD-only", async () => {
  const own = await call("/departments/" + departmentIds[1] + "/catalog", "student1");
  assert.equal(own.status, 200);
  assert.equal(own.body.hod.name, "Dermatology Test hod");
  assert.equal(own.body.config.requiredCases, 8);
  assert.equal(own.body.procedures[0].name, "Test procedure 1");
  assert.equal(own.body.academics[0].value, "discussion-1");
  assert.equal((await call("/departments/" + departmentIds[1] + "/catalog", "hod0")).status, 403);
  assert.equal((await call("/departments/" + departmentIds[0] + "/analytics", "student0")).status, 403);
});

test("student identity uses profile IDs and both route aliases are protected across all record families", async () => {
  assert.notEqual(a.student0.id, a.student0.studentId);
  for (const alias of ["student", "students"]) {
    for (const family of ["dashboard", "logs", "postings", "leave-records", "leave-balance", "assessments", "thesis", "certifications"]) {
      const ownPath = "/" + alias + "/" + a.student0.studentId + "/" + family;
      assert.equal((await call(ownPath, "student0")).status, 200, ownPath);
      assert.equal((await call(ownPath, "student20")).status, 403, ownPath);
      assert.equal((await call("/" + alias + "/" + a.student1.studentId + "/" + family, "hod0")).status, 403, family);
    }
  }
});

test("session authority comes from current database state, not role or department claims", async () => {
  const forgedClaims = { ...a.student0, token: jwt.sign({ id: a.student0.id, role: "hod", departmentId: departmentIds[1] }, process.env.JWT_SECRET!) };
  assert.equal((await request(runtime.base, "/admin/roster", forgedClaims)).status, 403);
  assert.equal((await call("/assignments", "pending0")).status, 401);
  assert.equal((await call("/students/1abc/logs", "hod0")).status, 400);
});

function logCreationEvidence(
  t: TestContext,
  label: string,
  method: string,
  path: string,
  actor: string,
  response: { status: number; body: any },
) {
  const allowlisted: Record<string, unknown> = {
    message: response.body?.message,
  };
  if (response.body?.emailAccepted !== undefined) {
    allowlisted.emailAccepted = response.body.emailAccepted;
  }
  if (response.body?.professor) {
    allowlisted.professor = {
      id: response.body.professor.id,
      departmentId: response.body.professor.departmentId,
    };
  }
  if (response.body?.student) {
    allowlisted.student = {
      id: response.body.student.id,
      departmentId: response.body.student.departmentId,
    };
  }
  t.diagnostic(`${label}: ${method} /api${path} as ${actor} -> ${response.status} ${JSON.stringify(allowlisted)}`);
}

async function createSyntheticTestHod(suffix: string): Promise<Account> {
  const [testDept] = await db.insert(departmentsTable).values({
    name: `Access Test Dept (${suffix})`,
    code: `TEST-ACCESS-${suffix.toUpperCase()}`,
    isTest: true,
    configSourceDepartmentId: departmentIds[1],
    collegeId: await getTestCollegeId(),
  }).returning();
  const [hodRow] = await db.insert(usersTable).values({
    fullName: `Access Test HOD (${suffix})`,
    email: `access-test-hod-${suffix}@example.test`,
    passwordHash: "test-hash",
    role: "hod",
    status: "approved",
    departmentId: testDept.id,
  }).returning();
  return {
    id: hodRow.id,
    email: hodRow.email,
    role: "hod",
    departmentId: testDept.id,
    token: jwt.sign({ id: hodRow.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
  };
}

test("HOD-created faculty are bound to their HOD's department; client role or department overrides are rejected", async (t) => {
  const body = { fullName: "Additional faculty", email: "additional@example.test" };
  const emailStart = sentEmails.length;
  const unauth = await call("/admin/professors", undefined, "POST", body);
  logCreationEvidence(t, "401 unauthenticated", "POST", "/admin/professors", "unauthenticated", unauth);
  assert.equal(unauth.status, 401);
  assert.equal((await call("/admin/professors", "hod1", "POST", { ...body, password })).status, 400,
    "the HOD endpoint must reject client-supplied passwords");
  assert.equal((await call("/admin/professors", "hod1", "POST", { ...body, departmentId: departmentIds[0] })).status, 400);
  const wrongRole = await call("/admin/professors", "student1", "POST", body);
  logCreationEvidence(t, "403 wrong role", "POST", "/admin/professors", "student1 (wrong role)", wrongRole);
  assert.equal(wrongRole.status, 403);
  const testHod = await createSyntheticTestHod("prof");
  const deniedProfEmail = "denied-test-hod-prof@example.test";
  const testDeptDenied = await request(runtime.base, "/admin/professors", testHod, "POST", {
    fullName: "Denied test faculty",
    email: deniedProfEmail,
  });
  logCreationEvidence(t, "403 test department", "POST", "/admin/professors", "synthetic test HOD", testDeptDenied);
  assert.equal(testDeptDenied.status, 403);
  assert.equal(testDeptDenied.body.message, "Test HOD accounts cannot create faculty or resident accounts.");
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, deniedProfEmail))).length, 0);
  assert.equal(sentEmails.slice(emailStart).some((email) => email.to === deniedProfEmail), false);
  const created = await call("/admin/professors", "hod1", "POST", body);
  logCreationEvidence(t, "201 authorized", "POST", "/admin/professors", "hod1 (real department HOD)", created);
  assert.equal(created.status, 201);
  assert.equal(created.body.professor.departmentId, departmentIds[1]);
  assert.equal(created.body.emailAccepted, true);
  const welcomeEmail = sentEmails.slice(emailStart).find((email) => email.to === body.email);
  assert.equal(welcomeEmail?.subject, "Your E-LogBook Account Has Been Created");
  const generatedPassword = welcomeEmail?.text.match(/^Password:\s*(\S+)$/m)?.[1];
  assert.ok(generatedPassword, "the onboarding email must contain the generated password");
  assert.match(generatedPassword!, /^[A-Za-z0-9_-]{32}$/, "the generated password must be random URL-safe text");
  assert.ok(!JSON.stringify(created.body).includes(generatedPassword!), "the generated password must not be returned by the API");
  const facultyLogin = await call("/auth/login", undefined, "POST", { username: body.email, password: generatedPassword });
  assert.equal(facultyLogin.status, 200, "the emailed temporary password must authenticate");
  assert.equal(facultyLogin.body.role, "professor");
  const facultySession = { ...created.body.professor, role: "professor", token: facultyLogin.body.token };
  const changedPassword = "Faculty-changed-pass-682!";
  const changeResult = await request(runtime.base, "/auth/change-password", facultySession, "POST",
    { currentPassword: generatedPassword, newPassword: changedPassword });
  assert.equal(changeResult.status, 200, "faculty must be able to change the generated temporary password");
  assert.equal((await call("/auth/login", undefined, "POST", { username: body.email, password: changedPassword })).status, 200);
  simulateFailure.enabled = true;
  try {
    const failedEmail = await call("/admin/professors", "hod1", "POST", { ...body, email: "additional-failed@example.test" });
    assert.equal(failedEmail.status, 201);
    assert.equal(failedEmail.body.emailAccepted, false);
    assert.ok(!JSON.stringify(failedEmail.body).includes("password"), "failed-email response must not disclose the generated password");
  } finally {
    simulateFailure.enabled = false;
  }
});

test("HOD-created students are bound to their HOD's department and require no payment; duplicate emails are rejected", async (t) => {
  const body = { fullName: "Direct student", email: "directstudent@example.test", password, registrationNumber: "DIR-001", batch: "2026", dateOfJoining: "2026-09-01", kuhsId: "KUHS-DIR-001" };
  const emailStart = sentEmails.length;
  // 1. Unauthenticated/wrong-role/test-department
  const wrongRole = await call("/admin/students", "student1", "POST", body);
  logCreationEvidence(t, "403 wrong role", "POST", "/admin/students", "student1 (wrong role)", wrongRole);
  assert.equal(wrongRole.status, 403);
  const unauth = await call("/admin/students", undefined, "POST", body);
  logCreationEvidence(t, "401 unauthenticated", "POST", "/admin/students", "unauthenticated", unauth);
  assert.equal(unauth.status, 401);
  const testHod = await createSyntheticTestHod("student");
  const deniedStudentEmail = "denied-test-hod-student@example.test";
  const deniedStudentKuhs = "KUHS-DENIED-TEST-001";
  const testDeptDenied = await request(runtime.base, "/admin/students", testHod, "POST", {
    ...body,
    email: deniedStudentEmail,
    registrationNumber: "DENIED-DIR-001",
    kuhsId: deniedStudentKuhs,
  });
  logCreationEvidence(t, "403 test department", "POST", "/admin/students", "synthetic test HOD", testDeptDenied);
  assert.equal(testDeptDenied.status, 403);
  assert.equal(testDeptDenied.body.message, "Test HOD accounts cannot create faculty or resident accounts.");
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, deniedStudentEmail))).length, 0);
  assert.equal((await db.select().from(studentsTable).where(eq(studentsTable.kuhsId, deniedStudentKuhs))).length, 0);
  assert.equal(sentEmails.slice(emailStart).some((email) => email.to === deniedStudentEmail), false);
  
  // 2. Authenticated HOD, valid body
  const created = await call("/admin/students", "hod1", "POST", body);
  logCreationEvidence(t, "201 authorized", "POST", "/admin/students", "hod1 (real department HOD)", created);
  assert.equal(created.status, 201);
  assert.equal(created.body.student.departmentId, departmentIds[1]);
  assert.ok(!JSON.stringify(created.body).includes("passwordHash"));
  
  // 3. Duplicate email check
  const duplicate = await call("/admin/students", "hod1", "POST", body);
  assert.equal(duplicate.status, 400);

  // Validate studentsTable row exists and links to usersTable.id
  const [studentRow] = await db.select().from(studentsTable).where(eq(studentsTable.registrationNumber, "DIR-001"));
  assert.ok(studentRow);
  assert.equal(studentRow.userId, created.body.student.id);

  // Confirm no paymentsTable row exists
  const [paymentRow] = await db.select().from(paymentsTable).where(eq(paymentsTable.userId, created.body.student.id));
  assert.ok(!paymentRow);
});

test("HOD account creation returns 404 when the assigned department row is absent (isolated lookup simulation)", async (t) => {
  // Live schema enforces users.department_id -> departments.id FK and users_department_required CHECK,
  // so an approved HOD cannot exist with a missing department row. Simulate the absent department row
  // on the departmentsTable lookup without weakening foreign keys.
  const hasOwnSelect = Object.prototype.hasOwnProperty.call(db, "select");
  const originalSelect = db.select;
  let missingDepartmentLookups = 0;
  const emailStart = sentEmails.length;
  const profEmail = "missing-dept-prof@example.test";
  const studentEmail = "missing-dept-student@example.test";
  const studentKuhs = "KUHS-MISSING-DEPT-001";

  (db as any).select = (...selectArgs: any[]) => {
    const qb = (originalSelect as any).apply(db, selectArgs);
    const originalFrom = qb.from.bind(qb);
    qb.from = (table: any) => {
      const fromBuilder = originalFrom(table);
      if (table !== departmentsTable) return fromBuilder;
      const emptyResult = () => Promise.resolve([]);
      const emptyQuery = {
        limit: () => emptyResult(),
        then: (onFulfilled: any, onRejected: any) => emptyResult().then(onFulfilled, onRejected),
      };
      return new Proxy<any>(fromBuilder, {
        get(target: any, prop: string | symbol) {
          if (prop === "where") {
            return () => {
              missingDepartmentLookups += 1;
              return emptyQuery;
            };
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    };
    return qb;
  };

  try {
    const profRes = await call("/admin/professors", "hod1", "POST", {
      fullName: "Missing Dept Faculty",
      email: profEmail,
    });
    logCreationEvidence(t, "404 missing department (simulated)", "POST", "/admin/professors", "hod1 with simulated absent department", profRes);
    assert.equal(profRes.status, 404);
    assert.equal(profRes.body.message, "Department not found");

    const studentRes = await call("/admin/students", "hod1", "POST", {
      fullName: "Missing Dept Student",
      email: studentEmail,
      password,
      registrationNumber: "MISSING-DEPT-001",
      batch: "2026",
      dateOfJoining: "2026-09-01",
      kuhsId: studentKuhs,
    });
    logCreationEvidence(t, "404 missing department (simulated)", "POST", "/admin/students", "hod1 with simulated absent department", studentRes);
    assert.equal(studentRes.status, 404);
    assert.equal(studentRes.body.message, "Department not found");

    assert.equal(missingDepartmentLookups, 2);
    assert.equal(sentEmails.slice(emailStart).filter((email) => email.to === profEmail || email.to === studentEmail).length, 0);
  } finally {
    if (hasOwnSelect) {
      (db as any).select = originalSelect;
    } else {
      delete (db as any).select;
    }
  }

  assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, profEmail))).length, 0);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, studentEmail))).length, 0);
  assert.equal((await db.select().from(studentsTable).where(eq(studentsTable.kuhsId, studentKuhs))).length, 0);
});

test("assignment types and recipients cannot cross department boundaries; invalid batches roll back", async () => {
  const type = await call("/assignments/types", "faculty0", "POST", { name: "Evidence review", description: "Critically appraise a source." });
  const foreignType = await call("/assignments/types", "faculty1", "POST", { name: "Clinical reflection", description: "Reflect on learning." });
  assert.equal(type.status, 201);
  assert.equal((await call("/assignments/types", "student0", "POST", { name: "Fake", description: "Fake" })).status, 403);
  assert.deepEqual((await call("/assignments/types", "student1")).body.map((t: any) => t.id), [foreignType.body.id]);
  const base = { typeId: type.body.id, title: "Weekly review", instructions: "Summarize and critique the source.",
    dueAt: new Date(Date.now() + 86400000).toISOString(), studentIds: [a.student0.studentId] };
  for (const bad of [{ ...base, typeId: foreignType.body.id }, { ...base, studentIds: [a.student0.studentId, a.student1.studentId] },
    { ...base, studentIds: [a.pending0.studentId] }, { ...base, studentIds: [a.student0.studentId, a.student0.studentId] },
    { ...base, departmentId: departmentIds[1] }, { ...base, dueAt: "2020-01-01T00:00:00Z" }, { ...base, facultyId: a.faculty20.id }]) {
    assert.equal((await call("/assignments", "faculty0", "POST", bad)).status, 400);
  }
  assert.equal((await db.select().from(assignmentsTable)).length, 0);
  assert.equal((await call("/assignments", "student0", "POST", base)).status, 403);
  assert.equal((await call("/assignments", "faculty0", "POST", { ...base, studentIds: [a.student0.studentId, a.student20.studentId] })).status, 201);
  assert.equal((await call("/assignments", "faculty1")).body.items.length, 0);
  assert.equal((await call("/assignments", "faculty20")).body.items.length, 0);
  assert.equal((await call("/assignments", "hod0")).body.items.length, 2);
  assert.equal((await call("/assignments/students", "faculty0")).body.length, 2);
});

test("only the assigned student submits and the assigning faculty or department HOD reviews; transitions are atomic", async () => {
  const item = (await call("/assignments", "student0")).body.items[0];
  assert.equal((await call("/assignments/" + item.id + "/submit", "student20", "POST", { response: "Not mine" })).status, 409);
  assert.equal((await call("/assignments/" + item.id + "/submit", "student1", "POST", { response: "Not mine" })).status, 409);
  assert.equal((await call("/assignments/" + item.id + "/review", "faculty0", "POST", { status: "completed", feedback: "Premature" })).status, 409);
  const submits = await Promise.all([1, 2].map(() => call("/assignments/" + item.id + "/submit", "student0", "POST", { response: "<script>alert('escaped by React')</script> Critical review." })));
  assert.deepEqual(submits.map((r) => r.status).sort(), [200, 409]);
  for (const who of ["faculty20", "faculty1", "hod1"]) {
    assert.equal((await call("/assignments/" + item.id + "/review", who, "POST", { status: "completed", feedback: "Unauthorized" })).status, 409);
  }
  assert.equal((await call("/assignments/" + item.id + "/review", "student0", "POST", { status: "completed", feedback: "Self grade" })).status, 403);
  assert.equal((await call("/assignments/" + item.id + "/review", "faculty0", "POST", { status: "returned", feedback: "Please add limitations." })).status, 200);
  assert.equal((await call("/assignments/" + item.id + "/submit", "student0", "POST", { response: "Revised review with limitations." })).status, 200);
  assert.equal((await call("/assignments/" + item.id + "/review", "hod0", "POST", { status: "completed", feedback: "Complete." })).status, 200);
  assert.equal((await call("/assignments/" + item.id + "/submit", "student0", "POST", { response: "Overwrite." })).status, 409);
  assert.equal((await db.select().from(assignmentRecipientsTable).where(eq(assignmentRecipientsTable.id, item.id)))[0].status, "completed");
  assert.ok((await db.select().from(auditTable)).length >= 5);
});

test("existing case, procedure, academic, posting and leave workflows work in every department", async () => {
  for (let index = 0; index < departmentIds.length; index++) {
    const student = a["student" + index];
    const base = "/students/" + student.studentId;
    const supervisorId = a["faculty" + index].id;
    const caseBody = { date: "2026-09-01", patientAge: "Adult", patientGender: "other", diagnosisFinal: "Synthetic test record", supervisorId };
    const createdCase = await call(base + "/case-logs", "student" + index, "POST", caseBody);
    assert.equal(createdCase.status, 201);
    assert.equal((await call(base + "/case-logs", "student" + index, "POST", { ...caseBody, status: "verified" })).status, 400);
    assert.equal((await call(base + "/case-logs", "student" + index, "POST", { ...caseBody, supervisorId: a["faculty" + ((index + 1) % 3)].id })).status, 400);
    assert.equal((await call(base + "/case-logs", "faculty" + index, "POST", caseBody)).status, 403);
    const procedureBody = { date: "2026-09-01", patientUhid: "SYNTHETIC-NO-PATIENT", patientAge: "Adult", supervisorId,
      procedureName: "Test procedure " + index, procedureGroup: "Test group " + index, competencyLevel: "observed" };
    const createdProcedure = await call(base + "/procedure-logs", "student" + index, "POST", procedureBody);
    assert.equal(createdProcedure.status, 201);
    assert.equal((await call(base + "/procedure-logs", "student" + index, "POST", { ...procedureBody, procedureName: "Unconfigured option" })).status, 400);
    assert.equal((await call(base + "/academic-logs", "student" + index, "POST", { supervisorId, activityType: "discussion-" + index, topic: "Synthetic learning", date: "2026-09-01" })).status, 201);
    assert.equal((await call(base + "/postings", "student" + index, "POST", { ward: "unit-" + index, supervisorId, startDate: "2026-09-01", endDate: "2026-09-03" })).status, 201);
    const leave = await call(base + "/leave-records", "student" + index, "POST", { leaveType: "casual", startDate: "2026-09-01", endDate: "2026-09-03", reason: "Synthetic leave test" });
    assert.equal(leave.status, 201);
    const pendingLeaves = await call("/admin/leaves/pending", "hod" + index);
    assert.equal(pendingLeaves.body.length, 1);
    const leaveId = pendingLeaves.body[0].id;
    assert.equal((await call("/admin/leaves/" + leaveId + "/action", "hod" + ((index + 1) % 3), "POST", { action: "approve" })).status, 404);
    assert.equal((await call("/admin/leaves/" + leaveId + "/action", "hod" + index, "POST", { action: "approve" })).status, 200);
    const balance = await call(base + "/leave-balance", "student" + index);
    assert.equal(balance.body.casual.total, 9 + index);
    assert.equal(balance.body.casual.used, 3);
    assert.equal((await call("/logs/case/" + createdCase.body.id + "/review", "faculty2" + index, "PATCH", { status: "verified" })).status, 403);
    assert.equal((await call("/logs/case/" + createdCase.body.id + "/review", "hod" + ((index + 1) % 3), "PATCH", { status: "verified" })).status, 403);
    assert.equal((await call("/logs/case/" + createdCase.body.id + "/review", "faculty" + index, "PATCH", { status: "verified", comments: "Reviewed" })).status, 200);
    assert.equal((await call(base + "/case-logs/" + createdCase.body.id, "student" + index, "DELETE")).status, 400);
    assert.equal((await call(base + "/procedure-logs/" + createdProcedure.body.id, "student" + index, "DELETE")).status, 200);
    assert.equal((await call("/logs/procedure/" + createdProcedure.body.id + "/review", "faculty" + index, "PATCH", { status: "verified" })).status, 404);
    const assessment = { examName: "Test assessment", type: "quarterly", date: "2026-09-01", marks: 0 };
    assert.equal((await call(base + "/assessments", "student" + index, "POST", assessment)).status, 403);
    await db.update(studentsTable).set({ mentorId: supervisorId }).where(eq(studentsTable.id, student.studentId!));
    assert.equal((await call(base + "/assessments", "faculty" + index, "POST", assessment)).status, 201);
  }
});

test("thesis and certificates persist without fabricated defaults and enforce department guides", async () => {
  const base = "/students/" + a.student0.studentId;
  assert.equal((await call(base + "/thesis", "student0")).body.data, null);
  assert.deepEqual((await call(base + "/certifications", "student0")).body, []);
  const thesis = { thesisTitle: "A database-backed research topic", guideId: a.faculty0.id, coGuideId: null,
    protocolSubmissionDate: "2026-09-01", iecClearanceDate: null, dataCollectionStartDate: null, dataCollectionEndDate: null, submissionDate: null };
  assert.equal((await call(base + "/thesis", "student0", "POST", { ...thesis, guideId: a.faculty1.id })).status, 400);
  assert.equal((await call(base + "/thesis", "student0", "POST", thesis)).status, 200);
  assert.equal((await call(base + "/thesis", "student0")).body.data.thesisTitle, thesis.thesisTitle);
  assert.equal((await call(base + "/thesis", "student0", "POST", { ...thesis, thesisTitle: "Updated topic" })).status, 200);
  const certificate = { title: "Institutional course", provider: "Test institution", issueDate: "2026-09-01", expiryDate: "2027-09-01", certificateUrl: "https://example.test/certificate" };
  assert.equal((await call(base + "/certifications", "student0", "POST", { ...certificate, certificateUrl: "javascript:alert(1)" })).status, 400);
  assert.equal((await call(base + "/certifications", "student0", "POST", certificate)).status, 201);
  assert.equal((await call(base + "/certifications", "student0")).body[0].title, certificate.title);
});

test("HOD requirements and training catalog are database-backed and reject cross-department updates", async () => {
  const configuration = { enabledFeatures: { customToggle: true } };
  assert.equal((await call("/admin/department/config", "hod2", "POST", configuration)).status, 200);
  assert.equal((await call("/admin/department/config", "hod2", "POST", { ...configuration, departmentId: departmentIds[0] })).status, 400);
  assert.equal((await call("/admin/department/config", "faculty2", "POST", configuration)).status, 403);
  assert.equal((await call("/departments/" + departmentIds[2] + "/catalog", "student2")).body.config.requiredCases, 9);
  const option = await call("/admin/department/catalog", "hod2", "POST", { kind: "academic", name: "Custom seminar", value: "custom-seminar", required: 2, period: "month" });
  assert.equal(option.status, 201);
  const caseCategory = await call("/admin/department/catalog", "hod2", "POST", { kind: "case_category", name: "Custom case type", value: "custom-case-type", required: 5, period: "total" });
  assert.equal(caseCategory.status, 201);
  assert.equal((await call("/departments/" + departmentIds[2] + "/catalog", "student2")).body.config.requiredCases, 5);
  const academicTotal = await call("/admin/department/catalog", "hod2", "POST", { kind: "academic", name: "Custom total seminar", value: "custom-total-seminar", required: 7, period: "total" });
  assert.equal(academicTotal.status, 201);
  assert.equal((await call("/departments/" + departmentIds[2] + "/catalog", "student2")).body.config.requiredAcademic, 12);
  assert.equal((await call("/admin/department/catalog/" + option.body.id, "hod0", "PATCH", { required: 200, period: "total" })).status, 404);
});

test("student self-registration needs possession of a verified single-use proof and own HOD approval", async () => {
  const email = "newstudent@example.test";
  assert.equal((await call("/auth/send-otp", undefined, "POST", { email })).status, 200);
  const proof = await call("/auth/verify-otp", undefined, "POST", { email, otp: mail.get(email) });
  assert.equal(proof.status, 200);
  const registration = { fullName: "New student", email, password, registrationNumber: "TEST-REGISTER", batch: "2026",
    dateOfJoining: "2026-09-01", kuhsId: "UNIV-REGISTER", departmentId: departmentIds[1], verificationToken: proof.body.verificationToken };
  assert.equal((await call("/auth/register", undefined, "POST", { ...registration, verificationToken: "forged" })).status, 400);
  assert.equal((await call("/auth/register", undefined, "POST", { ...registration, role: "hod" })).status, 400);
  assert.equal((await call("/auth/register", undefined, "POST", { ...registration, departmentId: 999999 })).status, 400);
  assert.equal((await call("/auth/register", undefined, "POST", registration)).status, 201);
  assert.equal(sentEmails.filter((email) => email.subject === "Action Required: Pending Student Approval").length, 0,
    "registration alone must not alert the HOD before the student can be approved");
  assert.equal((await call("/auth/register", undefined, "POST", registration)).status, 400);
  const unpaidLogin = await call("/auth/login", undefined, "POST", { username: email, password });
  assert.equal(unpaidLogin.status, 402);
  assert.ok(unpaidLogin.body.paymentToken);
  const pending = (await call("/admin/students/pending", "hod1")).body.find((r: any) => r.email === email);
  assert.ok(pending);
  assert.ok(!(await call("/admin/students/pending", "hod0")).body.some((r: any) => r.email === email));
  assert.equal((await call("/admin/students/" + pending.id + "/approve", "hod0", "POST")).status, 403);
  assert.equal((await call("/admin/students/" + pending.id + "/approve", undefined, "POST")).status, 401);
  const nonexistentId = 999999999;
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, nonexistentId))).length, 0);
  // SEC-36: a nonexistent id and a cross-department id return the same 403, not a
  // distinguishing 404 - see tests/enumeration-collapse.test.ts for the full evidence gate.
  assert.equal((await call("/admin/students/" + nonexistentId + "/approve", "hod1", "POST")).status, 403);
  assert.equal((await call("/admin/students/" + pending.id + "/approve", "hod1", "POST")).status, 402);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, pending.id)))[0].status, "pending");
  const approvalEmailStart = sentEmails.length;
  const [plan] = await db.insert(subscriptionPlansTable).values({ code: "TEST-PLAN-" + pending.id, name: "Test plan", amountPaise: 140000, durationMonths: 12 }).returning();
  await db.insert(paymentsTable).values({ userId: pending.id, planId: plan.id, razorpayOrderId: "test-order-" + pending.id, amountPaise: 140000, currency: "INR", status: "paid" });
  const approved = await call("/admin/students/" + pending.id + "/approve", "hod1", "POST");
  assert.equal(approved.status, 200);
  assert.equal(approved.body.emailAccepted, true);
  const approvalEmails = sentEmails.slice(approvalEmailStart).filter((email) => email.subject === "Your E-LogBook Account Has Been Approved");
  assert.equal(approvalEmails.length, 1);
  assert.equal(approvalEmails[0].to, email);
  assert.match(approvalEmails[0].text, /has been approved by your Head of Department/);
  assert.equal((await call("/admin/students/" + pending.id + "/approve", "hod1", "POST")).status, 403);
  assert.equal(sentEmails.slice(approvalEmailStart).filter((email) => email.subject === "Your E-LogBook Account Has Been Approved").length, 1);
  const login = await call("/auth/login", undefined, "POST", { username: email, password });
  assert.equal(login.status, 200);
  assert.equal(login.body.role, "student");
  assert.equal(login.body.departmentName, "Dermatology");
  assert.ok(login.body.studentProfileId);
});

test("student self-registration with blank or omitted registrationNumber stores NULL and allows multiple blank registrations", async () => {
  const cases = [
    { email: "blankreg1@example.test", kuhsId: "UNIV-BLANK-1", registrationNumber: "" },
    { email: "blankreg2@example.test", kuhsId: "UNIV-BLANK-2", registrationNumber: "   " },
    { email: "omittedreg@example.test", kuhsId: "UNIV-OMITTED-1", registrationNumber: undefined },
  ] as const;

  for (const entry of cases) {
    assert.equal((await call("/auth/send-otp", undefined, "POST", { email: entry.email })).status, 200);
    const proof = await call("/auth/verify-otp", undefined, "POST", { email: entry.email, otp: mail.get(entry.email) });
    assert.equal(proof.status, 200);

    const payload: Record<string, unknown> = {
      fullName: "Optional Reg Student",
      email: entry.email,
      password,
      batch: "2026",
      dateOfJoining: "2026-09-01",
      kuhsId: entry.kuhsId,
      departmentId: departmentIds[1],
      verificationToken: proof.body.verificationToken,
    };
    if (entry.registrationNumber !== undefined) {
      payload.registrationNumber = entry.registrationNumber;
    }

    const res = await call("/auth/register", undefined, "POST", payload);
    assert.equal(res.status, 201);

    const [row] = await db.select({ registrationNumber: studentsTable.registrationNumber })
      .from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(usersTable.email, entry.email));
    assert.ok(row);
    assert.equal(row.registrationNumber, null);
  }
});

test("student approval email failure is reported while the approved status remains saved", async () => {
  const pending = a.pending2;
  const [plan] = await db.insert(subscriptionPlansTable).values({
    code: "TEST-EMAIL-FAIL-" + pending.id, name: "Test email failure", amountPaise: 140000, durationMonths: 12,
  }).returning();
  await db.insert(paymentsTable).values({ userId: pending.id, planId: plan.id, razorpayOrderId: "email-fail-order-" + pending.id,
    amountPaise: 140000, currency: "INR", status: "paid" });
  simulateFailure.enabled = true;
  try {
    const response = await call("/admin/students/" + pending.id + "/approve", "hod2", "POST");
    assert.equal(response.status, 200);
    assert.equal(response.body.emailAccepted, false);
    assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, pending.id)))[0].status, "approved");
  } finally {
    simulateFailure.enabled = false;
  }
});

test("OTP attempts are bounded and password-reset proofs cannot be forged or replayed", async () => {
  const email = a.student2.email;
  assert.equal((await call("/auth/forgot-password", undefined, "POST", { email })).status, 200);
  const real = mail.get(email);
  const wrong = real === "111111" ? "222222" : "111111";
  for (let i = 0; i < 5; i++) assert.equal((await call("/auth/verify-reset-otp", undefined, "POST", { email, otp: wrong })).status, 400);
  assert.equal((await call("/auth/verify-reset-otp", undefined, "POST", { email, otp: real })).status, 400);
  const nextEmail = a.student20.email;
  assert.equal((await call("/auth/forgot-password", undefined, "POST", { email: nextEmail })).status, 200);
  const proof = await call("/auth/verify-reset-otp", undefined, "POST", { email: nextEmail, otp: mail.get(nextEmail) });
  assert.equal(proof.status, 200);
  const reset = { email: nextEmail, newPassword: "A-new-test-password!", verificationToken: proof.body.verificationToken };
  assert.equal((await call("/auth/reset-password", undefined, "POST", { ...reset, verificationToken: "forged" })).status, 400);
  assert.equal((await call("/auth/reset-password", undefined, "POST", reset)).status, 200);
  assert.equal((await call("/auth/reset-password", undefined, "POST", reset)).status, 400);
  assert.equal((await call("/auth/me", "student20")).status, 401);
  assert.equal((await call("/auth/login", undefined, "POST", { username: nextEmail, password: reset.newPassword })).status, 200);
});

test("send-otp fails cleanly when mailer fails and allows immediate retry", async () => {
  const email = "failtest@example.test";
  simulateFailure.enabled = true;
  try {
    const res = await call("/auth/send-otp", undefined, "POST", { email });
    assert.equal(res.status, 503);
    assert.equal(res.body.message, "We couldn't send the verification code right now. Please try again in a few minutes.");
    assert.ok(!mail.has(email));
    simulateFailure.enabled = false;
    const res2 = await call("/auth/send-otp", undefined, "POST", { email });
    assert.equal(res2.status, 200);
    assert.match(mail.get(email)!, /^\d{6}$/);
  } finally {
    simulateFailure.enabled = false;
  }
});
test("deactivation revokes live sessions and reactivation never restores an old token", async () => {
  assert.equal((await call("/admin/users/" + a.faculty2.id, "hod2", "DELETE")).status, 200);
  assert.equal((await call("/assignments", "faculty2")).status, 401);
  assert.equal((await call("/admin/users/" + a.faculty2.id + "/reactivate", "hod0", "POST", {})).status, 404);
  assert.equal((await call("/admin/users/" + a.faculty2.id + "/reactivate", "hod2", "POST", {})).status, 200);
  assert.equal((await call("/assignments", "faculty2")).status, 401);
  assert.equal((await call("/auth/login", undefined, "POST", { username: a.faculty2.email, password })).status, 200);
});

test("write requests reject untrusted origins and non-JSON input", async () => {
  assert.equal((await call("/assignments/types", "faculty0", "POST", { name: "CSRF", description: "Blocked" }, { Origin: "https://untrusted.example.test" })).status, 403);
  assert.equal((await call("/assignments/types", "faculty0", "POST", { name: "CSRF", description: "Blocked" }, { "Content-Type": "text/plain" })).status, 415);
  const noOrigin = await request(runtime.base, "/auth/logout", undefined, "POST", {}, { Cookie: "token=" + a.student0.token });
  assert.equal(noOrigin.status, 403);
});

test("backend provisioning creates generic department/HOD records and refuses duplicate HODs", async () => {
  const input = { collegeId: await getTestCollegeId(), name: "Additional test department", code: "ADDITIONAL-TEST", hod: { fullName: "Provisioned HOD", email: "provisioned@example.test" } };
  const result = await provisionDepartment(input, password);
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, result.hodId));
  assert.equal(user.role, "hod");
  assert.equal(user.status, "approved");
  assert.equal(user.departmentId, result.departmentId);
  assert.notEqual(user.passwordHash, password);
  await assert.rejects(provisionDepartment(input, password), /active HOD already exists/);
  await assert.rejects(db.insert(usersTable).values({ fullName: "Duplicate HOD", email: "duplicate@example.test", role: "hod", status: "approved", departmentId: result.departmentId }));
  await assert.rejects(db.insert(usersTable).values({ fullName: "Unassigned student", email: "null@example.test", role: "student", departmentId: null }));
});

test("computed department requirements properly handle NULL opt-outs and zero sums", async () => {
  const deptId = departmentIds[0];
  
  // Clear all existing case categories for this department to start fresh via direct DB call, 
  // then we will trigger a recompute via the API.
  const existingCats = await db.select().from(departmentCatalogTable).where(and(eq(departmentCatalogTable.departmentId, deptId), eq(departmentCatalogTable.kind, "case_category")));
  for (const c of existingCats) {
    await call("/admin/department/catalog/" + c.id, "hod0", "DELETE");
  }
  const tempCat = await call("/admin/department/catalog", "hod0", "POST", { kind: "case_category", name: "Temp", value: "temp", required: 0, period: "total" });
  await call("/admin/department/catalog/" + tempCat.body.id, "hod0", "DELETE");
  
  let catalog = await call("/departments/" + deptId + "/catalog", "student0");
  assert.equal(catalog.body.config.requiredCases, null, "Zero rows should result in NULL");

  // Add subcategories summing normally
  const cat1 = await call("/admin/department/catalog", "hod0", "POST", { kind: "case_category", name: "Cat 1", value: "cat-1", required: 3, period: "total" });
  catalog = await call("/departments/" + deptId + "/catalog", "student0");
  assert.equal(catalog.body.config.requiredCases, 3, "Should sum normally");

  const cat2 = await call("/admin/department/catalog", "hod0", "POST", { kind: "case_category", name: "Cat 2", value: "cat-2", required: 2, period: "total" });
  catalog = await call("/departments/" + deptId + "/catalog", "student0");
  assert.equal(catalog.body.config.requiredCases, 5, "Should sum normally");

  // Update to sum to real 0
  await call("/admin/department/catalog/" + cat1.body.id, "hod0", "PATCH", { required: 0, period: "total" });
  await call("/admin/department/catalog/" + cat2.body.id, "hod0", "PATCH", { required: 0, period: "total" });
  catalog = await call("/departments/" + deptId + "/catalog", "student0");
  assert.equal(catalog.body.config.requiredCases, 0, "Sum of 0s should be 0, not NULL");

  // Delete the last subcategory rows
  await call("/admin/department/catalog/" + cat1.body.id, "hod0", "DELETE");
  await call("/admin/department/catalog/" + cat2.body.id, "hod0", "DELETE");
  catalog = await call("/departments/" + deptId + "/catalog", "student0");
  assert.equal(catalog.body.config.requiredCases, null, "Deleting last row should revert to NULL");
});
