import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds } from "./support.js";
import {
  engine,
  db,
  collegesTable,
  departmentConfigsTable,
  procedureTypesTable,
  usersTable,
} from "./database.js";

let runtime: Awaited<ReturnType<typeof setup>>;
let deanA: { id: number; token: string };
let deanB: { id: number; token: string };
let procType0Id: number;

before(async () => {
  runtime = await setup();

  const [collegeA] = await db.select({ id: collegesTable.id }).from(collegesTable).limit(1);
  const [collegeB] = await db
    .insert(collegesTable)
    .values({ name: "Other Test College", code: "other-test-college", acceptingRegistrations: false })
    .returning({ id: collegesTable.id });

  const [uA] = await db
    .insert(usersTable)
    .values({
      fullName: "Dean College A",
      email: "dean-a@example.test",
      role: "dean",
      status: "approved",
      collegeId: collegeA.id,
    })
    .returning({ id: usersTable.id });
  const [uB] = await db
    .insert(usersTable)
    .values({
      fullName: "Dean College B",
      email: "dean-b@example.test",
      role: "dean",
      status: "approved",
      collegeId: collegeB.id,
    })
    .returning({ id: usersTable.id });

  deanA = { id: uA.id, token: jwt.sign({ id: uA.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }) };
  deanB = { id: uB.id, token: jwt.sign({ id: uB.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }) };

  const [proc0] = await db
    .select({ id: procedureTypesTable.id })
    .from(procedureTypesTable)
    .where(eq(procedureTypesTable.departmentId, departmentIds[0]))
    .limit(1);
  procType0Id = proc0.id;
});

after(async () => {
  if (runtime) await new Promise<void>((resolve) => runtime.server.close(() => resolve()));
  await engine.close();
});

const call = (path: string, who?: keyof typeof a | { token: string }, method = "GET", body?: unknown) => {
  const account = typeof who === "string" ? a[who] : who;
  return request(runtime.base, path, account as any, method, body);
};

test("new PGIMER/PGMER features stay disabled (403) for departments that have not enabled them", async () => {
  assert.equal((await call(`/students/${a.student1.studentId}/attendance/monthly-summary`, "student1")).status, 403);
  assert.equal((await call(`/competency-assessments/students/${a.student1.studentId}`, "student1")).status, 403);
  assert.equal((await call(`/students/${a.student1.studentId}/alerts`, "student1")).status, 403);
  assert.equal((await call(`/students/${a.student1.studentId}/certifications`, "student1", "POST", {
    title: "BLS",
    provider: "AHA",
    issueDate: "2026-01-01",
    expiryDate: "2028-01-01",
    certificateNumber: "CERT-123",
  })).status, 403);
});

test("Parts 2-6 enforce auth (401), ownership/scope (403), 404, and succeed (200/201) when enabled", async () => {
  await db
    .update(departmentConfigsTable)
    .set({
      enabledFeatures: {
        procedureExperience: true,
        pgmerAttendanceRules: true,
        extendedLogbookFields: true,
        competencyAssessments: true,
        rotationProcedureAlerts: true,
      },
    })
    .where(eq(departmentConfigsTable.departmentId, departmentIds[0]));

  // Part 2: Attendance weekly_off, 80% monthly summary, HOD countersign, training extension
  assert.equal((await call("/professors/attendance", "faculty0", "POST", {
    date: "2026-10-01",
    records: [{ studentId: a.student0.studentId, status: "present" }],
  })).status, 200);
  assert.equal((await call("/professors/attendance", "faculty0", "POST", {
    date: "2026-10-02",
    records: [{ studentId: a.student0.studentId, status: "weekly_off" }],
  })).status, 200);

  assert.equal((await call(`/students/${a.student0.studentId}/attendance/monthly-summary`)).status, 401);
  assert.equal((await call(`/students/${a.student0.studentId}/attendance/monthly-summary`, "student1")).status, 403);
  assert.equal((await call("/students/999999/attendance/monthly-summary", "hod0")).status, 403);
  const summaryRes = await call(`/students/${a.student0.studentId}/attendance/monthly-summary`, "student0");
  assert.equal(summaryRes.status, 200);
  assert.equal(summaryRes.body.months[0].attendancePercent, 100);
  assert.equal(summaryRes.body.months[0].eligible, true);
  assert.equal(summaryRes.body.months[0].weeklyOffDays, 1);

  assert.equal((await call(`/admin/students/${a.student0.studentId}/attendance/countersign`, "hod0", "POST", {
    month: "2026-10",
    remarks: "Verified",
  })).status, 200);

  assert.equal((await call(`/admin/students/${a.student0.studentId}/training-extension`, "hod0", "PATCH", {
    trainingExtensionDays: 14,
    trainingExtensionReason: "Medical leave extension",
  })).status, 200);

  // Part 3: Extended posting, certification, publication fields
  const certRes = await call(`/students/${a.student0.studentId}/certifications`, "student0", "POST", {
    title: "Good Clinical Practice (GCP)",
    provider: "NMC",
    issueDate: "2026-01-01",
    expiryDate: "2028-01-01",
    certificateNumber: "GCP-2026-01",
  });
  assert.equal(certRes.status, 201);
  assert.equal(certRes.body.certificateNumber, "GCP-2026-01");

  const confRes = await call(`/students/${a.student0.studentId}/conference-logs`, "student0", "POST", {
    conferenceName: "PEDICON 2026",
    conferenceType: "conference",
    role: "presented",
    date: "2026-03-10",
    paperTitle: "Neonatal Sepsis Outcomes",
    journalName: "Indian Pediatrics",
    publicationYear: 2026,
    doi: "10.1007/s13312-026-0001-x",
    authorshipPosition: "First Author",
  });
  assert.equal(confRes.status, 201);
  assert.equal(confRes.body.doi, "10.1007/s13312-026-0001-x");

  // Part 4: Competency-based assessments (Mini-CEX, DOPS, AETCOM, 360)
  assert.equal((await call(`/competency-assessments/students/${a.student0.studentId}`)).status, 401);
  assert.equal((await call(`/competency-assessments/students/${a.student0.studentId}`, "student1")).status, 403);
  assert.equal((await call("/competency-assessments/students/999999", "hod0")).status, 404);
  const wbaCreate = await call(`/competency-assessments/students/${a.student0.studentId}`, "faculty0", "POST", {
    assessmentKind: "mini_cex",
    title: "NICU Respiratory Distress Assessment",
    date: "2026-10-05",
    rating: 7,
    milestoneAchieved: true,
    clinicalSetting: "NICU",
    feedback: "Strong clinical reasoning",
  });
  assert.equal(wbaCreate.status, 201);
  const wbaList = await call(`/competency-assessments/students/${a.student0.studentId}`, "student0");
  assert.equal(wbaList.status, 200);
  assert.equal(wbaList.body.data.length, 1);

  // Part 5: Director / Dean summary (college-scoped)
  assert.equal((await call("/dean/summary")).status, 401);
  assert.equal((await call("/dean/summary", "hod0")).status, 403);
  const deanARes = await call("/dean/summary", deanA);
  assert.equal(deanARes.status, 200);
  assert.ok(deanARes.body.departments.length >= 1);
  const deanBRes = await call("/dean/summary", deanB);
  assert.equal(deanBRes.status, 200);
  assert.equal(deanBRes.body.departments.length, 0);

  // Part 6: Weekly prompts & per-rotation procedure target alerts
  assert.equal((await call("/admin/rotation-procedure-targets", "hod0", "PUT", {
    postingValue: "unit-0",
    procedureTypeId: procType0Id,
    required: 5,
  })).status, 200);
  assert.equal((await call(`/students/${a.student0.studentId}/postings`, "student0", "POST", {
    ward: "unit-0",
    startDate: "2026-10-01",
    endDate: "2026-10-31",
    supervisorId: String(a.faculty0.id),
    unitHeadName: "Dr. Unit Head",
  })).status, 201);

  const alertsRes = await call(`/students/${a.student0.studentId}/alerts`, "student0");
  assert.equal(alertsRes.status, 200);
  assert.equal(alertsRes.body.weeklyPrompt.due, true);
  assert.equal(alertsRes.body.rotationAlerts.length, 1);
  assert.equal(alertsRes.body.rotationAlerts[0].behindSchedule, true);
});
