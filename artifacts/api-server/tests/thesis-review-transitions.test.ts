import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { setup, request, accounts as a } from "./support.js";
import { engine, db, researchTable, auditTable } from "./database.js";

const NONEXISTENT_STUDENT_ID = 99999;
const THESIS_TITLE = "F5 Transition Test Thesis";
const DISTINCTIVE_REMARK = "Distinctive-F5-Remark-XYZ-98765";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => { runtime = await setup(); });
after(async () => {
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

const call = (path: string, who?: keyof typeof a, method = "GET", body?: unknown) =>
  request(runtime.base, path, who ? a[who] : undefined, method, body);

async function getThesisRow(studentId: number) {
  const [row] = await db.select().from(researchTable).where(eq(researchTable.studentId, studentId)).limit(1);
  return row;
}

async function getAuditRows(thesisId: string) {
  return db.select().from(auditTable)
    .where(and(eq(auditTable.tableName, "research"), eq(auditTable.recordId, thesisId)));
}

test("PATCH /students/:studentId/thesis/review enforces §11 access, transitions, audit and concurrency", async () => {
  const studentId = a.student0.studentId!;
  const noThesisStudentId = a.student20.studentId!;
  const path = `/students/${studentId}/thesis/review`;
  const noThesisPath = `/students/${noThesisStudentId}/thesis/review`;

  const created = await call(`/students/${studentId}/thesis`, "student0", "POST", {
    thesisTitle: THESIS_TITLE,
    guideId: a.faculty0.id,
    coGuideId: a.faculty20.id,
    protocolSubmissionDate: null,
    iecClearanceDate: null,
    dataCollectionStartDate: null,
    dataCollectionEndDate: null,
    submissionDate: null,
  });
  assert.equal(created.status, 200);
  const thesisId = created.body.data.id as string;

  // Clear coGuideId first so faculty20 is tested as a same-department non-guide professor.
  await db.update(researchTable).set({ coGuideId: null }).where(eq(researchTable.id, thesisId));

  // §11 Cases: 401, 403 (non-guide same dept / cross dept / student), 404 (no thesis), 200 (guide)
  const unauthenticated = await call(path, undefined, "PATCH", { protocolStatus: "submitted" });
  const residentCaller = await call(path, "student0", "PATCH", { protocolStatus: "submitted" });
  const nonGuideSameDept = await call(path, "faculty20", "PATCH", { protocolStatus: "submitted" });
  const crossDeptProf = await call(path, "faculty1", "PATCH", { protocolStatus: "submitted" });
  const nonexistentThesis = await call(noThesisPath, "hod0", "PATCH", { protocolStatus: "submitted" });
  const nonexistentStudent = await call(`/students/${NONEXISTENT_STUDENT_ID}/thesis/review`, "hod0", "PATCH", { protocolStatus: "submitted" });
  const guideSubmit = await call(path, "faculty0", "PATCH", { protocolStatus: "submitted" });

  console.log(`PATCH /api${path} [unauthenticated] -> ${unauthenticated.status}`);
  console.log(`PATCH /api${path} [resident] -> ${residentCaller.status}`);
  console.log(`PATCH /api${path} [non-guide same-dept prof] -> ${nonGuideSameDept.status}`);
  console.log(`PATCH /api${path} [cross-dept prof] -> ${crossDeptProf.status}`);
  console.log(`PATCH /api${noThesisPath} [nonexistent thesis] -> ${nonexistentThesis.status}`);
  console.log(`PATCH /api/students/${NONEXISTENT_STUDENT_ID}/thesis/review [nonexistent student, studentAccess 403] -> ${nonexistentStudent.status}`);
  console.log(`PATCH /api${path} [guide pending->submitted] -> ${guideSubmit.status}`);

  assert.equal(unauthenticated.status, 401);
  assert.equal(residentCaller.status, 403);
  assert.equal(nonGuideSameDept.status, 403);
  assert.equal(crossDeptProf.status, 403);
  assert.equal(nonexistentThesis.status, 404);
  assert.equal(nonexistentStudent.status, 403);
  assert.equal(guideSubmit.status, 200);
  assert.equal(guideSubmit.body.data.protocolStatus, "submitted");

  let audits = await getAuditRows(thesisId);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, "UPDATE");
  assert.equal(audits[0].performedById, a.faculty0.id);
  assert.deepEqual(audits[0].beforeState, { milestone: "protocolStatus", status: "pending" });
  assert.deepEqual(audits[0].afterState, { milestone: "protocolStatus", status: "submitted", remarksChanged: false });

  // Illegal skip: pending -> approved on midTermStatus -> 400 naming milestone, row unchanged, no audit row
  const illegalSkip = await call(path, "faculty0", "PATCH", { midTermStatus: "approved" });
  console.log(`PATCH /api${path} [guide pending->approved skip] -> ${illegalSkip.status}`);
  assert.equal(illegalSkip.status, 400);
  assert.match(illegalSkip.body.message, /midTermStatus/);
  assert.equal((await getThesisRow(studentId)).midTermStatus, "pending");
  assert.equal((await getAuditRows(thesisId)).length, 1);

  // Atomic validation: legal change on protocolStatus + illegal skip on midTermStatus -> 400, nothing written
  const mixedInvalid = await call(path, "faculty0", "PATCH", {
    protocolStatus: "approved",
    midTermStatus: "approved",
  });
  console.log(`PATCH /api${path} [mixed valid+invalid] -> ${mixedInvalid.status}`);
  assert.equal(mixedInvalid.status, 400);
  assert.match(mixedInvalid.body.message, /midTermStatus/);
  assert.equal((await getThesisRow(studentId)).protocolStatus, "submitted");
  assert.equal((await getThesisRow(studentId)).midTermStatus, "pending");
  assert.equal((await getAuditRows(thesisId)).length, 1);

  // Legal submitted -> approved with distinctive remarks -> 200, audit row excludes remarks text
  const guideApprove = await call(path, "faculty0", "PATCH", {
    protocolStatus: "approved",
    midTermStatus: "pending",
    finalSubmissionStatus: "pending",
    remarks: DISTINCTIVE_REMARK,
  });
  console.log(`PATCH /api${path} [guide submitted->approved + remarks] -> ${guideApprove.status}`);
  assert.equal(guideApprove.status, 200);
  assert.equal(guideApprove.body.data.protocolStatus, "approved");
  assert.equal(guideApprove.body.data.facultyRemarks, DISTINCTIVE_REMARK);
  audits = await getAuditRows(thesisId);
  assert.equal(audits.length, 2);
  const approveAudit = audits.find((r) => (r.afterState as any)?.status === "approved");
  assert.ok(approveAudit, "audit row for submitted->approved exists");
  assert.deepEqual(approveAudit.beforeState, { milestone: "protocolStatus", status: "submitted" });
  assert.deepEqual(approveAudit.afterState, { milestone: "protocolStatus", status: "approved", remarksChanged: true });

  // Same-value resend (all three milestones unchanged) -> 200, no audit row
  const sameResend = await call(path, "faculty0", "PATCH", {
    protocolStatus: "approved",
    midTermStatus: "pending",
    finalSubmissionStatus: "pending",
  });
  console.log(`PATCH /api${path} [same-value resend] -> ${sameResend.status}`);
  assert.equal(sameResend.status, 200);
  assert.equal((await getAuditRows(thesisId)).length, 2);

  // Guide professor approved -> pending -> 403, row unchanged, no audit row
  const guideUnapprove = await call(path, "faculty0", "PATCH", { protocolStatus: "pending" });
  console.log(`PATCH /api${path} [guide approved->pending] -> ${guideUnapprove.status}`);
  assert.equal(guideUnapprove.status, 403);
  assert.equal((await getThesisRow(studentId)).protocolStatus, "approved");
  assert.equal((await getAuditRows(thesisId)).length, 2);

  // Mixed 400 + 403 by professor -> 403 (permission first), nothing written
  const mixedPermAndIllegal = await call(path, "faculty0", "PATCH", {
    midTermStatus: "approved", // illegal 400
    protocolStatus: "pending", // forbidden 403 for professor
  });
  console.log(`PATCH /api${path} [mixed 400+403 by guide] -> ${mixedPermAndIllegal.status}`);
  assert.equal(mixedPermAndIllegal.status, 403);
  assert.equal((await getThesisRow(studentId)).protocolStatus, "approved");
  assert.equal((await getThesisRow(studentId)).midTermStatus, "pending");
  assert.equal((await getAuditRows(thesisId)).length, 2);

  // Illegal approved -> submitted (even by HOD) -> 400, row unchanged, no audit row
  const hodApprovedToSubmitted = await call(path, "hod0", "PATCH", { protocolStatus: "submitted" });
  console.log(`PATCH /api${path} [HOD approved->submitted] -> ${hodApprovedToSubmitted.status}`);
  assert.equal(hodApprovedToSubmitted.status, 400);
  assert.match(hodApprovedToSubmitted.body.message, /protocolStatus/);
  assert.equal((await getThesisRow(studentId)).protocolStatus, "approved");
  assert.equal((await getAuditRows(thesisId)).length, 2);

  // HOD approved -> pending -> 200 with audit row
  const hodUnapprove = await call(path, "hod0", "PATCH", { protocolStatus: "pending" });
  console.log(`PATCH /api${path} [HOD approved->pending] -> ${hodUnapprove.status}`);
  assert.equal(hodUnapprove.status, 200);
  assert.equal(hodUnapprove.body.data.protocolStatus, "pending");
  audits = await getAuditRows(thesisId);
  assert.equal(audits.length, 3);
  const hodAudit = audits.find((r) => r.performedById === a.hod0.id);
  assert.ok(hodAudit, "HOD un-approve audit row exists");
  assert.deepEqual(hodAudit.beforeState, { milestone: "protocolStatus", status: "approved" });
  assert.deepEqual(hodAudit.afterState, { milestone: "protocolStatus", status: "pending", remarksChanged: false });

  // Guide submitted -> pending (return) -> 200 with audit row
  const midSubmit = await call(path, "faculty0", "PATCH", { midTermStatus: "submitted" });
  assert.equal(midSubmit.status, 200);
  const midReturn = await call(path, "faculty0", "PATCH", { midTermStatus: "pending" });
  console.log(`PATCH /api${path} [guide submitted->pending] -> ${midReturn.status}`);
  assert.equal(midReturn.status, 200);
  assert.equal(midReturn.body.data.midTermStatus, "pending");
  audits = await getAuditRows(thesisId);
  assert.equal(audits.length, 5);

  // Co-guide pending -> submitted -> 200 with audit row
  await db.update(researchTable).set({ coGuideId: a.faculty20.id }).where(eq(researchTable.id, thesisId));
  const coGuideSubmit = await call(path, "faculty20", "PATCH", { finalSubmissionStatus: "submitted" });
  console.log(`PATCH /api${path} [co-guide pending->submitted] -> ${coGuideSubmit.status}`);
  assert.equal(coGuideSubmit.status, 200);
  assert.equal(coGuideSubmit.body.data.finalSubmissionStatus, "submitted");
  audits = await getAuditRows(thesisId);
  assert.equal(audits.length, 6);
  assert.ok(audits.some((r) => r.performedById === a.faculty20.id));

  // Verify no remarks text, thesis title, or facultyRemarks field leaked into any audit row
  const serializedAudits = JSON.stringify(audits);
  assert.equal(serializedAudits.includes(DISTINCTIVE_REMARK), false, "audit rows must never contain remarks text");
  assert.equal(serializedAudits.includes(THESIS_TITLE), false, "audit rows must never contain thesis title");
  assert.equal(serializedAudits.includes("facultyRemarks"), false, "audit rows must never include facultyRemarks");

  // Concurrent-change guard: stored status changes between handler read and transaction update -> 409
  const auditCountBeforeConflict = audits.length;
  const originalTransaction = db.transaction;
  let injected = false;
  (db as any).transaction = async (fn: any, ...rest: any[]) => {
    if (!injected) {
      injected = true;
      await db.update(researchTable).set({ finalSubmissionStatus: "pending" }).where(eq(researchTable.id, thesisId));
    }
    return originalTransaction.call(db, fn, ...rest);
  };
  let conflictRes;
  try {
    conflictRes = await call(path, "faculty0", "PATCH", { finalSubmissionStatus: "approved" });
  } finally {
    (db as any).transaction = originalTransaction;
  }
  console.log(`PATCH /api${path} [concurrent status change] -> ${conflictRes.status}`);
  assert.equal(conflictRes.status, 409);
  assert.equal((await getThesisRow(studentId)).finalSubmissionStatus, "pending");
  assert.equal((await getAuditRows(thesisId)).length, auditCountBeforeConflict);
});
