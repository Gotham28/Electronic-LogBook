import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup, request, accounts, departmentIds, Account } from "./support.js";
import { db, departmentsTable, departmentConfigsTable, studentsTable, getTestCollegeId } from "./database.js";
import { resolveConfigDepartmentId } from "../src/lib/department-config-source.js";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";

describe("Mirror Test Department (AGENTS.md §3, §6, §11)", () => {
  let server: any;
  let base: string;
  let sourceDepartmentId: number;
  let mirrorDepartmentId: number;
  let realHod: Account;
  let mirrorHod: Account;
  let mirrorProf: Account;
  let testStudent: Account;

  before(async () => {
    const initialized = await setup();
    server = initialized.server;
    base = initialized.base;

    // We'll use Pediatrics (index 0) as the source
    sourceDepartmentId = departmentIds[0];
    realHod = accounts["hod0"];

    // Create the mirror department
    const [mirror] = await db.insert(departmentsTable).values({
      name: "Pediatrics (Test)",
      code: "TEST-MIRROR",
      isTest: true,
      configSourceDepartmentId: sourceDepartmentId,
      collegeId: await getTestCollegeId()
    }).returning();
    mirrorDepartmentId = mirror.id;

    // Insert mirror HOD
    const [user] = await db.insert((await import("./database.js")).usersTable).values({
      fullName: "Mirror HOD",
      email: "mirror-hod@example.test",
      role: "hod",
      status: "approved",
      departmentId: mirrorDepartmentId,
      passwordHash: "test-hash"
    }).returning();
    
    mirrorHod = {
      id: user.id,
      email: user.email,
      role: "hod",
      departmentId: mirrorDepartmentId,
      token: jwt.sign({ id: user.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" })
    };

    // Insert mirror prof
    const [pUser] = await db.insert((await import("./database.js")).usersTable).values({
      fullName: "Mirror Prof", email: "mirror-prof@example.test", role: "professor", status: "approved",
      departmentId: mirrorDepartmentId, passwordHash: "test-hash"
    }).returning();
    mirrorProf = {
      id: pUser.id, email: pUser.email, role: "professor", departmentId: mirrorDepartmentId,
      token: jwt.sign({ id: pUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" })
    };

    // Insert mirror student
    const [sUser] = await db.insert((await import("./database.js")).usersTable).values({
      fullName: "Mirror Student",
      email: "mirror-student@example.test",
      role: "student",
      status: "approved",
      departmentId: mirrorDepartmentId,
      passwordHash: "test-hash"
    }).returning();
    const [student] = await db.insert(studentsTable).values({ userId: sUser.id, batch: "2026",
      registrationNumber: "TEST-" + sUser.id, kuhsId: "UNIV-" + sUser.id, specialty: "Pediatrics (Test)", dateOfJoining: "2026-01-01" }).returning();
    testStudent = {
      id: sUser.id,
      studentId: student.id,
      email: sUser.email,
      role: "student",
      departmentId: mirrorDepartmentId,
      token: jwt.sign({ id: sUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" })
    };
  });

  after(() => {
    if (server) server.close();
  });

  it("Settings write - 401 unauthenticated", async () => {
    const response = await request(base, "/admin/department/procedures/999", undefined, "PATCH", { required: 15 });
    assert.equal(response.status, 401);
  });

  it("Settings write - 403 test HOD on mirror department", async () => {
    const procedureTypesTable = (await import("./database.js")).procedureTypesTable;
    const [proc] = await db.select().from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, sourceDepartmentId));
    const beforeReq = proc.required;

    const response = await request(base, `/admin/department/procedures/${proc.id}`, mirrorHod, "PATCH", { required: 15 });
    
    assert.equal(response.status, 403);
    assert.equal(response.body.message, "Test departments cannot modify mirrored settings");

    const [afterProc] = await db.select().from(procedureTypesTable).where(eq(procedureTypesTable.id, proc.id));
    assert.equal(beforeReq, afterProc.required);
  });

  it("Settings write - 200 real HOD on own department", async () => {
    const procedureTypesTable = (await import("./database.js")).procedureTypesTable;
    const [proc] = await db.select().from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, sourceDepartmentId));

    const response = await request(base, `/admin/department/procedures/${proc.id}`, realHod, "PATCH", { required: 15 });
    assert.equal(response.status, 200);
    assert.equal(response.body.required, 15);
  });

  it("Settings write - 404 nonexistent procedure", async () => {
    const response = await request(base, `/admin/department/procedures/999999`, realHod, "PATCH", { required: 15 });
    assert.equal(response.status, 404);
  });

  it("/:departmentId/analytics as test HOD -> only test-department students", async () => {
    const response = await request(base, `/departments/${mirrorDepartmentId}/analytics`, mirrorHod);
    assert.equal(response.status, 200);
    assert.equal(response.body.totalStudents, 1);
    assert.equal(response.body.students[0].name, "Mirror Student");
  });

  it("Mirror department read returns source settings without leaking test fields", async () => {
    const response = await request(base, `/departments/${mirrorDepartmentId}/catalog`, testStudent);
    assert.equal(response.status, 200);
    
    assert.equal(response.body.department.isTest, undefined);
    assert.equal(response.body.department.configSourceDepartmentId, undefined);

    const realResponse = await request(base, `/departments/${sourceDepartmentId}/catalog`, accounts["student0"]);
    
    assert.deepEqual(response.body.config, realResponse.body.config);
    assert.deepEqual(response.body.procedures, realResponse.body.procedures);
    assert.deepEqual(response.body.postings, realResponse.body.postings);
  });

  it("Registering into a mirror department is rejected", async () => {
    const response = await request(base, "/auth/register", undefined, "POST", {
      fullName: "Gap Test", email: "gap-test@example.com", password: "Test-only-pass-492!",
      registrationNumber: "GAP-123", batch: "2026", dateOfJoining: "2026-01-01",
      kuhsId: "KUHS-GAP", departmentId: mirrorDepartmentId, verificationToken: "dummy"
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.message, "Choose an available department");
  });

  it("resolveConfigDepartmentId fails closed", async () => {
    await assert.rejects(async () => {
      await resolveConfigDepartmentId(999999);
    }, /not found/);

    // Create a chain (mirror of a mirror)
    const [chainMirror] = await db.insert(departmentsTable).values({
      name: "Chain Mirror", code: "CHAIN", isTest: true, configSourceDepartmentId: mirrorDepartmentId, collegeId: await getTestCollegeId()
    }).returning();

    await assert.rejects(async () => {
      await resolveConfigDepartmentId(chainMirror.id);
    }, /is itself a test department/);
  });

  it("GET /api/departments excludes isTest=true departments", async () => {
    const response = await request(base, "/departments");
    assert.equal(response.status, 200);
    
    const body = response.body as { id: number }[];
    const hasSource = body.some(d => d.id === sourceDepartmentId);
    const hasMirror = body.some(d => d.id === mirrorDepartmentId);
    
    assert.equal(hasSource, true);
    assert.equal(hasMirror, false);
  });

  it("Test student's procedure-log submission succeeds against mirror (resolves catalog against real)", async () => {
    const realResponse = await request(base, `/departments/${sourceDepartmentId}/catalog`, accounts["student0"]);
    const proc = realResponse.body.procedures[0];
    const compLevel = realResponse.body.competencyLevels[0];

    const configRes = await request(base, "/admin/department/config", realHod, "POST", {
      enabledFeatures: { procedureExperience: true }
    });
    assert.equal(configRes.status, 200);

    const response = await request(base, `/students/${testStudent.studentId}/procedure-logs`, testStudent, "POST", {
      supervisorId: String(mirrorProf.id),
      procedureGroup: proc.group,
      procedureName: proc.name,
      date: "2026-09-21",
      patientUhid: "UHID-123",
      patientAge: "10 years",
      competencyLevel: compLevel ? compLevel.value : "N/A"
    });
    
    assert.equal(response.status, 201);
  });

  it("Test student's leave-record submission succeeds (resolves leave_type against real)", async () => {
    const realResponse = await request(base, `/departments/${sourceDepartmentId}/catalog`, accounts["student0"]);
    const leaveType = realResponse.body.leaveTypes.find((l: any) => l.value === "casual");

    const response = await request(base, `/students/${testStudent.studentId}/leave-records`, testStudent, "POST", {
      startDate: "2026-10-01",
      endDate: "2026-10-05",
      leaveType: leaveType ? leaveType.value : "casual",
      reason: "Test leave"
    });
    
    assert.equal(response.status, 201);
  });

  it("Test student case-log submission is visible to test prof and HOD", async () => {
    // Post a case log assigned to the Prof
    const profLog = await request(base, `/students/${testStudent.studentId}/case-logs`, testStudent, "POST", {
      supervisorId: String(mirrorProf.id),
      date: "2026-09-21",
      patientAge: "5",
      patientGender: "male",
      diagnosisFinal: "Test Diagnosis"
    });
    assert.equal(profLog.status, 201);

    // Post a case log explicitly assigned to the HOD
    const hodLog = await request(base, `/students/${testStudent.studentId}/case-logs`, testStudent, "POST", {
      supervisorId: String(mirrorHod.id),
      date: "2026-09-21",
      patientAge: "5",
      patientGender: "male",
      diagnosisFinal: "Test Diagnosis HOD"
    });
    assert.equal(hodLog.status, 201);

    // Test prof queue
    const profRes = await request(base, `/professors/${mirrorProf.id}/review-queue`, mirrorProf);
    assert.equal(profRes.status, 200);
    const foundProf = profRes.body.pendingReviews.some((l: any) => l.logType === "case" && l.dbId === profLog.body.id);
    assert.equal(foundProf, true, "Prof queue should include the case log");

    // Test HOD queue view
    const hodRes = await request(base, `/professors/${mirrorHod.id}/review-queue`, mirrorHod);
    assert.equal(hodRes.status, 200);
    
    const hodSeesProfLog = hodRes.body.pendingReviews.some((l: any) => l.logType === "case" && l.dbId === profLog.body.id);
    assert.equal(hodSeesProfLog, false, "HOD queue should not include logs assigned to another professor");

    const hodSeesHodLog = hodRes.body.pendingReviews.some((l: any) => l.logType === "case" && l.dbId === hodLog.body.id);
    assert.equal(hodSeesHodLog, true, "HOD queue should include logs explicitly assigned to them");

    // Real HOD logs view shouldn't see it
    const realHodRes = await request(base, `/professors/${realHod.id}/review-queue`, realHod);
    const foundReal = realHodRes.body.pendingReviews.some((l: any) => l.logType === "case" && l.dbId === hodLog.body.id);
    const foundRealProf = realHodRes.body.pendingReviews.some((l: any) => l.logType === "case" && l.dbId === profLog.body.id);
    assert.equal(foundReal, false, "Real HOD should not see test case logs");
    assert.equal(foundRealProf, false, "Real HOD should not see test case logs assigned to prof");
  });

  it("Real-department assignmentTypesTable change is visible on mirror", async () => {
    const postRes = await request(base, `/assignments/types`, realHod, "POST", {
      name: "Mirror Test Assignment",
      description: "Test description"
    });
    assert.equal(postRes.status, 201);

    const mirrorRes = await request(base, `/assignments/types`, mirrorHod, "GET");
    assert.equal(mirrorRes.status, 200);
    const found = mirrorRes.body.some((t: any) => t.id === postRes.body.id);
    assert.equal(found, true, "Mirror should see real department assignment types");
  });

  it("Write to assignmentTypesTable scoped to a mirror department returns 403", async () => {
    const postRes = await request(base, `/assignments/types`, mirrorHod, "POST", {
      name: "Mirror Illegal Assignment",
      description: "Test description"
    });
    assert.equal(postRes.status, 403);
    assert.equal(postRes.body.message, "Test departments cannot modify mirrored settings");
  });

  it("Write to assignmentTypesTable - 401 unauthenticated", async () => {
    const postRes = await request(base, `/assignments/types`, undefined, "POST", {
      name: "Mirror Illegal Assignment",
      description: "Test description"
    });
    assert.equal(postRes.status, 401);
  });

  it("Deleting a mirror department whose faculty member is a unit chief succeeds", async () => {
    const { usersTable, psychiatryUnitChiefsTable, psychiatryEntriesTable } = await import("./database.js");
    const collegeId = await getTestCollegeId();

    const [tempSource] = await db.insert(departmentsTable).values({
      name: "Psychiatry Chief Source",
      code: "TEST-CHIEF-SRC",
      isTest: false,
      collegeId,
    }).returning();

    const [tempMirror] = await db.insert(departmentsTable).values({
      name: "Psychiatry Chief Source (Test)",
      code: "TEST-CHIEF-MIRROR",
      isTest: true,
      configSourceDepartmentId: tempSource.id,
      collegeId,
    }).returning();

    const [tempHod] = await db.insert(usersTable).values({
      fullName: "Mirror Chief HOD",
      email: "mirror-chief-hod@example.test",
      role: "hod",
      status: "approved",
      departmentId: tempMirror.id,
      passwordHash: "test-hash",
    }).returning();

    const [tempProf] = await db.insert(usersTable).values({
      fullName: "Mirror Chief Prof",
      email: "mirror-chief-prof@example.test",
      role: "professor",
      status: "approved",
      departmentId: tempMirror.id,
      passwordHash: "test-hash",
    }).returning();

    const [tempStudentUser] = await db.insert(usersTable).values({
      fullName: "Mirror Chief Student",
      email: "mirror-chief-student@example.test",
      role: "student",
      status: "approved",
      departmentId: tempMirror.id,
      passwordHash: "test-hash",
    }).returning();
    const [tempStudent] = await db.insert(studentsTable).values({
      userId: tempStudentUser.id,
      batch: "2026",
      registrationNumber: `TEST-CHIEF-${tempStudentUser.id}`,
      kuhsId: `UNIV-CHIEF-${tempStudentUser.id}`,
      specialty: tempMirror.name,
      dateOfJoining: "2026-01-01",
    }).returning();

    await db.insert(psychiatryUnitChiefsTable).values({
      departmentId: tempMirror.id,
      unit: "Unit 1",
      userId: tempProf.id,
      updatedBy: tempHod.id,
    });

    await db.insert(psychiatryEntriesTable).values({
      departmentId: tempMirror.id,
      studentId: tempStudent.id,
      section: "long",
      month: "2026-10",
      reviewerId: tempProf.id,
      consultantId: tempProf.id,
      previousVerifiedBy: tempProf.id,
      status: "pending",
      values: { age: "30", sex: "Male", month: "2026-10", unit: "Unit 1" },
      diagnosisRows: [],
    });

    const [adminUser] = await db.insert(usersTable).values({
      fullName: "Mirror Delete Admin",
      email: "mirror-delete-admin@example.test",
      role: "admin",
      status: "approved",
      departmentId: null,
      passwordHash: "test-hash",
    }).returning();
    const adminAccount: Account = {
      id: adminUser.id,
      email: adminUser.email,
      role: "admin",
      departmentId: 0,
      token: jwt.sign({ id: adminUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
    };

    const deleteRes = await request(base, `/superadmin/departments/${tempSource.id}`, adminAccount, "DELETE");
    assert.equal(deleteRes.status, 200, JSON.stringify(deleteRes.body));

    assert.equal((await db.select().from(departmentsTable).where(eq(departmentsTable.id, tempMirror.id))).length, 0);
    assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, tempProf.id))).length, 0);
    assert.equal((await db.select().from(psychiatryUnitChiefsTable).where(eq(psychiatryUnitChiefsTable.departmentId, tempMirror.id))).length, 0);
    assert.equal((await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.departmentId, tempMirror.id))).length, 0);
  });
});
