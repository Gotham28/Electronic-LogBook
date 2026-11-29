import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { setup, request, accounts as a } from "./support.js";
import { engine, db, studentsTable } from "./database.js";
import { eq } from "drizzle-orm";

const NONEXISTENT_STUDENT_ID = 99999;

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => { runtime = await setup(); });
after(async () => {
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

const call = (path: string, who?: keyof typeof a, method?: string, body?: unknown) =>
  request(runtime.base, path, who ? a[who] : undefined, method, body);

const validAssessmentBody = {
  examName: "Quarterly Assessment",
  type: "quarterly",
  date: "2026-03-01",
  marks: 82,
};

test("POST /students/:studentId/assessments enforces mentor-or-HOD write scope", async () => {
  const path = "/students/" + a.student0.studentId + "/assessments";

  const unauthenticated = await call(path, undefined, "POST", validAssessmentBody);
  const residentCaller = await call(path, "student0", "POST", validAssessmentBody);
  const crossDeptProfessor = await call(path, "faculty1", "POST", validAssessmentBody);
  const nonexistent = await call("/students/" + NONEXISTENT_STUDENT_ID + "/assessments", "faculty0", "POST", validAssessmentBody);

  await db.update(studentsTable).set({ mentorId: null }).where(eq(studentsTable.id, a.student0.studentId!));
  const sameDeptNullMentor = await call(path, "faculty0", "POST", validAssessmentBody);

  await db.update(studentsTable).set({ mentorId: a.faculty0.id }).where(eq(studentsTable.id, a.student0.studentId!));
  const sameDeptNonMentor = await call(path, "faculty20", "POST", validAssessmentBody);
  const mentorCreate = await call(path, "faculty0", "POST", validAssessmentBody);
  const hodNonMentorCreate = await call(path, "hod0", "POST", { ...validAssessmentBody, examName: "HOD Quarterly Assessment" });
  const nonMentorRead = await call(path, "faculty20", "GET");

  console.log("Assessment Create 401 unauthenticated ->", unauthenticated.status);
  console.log("Assessment Create 403 resident ->", residentCaller.status);
  console.log("Assessment Create 403 cross-dept prof ->", crossDeptProfessor.status);
  console.log("Assessment Create nonexistent student (403 by design, studentAccess) ->", nonexistent.status);
  console.log("Assessment Create 403 same-dept prof (null mentor) ->", sameDeptNullMentor.status, sameDeptNullMentor.body?.message);
  console.log("Assessment Create 403 same-dept non-mentor prof ->", sameDeptNonMentor.status, sameDeptNonMentor.body?.message);
  console.log("Assessment Create 201 mentor prof ->", mentorCreate.status);
  console.log("Assessment Create 201 HOD non-mentor ->", hodNonMentorCreate.status);
  console.log("Assessment Read 200 same-dept non-mentor prof ->", nonMentorRead.status);

  assert.equal(unauthenticated.status, 401);
  assert.equal(residentCaller.status, 403);
  assert.equal(crossDeptProfessor.status, 403);
  // nonexistent student (403 by design, studentAccess): router.use("/:studentId", studentAccess) rejects missing students with 403 so IDs cannot be probed
  assert.equal(nonexistent.status, 403);
  assert.equal(sameDeptNullMentor.status, 403);
  assert.equal(sameDeptNullMentor.body.message, "Only the resident's mentor or the HOD can add an assessment");
  assert.equal(sameDeptNonMentor.status, 403);
  assert.equal(sameDeptNonMentor.body.message, "Only the resident's mentor or the HOD can add an assessment");
  assert.equal(mentorCreate.status, 201);
  assert.equal(hodNonMentorCreate.status, 201);
  assert.equal(nonMentorRead.status, 200);
  assert.ok(Array.isArray(nonMentorRead.body));
  // A professor sees only assessments they recorded (reads are unchanged by F3).
  assert.equal(nonMentorRead.body.length, 0);
});
