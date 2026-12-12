import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds } from "./support.js";
import jwt from "jsonwebtoken";
import { engine, db, departmentConfigsTable, usersTable, auditTable } from "./database.js";
import { DATA_RESPONSIBILITY_DECLARATION_TEXT } from "../src/lib/legal-disclaimer.js";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => {
  runtime = await setup();
});
after(async () => {
  if (runtime) await new Promise<void>((resolve) => runtime.server.close(() => resolve()));
  await engine.close();
});

const call = (path: string, who?: keyof typeof a, method = "GET", body?: unknown) =>
  request(runtime.base, path, who ? a[who] : undefined, method, body);

test("extended student profile is disabled by default and does not affect other departments", async () => {
  const profGet = await call("/profile", "student1");
  assert.equal(profGet.status, 200);
  assert.equal(profGet.body.capabilities.extendedStudentProfile, false);
  assert.equal("councilRegistrationNumber" in profGet.body.student, false);

  const patchDisabled = await call("/profile/extended", "student1", "PATCH", {
    councilRegistrationNumber: "KMC-99999",
    contactPhone: "+919876543210",
  });
  assert.equal(patchDisabled.status, 403);

  // Declaration is recorded in every department, extended profile OFF included (student1 is in such a department).
  const unauthDecl = await call("/profile/declaration", undefined, "POST", { accepted: true });
  assert.equal(unauthDecl.status, 401);
  console.log("OFF dept: unauthenticated POST /profile/declaration ->", unauthDecl.status);

  const nonStudentDecl = await call("/profile/declaration", "faculty1", "POST", { accepted: true });
  assert.equal(nonStudentDecl.status, 403);
  assert.equal(nonStudentDecl.body.code, "STUDENT_ONLY");
  console.log("OFF dept: professor POST ->", nonStudentDecl.status, nonStudentDecl.body.code);

  const [noRowUser] = await db.insert(usersTable).values({
    fullName: "Declaration Test NoRow", email: "norow-declaration@example.test", role: "student", status: "approved",
    departmentId: departmentIds[1], passwordHash: "unused-test-hash",
  }).returning();
  const noRowToken = jwt.sign({ id: noRowUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" });
  const noRowDecl = await request(runtime.base, "/profile/declaration",
    { id: noRowUser.id, email: noRowUser.email, role: "student", departmentId: departmentIds[1], token: noRowToken }, "POST", { accepted: true });
  assert.equal(noRowDecl.status, 409);
  assert.equal(noRowDecl.body.code, "PROFILE_INCOMPLETE");
  console.log("OFF dept: student user without a student row POST ->", noRowDecl.status, noRowDecl.body.code);

  const beforeGet = await call("/profile", "student1");
  assert.equal(beforeGet.body.student.declarationAcceptedAt, null);
  assert.equal("declarationText" in beforeGet.body.student, false);
  console.log("OFF dept: GET /profile before ->", beforeGet.status, "declarationAcceptedAt =", beforeGet.body.student.declarationAcceptedAt);

  const okDeclOff = await call("/profile/declaration", "student1", "POST", { accepted: true });
  assert.equal(okDeclOff.status, 200);
  assert.equal(okDeclOff.body.changed, true);
  assert.ok(okDeclOff.body.profile.student.declarationAcceptedAt);
  assert.equal("declarationText" in okDeclOff.body.profile.student, false);
  console.log("OFF dept: student POST ->", okDeclOff.status, "changed =", okDeclOff.body.changed,
    "declarationAcceptedAt set =", Boolean(okDeclOff.body.profile.student.declarationAcceptedAt));

  const auditRows = (await db.select().from(auditTable)).filter((r) => r.tableName === "students"
    && r.recordId === String(a.student1.studentId) && (r.afterState as any)?.eventType === "student_declaration_accept");
  assert.equal(auditRows.length, 1);
  assert.equal(auditRows[0].performedById, a.student1.id);
  console.log("OFF dept: audit rows written =", auditRows.length);

  const afterGet = await call("/profile", "student1");
  assert.equal(afterGet.status, 200);
  assert.ok(afterGet.body.student.declarationAcceptedAt);
  assert.equal("councilRegistrationNumber" in afterGet.body.student, false);
  console.log("OFF dept: GET /profile after -> declarationAcceptedAt set =", Boolean(afterGet.body.student.declarationAcceptedAt));

  const repeatOff = await call("/profile/declaration", "student1", "POST", { accepted: true });
  assert.equal(repeatOff.status, 200);
  assert.equal(repeatOff.body.changed, false);

  const coGuideDisabled = await call(`/admin/students/${a.student1.studentId}/co-guide`, "hod1", "PATCH", {
    coGuideId: a.faculty1.id,
  });
  assert.equal(coGuideDisabled.status, 403);
});

test("extended student profile, declaration, and co-guide assignment enforce auth, ownership, and 404 when enabled", async () => {
  // Enable extendedStudentProfile only for departmentIds[0]
  await db
    .update(departmentConfigsTable)
    .set({ enabledFeatures: { procedureExperience: true, extendedStudentProfile: true } })
    .where(eq(departmentConfigsTable.departmentId, departmentIds[0]));

  // 1. PATCH /profile/extended: 401, 403, 200
  const unauthPatch = await call("/profile/extended", undefined, "PATCH", { councilRegistrationNumber: "KMC-12345" });
  assert.equal(unauthPatch.status, 401);

  const profPatch = await call("/profile/extended", "faculty0", "PATCH", { councilRegistrationNumber: "KMC-12345" });
  assert.equal(profPatch.status, 403);

  const otherDeptPatch = await call("/profile/extended", "student1", "PATCH", { councilRegistrationNumber: "KMC-12345" });
  assert.equal(otherDeptPatch.status, 403);

  const okPatch = await call("/profile/extended", "student0", "PATCH", {
    councilRegistrationNumber: "KMC-12345",
    contactPhone: "+919876543210",
  });
  assert.equal(okPatch.status, 200);
  assert.equal(okPatch.body.changed, true);
  assert.equal(okPatch.body.profile.student.councilRegistrationNumber, "KMC-12345");
  assert.equal(okPatch.body.profile.student.contactPhone, "+919876543210");

  // 2. POST /profile/declaration: 401, 403, 200 (idempotent)
  const unauthDecl = await call("/profile/declaration", undefined, "POST", { accepted: true });
  assert.equal(unauthDecl.status, 401);

  const profDecl = await call("/profile/declaration", "faculty0", "POST", { accepted: true });
  assert.equal(profDecl.status, 403);

  const okDecl = await call("/profile/declaration", "student0", "POST", { accepted: true });
  assert.equal(okDecl.status, 200);
  assert.equal(okDecl.body.changed, true);
  assert.ok(okDecl.body.profile.student.declarationAcceptedAt);
  assert.equal(okDecl.body.profile.student.declarationText, DATA_RESPONSIBILITY_DECLARATION_TEXT);

  const repeatDecl = await call("/profile/declaration", "student0", "POST", { accepted: true });
  assert.equal(repeatDecl.status, 200);
  assert.equal(repeatDecl.body.changed, false);

  // 3. PATCH /admin/students/:id/co-guide: 401, 403 (role + cross-dept), 404, 200
  const unauthCoGuide = await call(`/admin/students/${a.student0.studentId}/co-guide`, undefined, "PATCH", { coGuideId: a.faculty0.id });
  assert.equal(unauthCoGuide.status, 401);

  const studentCoGuide = await call(`/admin/students/${a.student0.studentId}/co-guide`, "student0", "PATCH", { coGuideId: a.faculty0.id });
  assert.equal(studentCoGuide.status, 403);

  const wrongDeptStudent = await call(`/admin/students/${a.student1.studentId}/co-guide`, "hod0", "PATCH", { coGuideId: a.faculty0.id });
  assert.equal(wrongDeptStudent.status, 403);

  const wrongDeptCoGuide = await call(`/admin/students/${a.student0.studentId}/co-guide`, "hod0", "PATCH", { coGuideId: a.faculty1.id });
  assert.equal(wrongDeptCoGuide.status, 400);

  const missingStudent = await call("/admin/students/999999/co-guide", "hod0", "PATCH", { coGuideId: a.faculty0.id });
  assert.equal(missingStudent.status, 404);

  const okCoGuide = await call(`/admin/students/${a.student0.studentId}/co-guide`, "hod0", "PATCH", { coGuideId: a.faculty0.id });
  assert.equal(okCoGuide.status, 200);
  assert.equal(okCoGuide.body.coGuideId, a.faculty0.id);

  // Verify GET /profile reflects coGuideId and coGuideName
  const studentProfile = await call("/profile", "student0");
  assert.equal(studentProfile.status, 200);
  assert.equal(studentProfile.body.capabilities.extendedStudentProfile, true);
  assert.equal(studentProfile.body.student.coGuideId, a.faculty0.id);
  assert.ok(studentProfile.body.student.coGuideName);
});
