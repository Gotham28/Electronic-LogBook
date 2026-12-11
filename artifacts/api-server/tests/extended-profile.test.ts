import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds } from "./support.js";
import { engine, db, departmentConfigsTable } from "./database.js";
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

  const declDisabled = await call("/profile/declaration", "student1", "POST", { accepted: true });
  assert.equal(declDisabled.status, 403);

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
