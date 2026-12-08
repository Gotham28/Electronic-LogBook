import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds } from "./support.js";
import {
  engine,
  db,
  departmentsTable,
  departmentConfigsTable,
  studentsTable,
  monthlyAssessmentsTable,
} from "./database.js";

const NONEXISTENT_STUDENT_ID = 99999;
const NONEXISTENT_UUID = "00000000-0000-4000-8000-000000000099";

let runtime: Awaited<ReturnType<typeof setup>>;

before(async () => {
  runtime = await setup();
  // Enable monthlyAssessment on departmentIds[2] (real source dept) while keeping departmentIds[1] disabled.
  await db
    .update(departmentConfigsTable)
    .set({ enabledFeatures: { monthlyAssessment: true } })
    .where(eq(departmentConfigsTable.departmentId, departmentIds[2]));

  // Configure departmentIds[0] as a mirror test department pointing to departmentIds[2],
  // keeping its own department_configs.enabledFeatures empty so inheritance is tested via resolveConfigDepartmentId.
  await db
    .update(departmentsTable)
    .set({
      name: "Forensic Medicine (Test)",
      code: "TEST-FOR-MA",
      isTest: true,
      configSourceDepartmentId: departmentIds[2],
    })
    .where(eq(departmentsTable.id, departmentIds[0]));
  await db
    .update(departmentConfigsTable)
    .set({ enabledFeatures: {} })
    .where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
});

after(async () => {
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

const call = (path: string, who?: keyof typeof a, method = "GET", body?: unknown) =>
  request(runtime.base, path, who ? a[who] : undefined, method, body);

function logEvidence(label: string, method: string, path: string, role: string, res: { status: number; body: any }) {
  console.log(`[§11] ${label} | ${method} /api${path} (${role}) -> ${res.status}`, JSON.stringify(res.body));
}

const validScores = {
  attitudeScore: 3,
  conductScore: 4,
  integrityWorkingPotentialScore: 3,
  interactionSupportingStaffScore: 4,
  interactionFacultyScore: 3,
  groupWorkingPotentialScore: 4,
  dependentInWorkScore: 2,
  participationDepartmentWorkScore: 3,
  communicationSkillScore: 4,
};

const validPayload = {
  month: 9,
  year: 2026,
  assessmentDate: "2026-09-30",
  ...validScores,
  remarks: "Consistent participation",
};

test("1. Unauthenticated requests return 401 across monthly assessment endpoints", async () => {
  const stu2Path = `/monthly-assessments/students/${a.student2.studentId}`;

  const unauthPost = await call(stu2Path, undefined, "POST", validPayload);
  const unauthMine = await call("/monthly-assessments/mine", undefined, "GET");
  const unauthStudentGet = await call(stu2Path, undefined, "GET");
  const unauthStudentsList = await call("/monthly-assessments/students", undefined, "GET");
  const unauthPatch = await call(`${stu2Path}/${NONEXISTENT_UUID}`, undefined, "PATCH", { attitudeScore: 4 });
  const unauthDelete = await call(`${stu2Path}/${NONEXISTENT_UUID}`, undefined, "DELETE");

  logEvidence("POST create", "POST", stu2Path, "unauthenticated", unauthPost);
  logEvidence("GET mine", "GET", "/monthly-assessments/mine", "unauthenticated", unauthMine);
  logEvidence("GET student", "GET", stu2Path, "unauthenticated", unauthStudentGet);
  logEvidence("GET students", "GET", "/monthly-assessments/students", "unauthenticated", unauthStudentsList);
  logEvidence("PATCH record", "PATCH", `${stu2Path}/${NONEXISTENT_UUID}`, "unauthenticated", unauthPatch);
  logEvidence("DELETE record", "DELETE", `${stu2Path}/${NONEXISTENT_UUID}`, "unauthenticated", unauthDelete);

  assert.equal(unauthPost.status, 401);
  assert.equal(unauthMine.status, 401);
  assert.equal(unauthStudentGet.status, 401);
  assert.equal(unauthStudentsList.status, 401);
  assert.equal(unauthPatch.status, 401);
  assert.equal(unauthDelete.status, 401);
});

test("2. Access control matrix (403, 201, 200, 404, 409) for POST/GET/PATCH/DELETE", async () => {
  const stu2Id = a.student2.studentId!;
  const stu2Path = `/monthly-assessments/students/${stu2Id}`;

  // Clear mentor first to verify same-dept professor without mentor assignment gets 403
  await db.update(studentsTable).set({ mentorId: null }).where(eq(studentsTable.id, stu2Id));
  const noMentorPost = await call(stu2Path, "faculty2", "POST", validPayload);
  logEvidence("POST same-dept prof (no mentor)", "POST", stu2Path, "professor(no-mentor)", noMentorPost);
  assert.equal(noMentorPost.status, 403);

  // Assign faculty2 as student2's mentor; faculty22 remains same-dept non-mentor professor
  await db.update(studentsTable).set({ mentorId: a.faculty2.id }).where(eq(studentsTable.id, stu2Id));

  // 403 cases
  const studentWrite = await call(stu2Path, "student2", "POST", validPayload);
  const profMine = await call("/monthly-assessments/mine", "faculty2", "GET");
  const crossDeptGet = await call(stu2Path, "faculty1", "GET");
  const crossDeptPost = await call(stu2Path, "faculty1", "POST", validPayload);
  const nonMentorPost = await call(stu2Path, "faculty22", "POST", validPayload);
  const disabledDeptPost = await call(`/monthly-assessments/students/${a.student1.studentId}`, "hod1", "POST", validPayload);

  logEvidence("POST student caller", "POST", stu2Path, "student", studentWrite);
  logEvidence("GET mine professor", "GET", "/monthly-assessments/mine", "professor", profMine);
  logEvidence("GET cross-dept prof", "GET", stu2Path, "cross-dept-professor", crossDeptGet);
  logEvidence("POST cross-dept prof", "POST", stu2Path, "cross-dept-professor", crossDeptPost);
  logEvidence("POST non-mentor prof", "POST", stu2Path, "same-dept-non-mentor", nonMentorPost);
  logEvidence("POST disabled flag dept", "POST", `/monthly-assessments/students/${a.student1.studentId}`, "hod(disabled-flag)", disabledDeptPost);

  assert.equal(studentWrite.status, 403);
  assert.equal(profMine.status, 403);
  assert.equal(crossDeptGet.status, 403);
  assert.equal(crossDeptPost.status, 403);
  assert.equal(nonMentorPost.status, 403);
  assert.equal(disabledDeptPost.status, 403);

  // 404 nonexistent student on POST and GET
  const notFoundStudentPost = await call(`/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}`, "hod2", "POST", validPayload);
  const notFoundStudentGet = await call(`/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}`, "hod2", "GET");
  logEvidence("POST nonexistent student", "POST", `/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}`, "hod", notFoundStudentPost);
  logEvidence("GET nonexistent student", "GET", `/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}`, "hod", notFoundStudentGet);
  assert.equal(notFoundStudentPost.status, 404);
  assert.equal(notFoundStudentGet.status, 404);

  // 201 mentor professor creates Sept 2026 record (total = 30)
  const mentorCreate = await call(stu2Path, "faculty2", "POST", validPayload);
  logEvidence("POST mentor prof", "POST", stu2Path, "mentor-professor", mentorCreate);
  assert.equal(mentorCreate.status, 201);
  assert.ok(mentorCreate.body.id);
  assert.equal(mentorCreate.body.totalScore, 30);
  const profRecordId = mentorCreate.body.id as string;

  // 409 duplicate (studentId, month, year)
  const duplicateCreate = await call(stu2Path, "faculty2", "POST", validPayload);
  logEvidence("POST duplicate month/year", "POST", stu2Path, "mentor-professor", duplicateCreate);
  assert.equal(duplicateCreate.status, 409);

  // 201 HOD creates Oct 2026 record
  const hodCreate = await call(stu2Path, "hod2", "POST", {
    ...validPayload,
    month: 10,
    assessmentDate: "2026-10-31",
    attitudeScore: 4,
  });
  logEvidence("POST HOD", "POST", stu2Path, "hod", hodCreate);
  assert.equal(hodCreate.status, 201);
  assert.equal(hodCreate.body.totalScore, 31);
  const hodRecordId = hodCreate.body.id as string;

  // 200 GET /students list
  const profRoster = await call("/monthly-assessments/students", "faculty2", "GET");
  logEvidence("GET students roster", "GET", "/monthly-assessments/students", "mentor-professor", profRoster);
  assert.equal(profRoster.status, 200);
  assert.ok(profRoster.body.some((s: any) => s.id === stu2Id && s.canWrite === true));
  assert.ok(!profRoster.body.some((s: any) => s.id === a.student1.studentId));

  // 200 GET /students/:studentId (mentor prof, same-dept non-mentor prof, HOD)
  const mentorRead = await call(stu2Path, "faculty2", "GET");
  const nonMentorRead = await call(stu2Path, "faculty22", "GET");
  const hodRead = await call(stu2Path, "hod2", "GET");
  logEvidence("GET student mentor", "GET", stu2Path, "mentor-professor", mentorRead);
  logEvidence("GET student non-mentor", "GET", stu2Path, "same-dept-non-mentor", nonMentorRead);
  logEvidence("GET student HOD", "GET", stu2Path, "hod", hodRead);
  assert.equal(mentorRead.status, 200);
  assert.equal(nonMentorRead.status, 200);
  assert.equal(hodRead.status, 200);
  assert.equal(mentorRead.body.length, 2);
  assert.deepEqual(mentorRead.body.map((r: any) => r.month), [9, 10]);

  // 200 GET /mine (owner student vs other student)
  const mineOwner = await call("/monthly-assessments/mine", "student2", "GET");
  const mineOther = await call("/monthly-assessments/mine", "student22", "GET");
  logEvidence("GET mine owner", "GET", "/monthly-assessments/mine", "student-owner", mineOwner);
  logEvidence("GET mine other student", "GET", "/monthly-assessments/mine", "student-other", mineOther);
  assert.equal(mineOwner.status, 200);
  assert.equal(mineOwner.body.length, 2);
  assert.equal(mineOther.status, 200);
  assert.equal(mineOther.body.length, 0);

  // 403 professor trying to PATCH or DELETE HOD-created record (different evaluatorId)
  const profPatchOtherEvaluator = await call(`${stu2Path}/${hodRecordId}`, "faculty2", "PATCH", { attitudeScore: 1 });
  const profDeleteOtherEvaluator = await call(`${stu2Path}/${hodRecordId}`, "faculty2", "DELETE");
  logEvidence("PATCH other evaluator record", "PATCH", `${stu2Path}/${hodRecordId}`, "mentor-professor", profPatchOtherEvaluator);
  logEvidence("DELETE other evaluator record", "DELETE", `${stu2Path}/${hodRecordId}`, "mentor-professor", profDeleteOtherEvaluator);
  assert.equal(profPatchOtherEvaluator.status, 403);
  assert.equal(profDeleteOtherEvaluator.status, 403);

  // 404 nonexistent record UUID & nonexistent student on PATCH/DELETE
  const notFoundPatchRecord = await call(`${stu2Path}/${NONEXISTENT_UUID}`, "hod2", "PATCH", { attitudeScore: 4 });
  const notFoundDeleteRecord = await call(`${stu2Path}/${NONEXISTENT_UUID}`, "hod2", "DELETE");
  const notFoundPatchStudent = await call(`/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}/${profRecordId}`, "hod2", "PATCH", { attitudeScore: 4 });
  const notFoundDeleteStudent = await call(`/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}/${profRecordId}`, "hod2", "DELETE");
  logEvidence("PATCH nonexistent record", "PATCH", `${stu2Path}/${NONEXISTENT_UUID}`, "hod", notFoundPatchRecord);
  logEvidence("DELETE nonexistent record", "DELETE", `${stu2Path}/${NONEXISTENT_UUID}`, "hod", notFoundDeleteRecord);
  logEvidence("PATCH nonexistent student", "PATCH", `/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}/${profRecordId}`, "hod", notFoundPatchStudent);
  logEvidence("DELETE nonexistent student", "DELETE", `/monthly-assessments/students/${NONEXISTENT_STUDENT_ID}/${profRecordId}`, "hod", notFoundDeleteStudent);
  assert.equal(notFoundPatchRecord.status, 404);
  assert.equal(notFoundDeleteRecord.status, 404);
  assert.equal(notFoundPatchStudent.status, 404);
  assert.equal(notFoundDeleteStudent.status, 404);

  // 404 when UUID belongs to a different studentId
  const wrongStudentRecordPatch = await call(`/monthly-assessments/students/${a.student22.studentId}/${profRecordId}`, "hod2", "PATCH", { attitudeScore: 2 });
  logEvidence("PATCH mismatched studentId", "PATCH", `/monthly-assessments/students/${a.student22.studentId}/${profRecordId}`, "hod", wrongStudentRecordPatch);
  assert.equal(wrongStudentRecordPatch.status, 404);

  // 200 creator professor PATCHes own record
  const profPatchOwn = await call(`${stu2Path}/${profRecordId}`, "faculty2", "PATCH", { dependentInWorkScore: 4 });
  logEvidence("PATCH creator professor", "PATCH", `${stu2Path}/${profRecordId}`, "mentor-professor", profPatchOwn);
  assert.equal(profPatchOwn.status, 200);
  assert.equal(profPatchOwn.body.totalScore, 32);

  // 200 HOD PATCHes professor-created record
  const hodPatchProfRecord = await call(`${stu2Path}/${profRecordId}`, "hod2", "PATCH", { attitudeScore: 4 });
  logEvidence("PATCH HOD on prof record", "PATCH", `${stu2Path}/${profRecordId}`, "hod", hodPatchProfRecord);
  assert.equal(hodPatchProfRecord.status, 200);
  assert.equal(hodPatchProfRecord.body.totalScore, 33);

  // 200 creator professor DELETEs own record
  const profDeleteOwn = await call(`${stu2Path}/${profRecordId}`, "faculty2", "DELETE");
  logEvidence("DELETE creator professor", "DELETE", `${stu2Path}/${profRecordId}`, "mentor-professor", profDeleteOwn);
  assert.equal(profDeleteOwn.status, 200);

  // 200 HOD DELETEs remaining record
  const hodDelete = await call(`${stu2Path}/${hodRecordId}`, "hod2", "DELETE");
  logEvidence("DELETE HOD", "DELETE", `${stu2Path}/${hodRecordId}`, "hod", hodDelete);
  assert.equal(hodDelete.status, 200);
});

test("3. Validation failures return 400 (score = -1, score = 5, invalid UUID, invalid studentId)", async () => {
  const stu2Path = `/monthly-assessments/students/${a.student2.studentId}`;

  const negativeScore = await call(stu2Path, "hod2", "POST", { ...validPayload, month: 11, attitudeScore: -1 });
  const overMaxScore = await call(stu2Path, "hod2", "POST", { ...validPayload, month: 11, communicationSkillScore: 5 });
  const badUuidPatch = await call(`${stu2Path}/not-a-uuid`, "hod2", "PATCH", { attitudeScore: 2 });
  const badUuidDelete = await call(`${stu2Path}/not-a-uuid`, "hod2", "DELETE");
  const badStudentPost = await call("/monthly-assessments/students/abc", "hod2", "POST", validPayload);

  logEvidence("POST score=-1", "POST", stu2Path, "hod", negativeScore);
  logEvidence("POST score=5", "POST", stu2Path, "hod", overMaxScore);
  logEvidence("PATCH invalid UUID", "PATCH", `${stu2Path}/not-a-uuid`, "hod", badUuidPatch);
  logEvidence("DELETE invalid UUID", "DELETE", `${stu2Path}/not-a-uuid`, "hod", badUuidDelete);
  logEvidence("POST invalid studentId", "POST", "/monthly-assessments/students/abc", "hod", badStudentPost);

  assert.equal(negativeScore.status, 400);
  assert.equal(overMaxScore.status, 400);
  assert.equal(badUuidPatch.status, 400);
  assert.equal(badUuidDelete.status, 400);
  assert.equal(badStudentPost.status, 400);
});

test("4. Mirror test department inherits monthlyAssessment=true from source while keeping records isolated", async () => {
  const mirrorStuId = a.student0.studentId!;
  const mirrorStuPath = `/monthly-assessments/students/${mirrorStuId}`;
  await db.update(studentsTable).set({ mentorId: a.faculty0.id }).where(eq(studentsTable.id, mirrorStuId));

  // Mirror's own department_configs.enabledFeatures is {}, so 201 proves resolveConfigDepartmentId inherited from departmentIds[2].
  const mirrorCreate = await call(mirrorStuPath, "faculty0", "POST", {
    ...validPayload,
    month: 8,
    assessmentDate: "2026-08-31",
  });
  logEvidence("POST mirror dept inherited flag", "POST", mirrorStuPath, "mirror-mentor-prof", mirrorCreate);
  assert.equal(mirrorCreate.status, 201);

  const mirrorMine = await call("/monthly-assessments/mine", "student0", "GET");
  const realMine = await call("/monthly-assessments/mine", "student2", "GET");
  const realProfReadMirror = await call(mirrorStuPath, "faculty2", "GET");
  const realProfWriteMirror = await call(mirrorStuPath, "faculty2", "POST", { ...validPayload, month: 7 });

  logEvidence("GET mirror student mine", "GET", "/monthly-assessments/mine", "mirror-student", mirrorMine);
  logEvidence("GET real student mine", "GET", "/monthly-assessments/mine", "real-student", realMine);
  logEvidence("GET mirror from source prof", "GET", mirrorStuPath, "source-dept-prof", realProfReadMirror);
  logEvidence("POST mirror from source prof", "POST", mirrorStuPath, "source-dept-prof", realProfWriteMirror);

  assert.equal(mirrorMine.status, 200);
  assert.equal(mirrorMine.body.length, 1);
  assert.equal(mirrorMine.body[0].id, mirrorCreate.body.id);
  assert.equal(realMine.status, 200);
  assert.ok(!realMine.body.some((r: any) => r.id === mirrorCreate.body.id));
  assert.equal(realProfReadMirror.status, 403);
  assert.equal(realProfWriteMirror.status, 403);

  const dbRows = await db
    .select()
    .from(monthlyAssessmentsTable)
    .where(eq(monthlyAssessmentsTable.studentId, mirrorStuId));
  assert.equal(dbRows.length, 1);
});
