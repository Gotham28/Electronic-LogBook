import { before, after, test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { applyMigrations } from "../../../lib/db/src/migrations.js";
import { setup, request, accounts as a, password } from "./support.js";
import {
  engine,
  migrationConnection,
  db,
  collegesTable,
  departmentsTable,
  departmentConfigsTable,
  departmentCatalogTable,
  procedureTypesTable,
  usersTable,
  studentsTable,
} from "./database.js";

const EXPECTED_ACADEMICS = [
  "Case presentation",
  "Conference attended",
  "Conferences presentations",
  "Group discussion",
  "Journal club",
  "Lectures",
  "Seminar",
  "Undergraduate teaching",
];

const EXPECTED_PROCEDURE_GROUPS = [
  "Emergency procedures",
  "OP procedure",
  "Operations assisted",
];

test("0048 migration configures only Kannur ENT real department and preserves existing logs", async () => {
  const migration48 = "0048_kannur_ent_setup.sql";
  const migration48Sql = await readFile(
    new URL(`../../../lib/db/migrations/${migration48}`, import.meta.url),
    "utf8",
  );
  const database = new PGlite();
  const connection = migrationConnection(database);

  try {
    // Run migrations 0001..0047 first, skipping 0048 so we can seed pre-0048 rows.
    await applyMigrations({
      query: async (statement, values) => {
        if (
          statement === migration48Sql ||
          (statement.startsWith("INSERT INTO elogbook_migrations") && values?.[0] === migration48)
        ) {
          return { rows: [] };
        }
        return connection.query(statement, values);
      },
    });

    const kannurId = (
      await database.query<{ id: number }>("SELECT id FROM colleges WHERE code = 'kannur-medical-college'")
    ).rows[0].id;
    const otherCollegeId = (
      await database.query<{ id: number }>(
        "INSERT INTO colleges (name, code) VALUES ('Kozhikode Medical College', 'kozhikode-mc') RETURNING id",
      )
    ).rows[0].id;

    // Seed Kannur ENT (real), Kannur ENT test mirror, Kannur Pediatrics (real), and Other College ENT (real)
    const entId = (
      await database.query<{ id: number }>(
        "INSERT INTO departments (name, code, college_id, is_test) VALUES ('ENT', 'ENT', $1, false) RETURNING id",
        [kannurId],
      )
    ).rows[0].id;
    const entMirrorId = (
      await database.query<{ id: number }>(
        "INSERT INTO departments (name, code, college_id, is_test, config_source_department_id) VALUES ('ENT (Test)', 'ENT-TEST', $1, true, $2) RETURNING id",
        [kannurId, entId],
      )
    ).rows[0].id;
    const kannurPedId = (
      await database.query<{ id: number }>(
        "INSERT INTO departments (name, code, college_id, is_test) VALUES ('Pediatrics', 'PED', $1, false) RETURNING id",
        [kannurId],
      )
    ).rows[0].id;
    const otherEntId = (
      await database.query<{ id: number }>(
        "INSERT INTO departments (name, code, college_id, is_test) VALUES ('ENT', 'ENT', $1, false) RETURNING id",
        [otherCollegeId],
      )
    ).rows[0].id;

    await database.query(
      "INSERT INTO department_configs (department_id, enabled_features) VALUES ($1, $2::jsonb), ($3, $4::jsonb), ($5, $6::jsonb)",
      [
        entId,
        JSON.stringify({ customExistingFlag: true }),
        kannurPedId,
        JSON.stringify({ hidePostings: false }),
        otherEntId,
        JSON.stringify({ freeTextProcedures: false }),
      ],
    );

    // Seed stale academic catalog rows + an existing historical academic log + users
    await database.query(
      "INSERT INTO department_catalog (department_id, kind, name, value) VALUES ($1, 'academic', 'Luctures', 'Luctures'), ($1, 'academic', 'Old Unwanted', 'Old Unwanted'), ($2, 'academic', 'Pediatrics Seminar', 'Pediatrics Seminar'), ($3, 'academic', 'Other ENT Seminar', 'Other ENT Seminar')",
      [entId, kannurPedId, otherEntId],
    );
    await database.query(
      "INSERT INTO procedure_types (department_id, name, \"group\", required) VALUES ($1, 'Old Procedure', 'Old Group', 3), ($2, 'Pediatric Procedure', 'Ped Group', 2), ($3, 'Other ENT Proc', 'Other Group', 5)",
      [entId, kannurPedId, otherEntId],
    );

    const profId = (
      await database.query<{ id: number }>(
        "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('ENT Prof', 'ent-prof@test.local', 'professor', 'approved', $1) RETURNING id",
        [entId],
      )
    ).rows[0].id;
    const stuUserId = (
      await database.query<{ id: number }>(
        "INSERT INTO users (full_name, email, role, status, department_id) VALUES ('ENT Stu', 'ent-stu@test.local', 'student', 'approved', $1) RETURNING id",
        [entId],
      )
    ).rows[0].id;
    const studentId = (
      await database.query<{ id: number }>(
        "INSERT INTO students (user_id, batch, registration_number, kuhs_id, specialty, date_of_joining) VALUES ($1, '2026', 'ENT-001', 'UNIV-ENT-001', 'ENT', '2026-01-01') RETURNING id",
        [stuUserId],
      )
    ).rows[0].id;
    await database.query(
      "INSERT INTO academic_logs (student_id, date, activity_type, topic, supervisor_id) VALUES ($1, '2026-05-01', 'Luctures', 'Historical Topic', $2)",
      [studentId, profId],
    );

    // Apply 0048 twice to confirm idempotency
    await applyMigrations(connection);
    await applyMigrations(connection);

    // 1. Features on Kannur ENT updated cleanly without wiping prior keys
    const entCfg = (
      await database.query<{ enabled_features: Record<string, boolean> }>(
        "SELECT enabled_features FROM department_configs WHERE department_id = $1",
        [entId],
      )
    ).rows[0].enabled_features;
    assert.deepEqual(entCfg, {
      customExistingFlag: true,
      hidePostings: true,
      freeTextProcedures: true,
      freeTextProcedureGroups: true,
      procedureExperience: true,
      splitThesisAndCertifications: true,
    });

    // 2. Academic dropdown contains strictly the 8 standardized items
    const entAcademics = await database.query<{ name: string; value: string }>(
      "SELECT name, value FROM department_catalog WHERE department_id = $1 AND kind = 'academic' ORDER BY value",
      [entId],
    );
    assert.deepEqual(
      entAcademics.rows.map((r) => r.name),
      EXPECTED_ACADEMICS,
    );

    // 3. Historical academic log preserved intact
    const historicalLog = await database.query<{ activity_type: string; topic: string }>(
      "SELECT activity_type, topic FROM academic_logs WHERE student_id = $1",
      [studentId],
    );
    assert.deepEqual(historicalLog.rows, [{ activity_type: "Luctures", topic: "Historical Topic" }]);

    // 4. Procedure groups set to strictly the 3 groups
    const entProcGroups = await database.query<{ group: string }>(
      "SELECT \"group\" FROM procedure_types WHERE department_id = $1 ORDER BY \"group\"",
      [entId],
    );
    assert.deepEqual(
      entProcGroups.rows.map((r) => r.group),
      EXPECTED_PROCEDURE_GROUPS,
    );

    // 5. Other departments and colleges remain untouched
    const pedCfg = (
      await database.query<{ enabled_features: Record<string, boolean> }>(
        "SELECT enabled_features FROM department_configs WHERE department_id = $1",
        [kannurPedId],
      )
    ).rows[0].enabled_features;
    assert.deepEqual(pedCfg, { hidePostings: false });
    const otherEntCfg = (
      await database.query<{ enabled_features: Record<string, boolean> }>(
        "SELECT enabled_features FROM department_configs WHERE department_id = $1",
        [otherEntId],
      )
    ).rows[0].enabled_features;
    assert.deepEqual(otherEntCfg, { freeTextProcedures: false });
    const mirrorCfgCount = (
      await database.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM department_configs WHERE department_id = $1",
        [entMirrorId],
      )
    ).rows[0].count;
    assert.equal(mirrorCfgCount, "0");
    const otherEntAcademics = await database.query<{ name: string }>(
      "SELECT name FROM department_catalog WHERE department_id = $1 AND kind = 'academic'",
      [otherEntId],
    );
    assert.deepEqual(otherEntAcademics.rows, [{ name: "Other ENT Seminar" }]);
  } finally {
    await database.close();
  }
});

describe("Kannur ENT freeTextProcedureGroups and hidePostings API enforcement", () => {
  let runtime: Awaited<ReturnType<typeof setup>>;
  let entDeptId: number;
  let entHodToken: string;
  let entFaculty: { id: number; departmentId: number; role: string; email: string; token: string };
  let entStudent: { id: number; departmentId: number; role: string; email: string; token: string; studentId: number };
  let createdProcLogId: number;

  before(async () => {
    runtime = await setup();

    // Configure an ENT department inside Kannur Medical College in the API test DB
    const [kannurCollege] = await db
      .select({ id: collegesTable.id })
      .from(collegesTable)
      .where(eq(collegesTable.code, "kannur-medical-college"))
      .limit(1);

    const [entDept] = await db
      .insert(departmentsTable)
      .values({ name: "ENT", code: "ENT", collegeId: kannurCollege.id, isTest: false })
      .returning();
    entDeptId = entDept.id;

    await db.insert(departmentConfigsTable).values({
      departmentId: entDeptId,
      enabledFeatures: {
        hidePostings: true,
        freeTextProcedures: true,
        freeTextProcedureGroups: true,
        procedureExperience: true,
        splitThesisAndCertifications: true,
      },
    });

    await db.insert(procedureTypesTable).values([
      { departmentId: entDeptId, name: "Emergency procedures", group: "Emergency procedures", required: 0 },
      { departmentId: entDeptId, name: "Operations assisted", group: "Operations assisted", required: 0 },
      { departmentId: entDeptId, name: "OP procedure", group: "OP procedure", required: 0 },
    ]);

    await db.insert(departmentCatalogTable).values([
      { departmentId: entDeptId, kind: "academic", name: "Lectures", value: "Lectures" },
      { departmentId: entDeptId, kind: "competency_level", name: "Observed", value: "observed" },
      { departmentId: entDeptId, kind: "competency_level", name: "Assisted", value: "assisted" },
    ]);

    const hash = await bcrypt.hash(password, 10);
    const [hodUser] = await db
      .insert(usersTable)
      .values({ fullName: "ENT HOD", email: "ent-hod@example.test", role: "hod", status: "approved", departmentId: entDeptId, passwordHash: hash })
      .returning();
    const [facUser] = await db
      .insert(usersTable)
      .values({ fullName: "ENT Faculty", email: "ent-fac@example.test", role: "professor", status: "approved", departmentId: entDeptId, passwordHash: hash })
      .returning();
    const [stuUser] = await db
      .insert(usersTable)
      .values({ fullName: "ENT Resident", email: "ent-res@example.test", role: "student", status: "approved", departmentId: entDeptId, passwordHash: hash })
      .returning();
    const [stuRow] = await db
      .insert(studentsTable)
      .values({ userId: stuUser.id, batch: "2026", registrationNumber: "ENT-R1", kuhsId: "UNIV-ENT-1", specialty: "ENT", dateOfJoining: "2026-01-01" })
      .returning();

    entHodToken = jwt.sign({ id: hodUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" });
    entFaculty = {
      id: facUser.id,
      email: facUser.email,
      role: "professor",
      departmentId: entDeptId,
      token: jwt.sign({ id: facUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
    };
    entStudent = {
      id: stuUser.id,
      email: stuUser.email,
      role: "student",
      departmentId: entDeptId,
      token: jwt.sign({ id: stuUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
      studentId: stuRow.id,
    };
    void entHodToken;
  });

  after(async () => {
    if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
    await engine.close();
  });

  test("procedure logs ownership & validation: 401, 403, 201, 404 and group enforcement", async () => {
    const validBody = {
      procedureGroup: "Emergency procedures",
      procedureName: "Anterior nasal packing",
      date: "2026-05-10",
      patientUhid: "N/A",
      patientAge: "34 years",
      diagnosis: "Epistaxis",
      sex: "Male",
      competencyLevel: "assisted",
      supervisorId: String(entFaculty.id),
    };

    const r401 = await request(runtime.base, `/students/${entStudent.studentId}/procedure-logs`, undefined, "POST", validBody);
    assert.equal(r401.status, 401);

    const r403 = await request(runtime.base, `/students/${entStudent.studentId}/procedure-logs`, a.student0, "POST", validBody);
    assert.equal(r403.status, 403);

    const r404 = await request(runtime.base, `/students/${entStudent.studentId}/procedure-logs/999999`, entStudent, "PATCH", {
      procedureName: "Does not exist",
    });
    assert.equal(r404.status, 404);

    const rBadGroup = await request(runtime.base, `/students/${entStudent.studentId}/procedure-logs`, entStudent, "POST", {
      ...validBody,
      procedureGroup: "Unknown group",
    });
    assert.equal(rBadGroup.status, 400);

    const rNaGroup = await request(runtime.base, `/students/${entStudent.studentId}/procedure-logs`, entStudent, "POST", {
      ...validBody,
      procedureGroup: "N/A",
    });
    assert.equal(rNaGroup.status, 400);

    const r201 = await request(runtime.base, `/students/${entStudent.studentId}/procedure-logs`, entStudent, "POST", validBody);
    assert.equal(r201.status, 201);
    assert.equal(r201.body.procedureGroup, "Emergency procedures");
    assert.equal(r201.body.procedureName, "Anterior nasal packing");
    assert.equal(r201.body.procedureTypeId, null);
    createdProcLogId = r201.body.id;

    // PATCH validates group when updated
    const rPatchInvalid = await request(
      runtime.base,
      `/students/${entStudent.studentId}/procedure-logs/${createdProcLogId}`,
      entStudent,
      "PATCH",
      { procedureGroup: "Invalid group" },
    );
    assert.equal(rPatchInvalid.status, 400);

    const rPatch200 = await request(
      runtime.base,
      `/students/${entStudent.studentId}/procedure-logs/${createdProcLogId}`,
      entStudent,
      "PATCH",
      { procedureGroup: "OP procedure", procedureName: "Diagnostic nasal endoscopy" },
    );
    assert.equal(rPatch200.status, 200);
    assert.equal(rPatch200.body.procedureGroup, "OP procedure");
    assert.equal(rPatch200.body.procedureName, "Diagnostic nasal endoscopy");
  });

  test("professor review queue displays selected group alongside free-text procedure name", async () => {
    const queue = await request(runtime.base, `/professors/${entFaculty.id}/review-queue`, entFaculty, "GET");
    assert.equal(queue.status, 200);
    const procItem = queue.body.pendingReviews.find((item: any) => item.logType === "procedure" && item.dbId === createdProcLogId);
    assert.ok(procItem);
    assert.match(procItem.detail, /^OP procedure — Diagnostic nasal endoscopy/);
  });

  test("postings are blocked when hidePostings is enabled: 401, 403, 404", async () => {
    const postingBody = {
      ward: "ENT Ward",
      startDate: "2026-05-01",
      endDate: "2026-05-15",
      supervisorId: entFaculty.id,
    };

    const r401 = await request(runtime.base, `/students/${entStudent.studentId}/postings`, undefined, "POST", postingBody);
    assert.equal(r401.status, 401);

    const r403Other = await request(runtime.base, `/students/${entStudent.studentId}/postings`, a.student0, "POST", postingBody);
    assert.equal(r403Other.status, 403);

    const r404 = await request(
      runtime.base,
      `/students/${entStudent.studentId}/postings/999999/review`,
      entFaculty,
      "PATCH",
      { status: "verified" },
    );
    assert.equal(r404.status, 404);

    const r403Hidden = await request(runtime.base, `/students/${entStudent.studentId}/postings`, entStudent, "POST", postingBody);
    assert.equal(r403Hidden.status, 403);

    const rGetHidden = await request(runtime.base, `/students/${entStudent.studentId}/postings`, entStudent, "GET");
    assert.equal(rGetHidden.status, 200);
    assert.deepEqual(rGetHidden.body, { options: [], data: [] });
  });
});
