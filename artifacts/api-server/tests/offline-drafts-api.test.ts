import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { and, eq } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds, password } from "./support.js";
import { engine, db, caseLogsTable, procedureLogsTable, usersTable, departmentsTable, getTestCollegeId } from "./database.js";

const NONEXISTENT_STUDENT_ID = 999999999;

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => { runtime = await setup(); });
after(async () => {
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

const caseBody = () => ({
  supervisorId: a.faculty0.id,
  date: "2026-12-09",
  patientAge: "5y",
  patientGender: "female" as const,
  patientUhid: "TEST-UHID-0001",
  diagnosisFinal: "Test diagnosis",
});

const procedureBody = () => ({
  supervisorId: a.faculty0.id,
  procedureGroup: "Test group 0",
  procedureName: "Test procedure 0",
  date: "2026-12-09",
  patientUhid: "TEST-UHID-0001",
  patientAge: "5y",
  competencyLevel: "observed",
  diagnosis: "Test diagnosis",
});

const createTargets = [
  {
    routeLabel: "POST /api/students/:own/case-logs",
    segment: "case-logs",
    table: caseLogsTable,
    makeBody: caseBody,
    preInsertWithKey: async (studentId: number, clientRequestId: string) => {
      const [inserted] = await db.insert(caseLogsTable).values({
        studentId,
        supervisorId: a.faculty0.id,
        date: "2026-12-09",
        patientAge: "5y",
        patientGender: "female",
        patientUhid: "TEST-UHID-0001",
        diagnosisFinal: "Test diagnosis",
        status: "pending",
        clientRequestId,
      }).returning({ id: caseLogsTable.id });
      return inserted;
    },
    countForStudent: async (studentId: number) =>
      (await db.select({ id: caseLogsTable.id }).from(caseLogsTable).where(eq(caseLogsTable.studentId, studentId))).length,
    rowsByKey: async (clientRequestId: string, studentId?: number) =>
      db.select({ id: caseLogsTable.id, studentId: caseLogsTable.studentId, clientRequestId: caseLogsTable.clientRequestId })
        .from(caseLogsTable)
        .where(
          studentId === undefined
            ? eq(caseLogsTable.clientRequestId, clientRequestId)
            : and(eq(caseLogsTable.studentId, studentId), eq(caseLogsTable.clientRequestId, clientRequestId)),
        ),
    rowById: async (id: number) =>
      (await db.select({ id: caseLogsTable.id, clientRequestId: caseLogsTable.clientRequestId })
        .from(caseLogsTable).where(eq(caseLogsTable.id, id)))[0],
    softDeleteById: async (id: number) =>
      db.update(caseLogsTable).set({ deletedAt: new Date() }).where(eq(caseLogsTable.id, id)),
  },
  {
    routeLabel: "POST /api/students/:own/procedure-logs",
    segment: "procedure-logs",
    table: procedureLogsTable,
    makeBody: procedureBody,
    preInsertWithKey: async (studentId: number, clientRequestId: string) => {
      const [inserted] = await db.insert(procedureLogsTable).values({
        studentId,
        supervisorId: a.faculty0.id,
        procedureGroup: "Test group 0",
        procedureName: "Test procedure 0",
        date: "2026-12-09",
        patientUhid: "TEST-UHID-0001",
        patientAge: "5y",
        competencyLevel: "observed",
        diagnosis: "Test diagnosis",
        status: "pending",
        clientRequestId,
      }).returning({ id: procedureLogsTable.id });
      return inserted;
    },
    countForStudent: async (studentId: number) =>
      (await db.select({ id: procedureLogsTable.id }).from(procedureLogsTable).where(eq(procedureLogsTable.studentId, studentId))).length,
    rowsByKey: async (clientRequestId: string, studentId?: number) =>
      db.select({ id: procedureLogsTable.id, studentId: procedureLogsTable.studentId, clientRequestId: procedureLogsTable.clientRequestId })
        .from(procedureLogsTable)
        .where(
          studentId === undefined
            ? eq(procedureLogsTable.clientRequestId, clientRequestId)
            : and(eq(procedureLogsTable.studentId, studentId), eq(procedureLogsTable.clientRequestId, clientRequestId)),
        ),
    rowById: async (id: number) =>
      (await db.select({ id: procedureLogsTable.id, clientRequestId: procedureLogsTable.clientRequestId })
        .from(procedureLogsTable).where(eq(procedureLogsTable.id, id)))[0],
    softDeleteById: async (id: number) =>
      db.update(procedureLogsTable).set({ deletedAt: new Date() }).where(eq(procedureLogsTable.id, id)),
  },
] as const;

for (const target of createTargets) {
  test(`${target.routeLabel} idempotency and ownership evidence (7 cases)`, async (t) => {
    const ownId = a.student0.studentId!;
    const otherId = a.student20.studentId!;
    const ownPath = `/students/${ownId}/${target.segment}`;
    const otherPath = `/students/${otherId}/${target.segment}`;
    const nonexistentPath = `/students/${NONEXISTENT_STUDENT_ID}/${target.segment}`;
    const body = target.makeBody();

    // 1. No token -> 401
    const unauth = await request(runtime.base, ownPath, undefined, "POST", body);
    assert.equal(unauth.status, 401);
    t.diagnostic(`EVIDENCE ${target.routeLabel} | unauthenticated | POST /api${ownPath} | headers: none | status ${unauth.status}`);

    // 2. Another student's id -> 403
    const wrongOwner = await request(runtime.base, otherPath, a.student0, "POST", body);
    assert.equal(wrongOwner.status, 403);
    t.diagnostic(`EVIDENCE ${target.routeLabel} | wrong owner | POST /api${otherPath} | headers: Authorization: Bearer <student0> | status ${wrongOwner.status}`);

    // 3. Own id with a new random UUID key -> 201
    const key = randomUUID();
    const beforeCount = await target.countForStudent(ownId);
    const created = await request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": key });
    assert.equal(created.status, 201);
    assert.equal(typeof created.body.id, "number");
    assert.equal(created.body.clientRequestId, key);
    const afterCount = await target.countForStudent(ownId);
    assert.equal(afterCount, beforeCount + 1);
    t.diagnostic(`EVIDENCE ${target.routeLabel} | own new key | POST /api${ownPath} | headers: Authorization: Bearer <student0>; Idempotency-Key: <uuid> | status ${created.status} | id ${created.body.id} | rows ${afterCount}`);

    // 4. Same key replayed with same body -> 200, same id, unchanged row count, Idempotent-Replayed: true
    const replayed = await request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": key });
    assert.equal(replayed.status, 200);
    assert.equal(replayed.body.id, created.body.id);
    assert.equal(replayed.headers.get("idempotent-replayed"), "true");
    const replayCount = await target.countForStudent(ownId);
    assert.equal(replayCount, afterCount);
    t.diagnostic(`EVIDENCE ${target.routeLabel} | same key replay | POST /api${ownPath} | headers: Authorization: Bearer <student0>; Idempotency-Key: <same-uuid> | status ${replayed.status} | id ${replayed.body.id} | rows ${replayCount} | Idempotent-Replayed: ${replayed.headers.get("idempotent-replayed")}`);

    // 5. Nonexistent studentId -> 403 (studentAccess collapses to 403 by design)
    const nonexistent = await request(runtime.base, nonexistentPath, a.student0, "POST", body);
    assert.equal(nonexistent.status, 403);
    t.diagnostic(`EVIDENCE ${target.routeLabel} | nonexistent studentId (studentAccess collapses to 403 by design) | POST /api${nonexistentPath} | headers: Authorization: Bearer <student0> | status ${nonexistent.status}`);

    // 6. Malformed key -> 400
    const malformed = await request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": "not-a-uuid" });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.message, "Invalid Idempotency-Key");
    t.diagnostic(`EVIDENCE ${target.routeLabel} | malformed key | POST /api${ownPath} | headers: Authorization: Bearer <student0>; Idempotency-Key: not-a-uuid | status ${malformed.status}`);

    // 7. Two concurrent POSTs with the same new key -> at most one 201, same id, exactly one row
    const concurrentKey = randomUUID();
    const [c1, c2] = await Promise.all([
      request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": concurrentKey }),
      request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": concurrentKey }),
    ]);
    assert.ok(c1.status === 200 || c1.status === 201);
    assert.ok(c2.status === 200 || c2.status === 201);
    const createdStatuses = [c1.status, c2.status].filter((s) => s === 201);
    assert.ok(createdStatuses.length <= 1, "at most one concurrent request may return 201");
    assert.equal(c1.body.id, c2.body.id);
    const concurrentRows = await target.rowsByKey(concurrentKey, ownId);
    assert.equal(concurrentRows.length, 1);
    t.diagnostic(`EVIDENCE ${target.routeLabel} | concurrent same key | POST /api${ownPath} | headers: Authorization: Bearer <student0>; Idempotency-Key: <concurrent-uuid> | status ${c1.status},${c2.status} | id ${c1.body.id} | rows ${concurrentRows.length}`);
  });

  test(`${target.routeLabel} without Idempotency-Key returns 201 with clientRequestId null`, async () => {
    const ownId = a.student0.studentId!;
    const ownPath = `/students/${ownId}/${target.segment}`;
    const body = target.makeBody();

    const first = await request(runtime.base, ownPath, a.student0, "POST", body);
    const second = await request(runtime.base, ownPath, a.student0, "POST", body);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.notEqual(first.body.id, second.body.id);
    assert.equal(first.body.clientRequestId, null);
    assert.equal(second.body.clientRequestId, null);

    const storedFirst = await target.rowById(first.body.id);
    const storedSecond = await target.rowById(second.body.id);
    assert.equal(storedFirst?.clientRequestId, null);
    assert.equal(storedSecond?.clientRequestId, null);
  });

  test(`${target.routeLabel} scopes Idempotency-Key per studentId`, async () => {
    const sharedKey = randomUUID();
    const body = target.makeBody();

    const res0 = await request(runtime.base, `/students/${a.student0.studentId}/${target.segment}`, a.student0, "POST", body, {
      "Idempotency-Key": sharedKey,
    });
    const res20 = await request(runtime.base, `/students/${a.student20.studentId}/${target.segment}`, a.student20, "POST", body, {
      "Idempotency-Key": sharedKey,
    });

    assert.equal(res0.status, 201);
    assert.equal(res20.status, 201);
    assert.notEqual(res0.body.id, res20.body.id);

    const rows = await target.rowsByKey(sharedKey);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => r.studentId).sort((x, y) => x - y), [a.student0.studentId!, a.student20.studentId!].sort((x, y) => x - y));
  });

  test(`${target.routeLabel} replays a soft-deleted row for the same Idempotency-Key`, async () => {
    const ownId = a.student0.studentId!;
    const ownPath = `/students/${ownId}/${target.segment}`;
    const key = randomUUID();
    const body = target.makeBody();

    const created = await request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": key });
    assert.equal(created.status, 201);

    await target.softDeleteById(created.body.id);

    const replayed = await request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": key });
    assert.equal(replayed.status, 200);
    assert.equal(replayed.body.id, created.body.id);
    assert.equal(replayed.headers.get("idempotent-replayed"), "true");
    assert.equal((await target.rowsByKey(key, ownId)).length, 1);
  });

  test(`${target.routeLabel} handles forced 23505 race by re-selecting and returning 200 replay`, async (t) => {
    const ownId = a.student0.studentId!;
    const ownPath = `/students/${ownId}/${target.segment}`;
    const key = randomUUID();
    const body = target.makeBody();
    const preInserted = await target.preInsertWithKey(ownId, key);

    const originalSelect = db.select.bind(db) as (...args: unknown[]) => ReturnType<typeof db.select>;
    let lookupInterceptedCount = 0;
    let restored = false;

    const selectMock = t.mock.method(db, "select", ((...args: unknown[]) => {
      const builder = originalSelect(...args);
      if (args.length === 0 && lookupInterceptedCount === 0) {
        return {
          from(source: unknown) {
            if (source === target.table && lookupInterceptedCount === 0) {
              lookupInterceptedCount += 1;
              if (!restored) {
                restored = true;
                selectMock.mock.restore();
              }
              const emptyQuery = {
                where: () => emptyQuery,
                limit: () => Promise.resolve([]),
              };
              return emptyQuery;
            }
            return (builder.from as (src: unknown) => unknown)(source);
          },
        };
      }
      return builder;
    }) as unknown as typeof db.select);

    let replayed: Awaited<ReturnType<typeof request>>;
    try {
      replayed = await request(runtime.base, ownPath, a.student0, "POST", body, { "Idempotency-Key": key });
    } finally {
      if (!restored) {
        restored = true;
        selectMock.mock.restore();
      }
    }

    assert.equal(lookupInterceptedCount, 1, "first idempotency lookup must be intercepted");
    assert.ok(selectMock.mock.callCount() >= 3, "db.select mock must be exercised");
    assert.equal(replayed.status, 200);
    assert.equal(replayed.headers.get("idempotent-replayed"), "true");
    assert.equal(replayed.body.id, preInserted.id);
    assert.equal(replayed.body.clientRequestId, key);

    const rows = await target.rowsByKey(key, ownId);
    assert.equal(rows.length, 1);
    t.diagnostic(
      `EVIDENCE ${target.routeLabel} | forced 23505 race | POST /api${ownPath} | headers: Authorization: Bearer <student0>; Idempotency-Key: <forced-race-uuid> | status ${replayed.status} | id ${replayed.body.id} | rows ${rows.length} | Idempotent-Replayed: ${replayed.headers.get("idempotent-replayed")}`,
    );
  });
}

test("GET /api/auth/draft-key §11 evidence and HMAC derivation", async (t) => {
  // 1. No token -> 401
  const unauth = await request(runtime.base, "/auth/draft-key");
  assert.equal(unauth.status, 401);
  t.diagnostic(`EVIDENCE GET /api/auth/draft-key | unauthenticated | GET /api/auth/draft-key | headers: none | status ${unauth.status}`);

  // 2. Professor -> 403
  const prof = await request(runtime.base, "/auth/draft-key", a.faculty0);
  assert.equal(prof.status, 403);
  t.diagnostic(`EVIDENCE GET /api/auth/draft-key | professor forbidden | GET /api/auth/draft-key | headers: Authorization: Bearer <faculty0> | status ${prof.status}`);

  // 3. Impersonated student token -> 403
  const hash = await bcrypt.hash(password, 10);
  const [admin] = await db.insert(usersTable).values({
    fullName: "Draft Key Admin Impersonator",
    email: "draft-key-admin@example.test",
    role: "admin",
    status: "approved",
    departmentId: null,
    passwordHash: hash,
  }).returning();
  const adminAccount = {
    id: admin.id,
    email: admin.email,
    role: "admin",
    departmentId: 0,
    token: jwt.sign({ id: admin.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
  };

  const [testDept] = await db.insert(departmentsTable).values({
    name: "Draft Key Mirror Dept",
    code: "DRAFT-KEY-MIRROR",
    isTest: true,
    configSourceDepartmentId: departmentIds[0],
    collegeId: await getTestCollegeId(),
  }).returning();

  const [testStudent] = await db.insert(usersTable).values({
    fullName: "Draft Key Mirror Student",
    email: "draft-key-mirror-student@example.test",
    role: "student",
    status: "approved",
    departmentId: testDept.id,
    passwordHash: hash,
  }).returning();

  const impRes = await request(runtime.base, `/superadmin/users/${testStudent.id}/impersonate`, adminAccount, "POST", {});
  assert.equal(impRes.status, 200);
  assert.ok(impRes.body.token);

  const impersonated = await request(runtime.base, "/auth/draft-key", undefined, "GET", undefined, {
    Authorization: `Bearer ${impRes.body.token}`,
  });
  assert.equal(impersonated.status, 403);
  t.diagnostic(`EVIDENCE GET /api/auth/draft-key | impersonated student | GET /api/auth/draft-key | headers: Authorization: Bearer <impersonated-student> | status ${impersonated.status}`);

  // 4. Student -> 200, stable on repeat, distinct per user, matches HMAC(DRAFT_KEY_SECRET, "elogbook-draft-key:v1:" + user.id)
  const own = await request(runtime.base, "/auth/draft-key", a.student0);
  assert.equal(own.status, 200);
  assert.equal(own.body.version, 1);
  assert.equal(typeof own.body.key, "string");
  assert.equal(own.body.key.length, 43);
  assert.match(own.body.key, /^[A-Za-z0-9_-]{43}$/);

  const expectedKey = createHmac("sha256", process.env.DRAFT_KEY_SECRET!)
    .update("elogbook-draft-key:v1:" + a.student0.id)
    .digest("base64url");
  assert.equal(own.body.key, expectedKey);

  const ownRepeat = await request(runtime.base, "/auth/draft-key", a.student0);
  assert.equal(ownRepeat.status, 200);
  assert.equal(ownRepeat.body.key, own.body.key);

  const otherStudent = await request(runtime.base, "/auth/draft-key", a.student20);
  assert.equal(otherStudent.status, 200);
  assert.equal(otherStudent.body.version, 1);
  assert.match(otherStudent.body.key, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(otherStudent.body.key, own.body.key);

  t.diagnostic(`EVIDENCE GET /api/auth/draft-key | student own key | GET /api/auth/draft-key | headers: Authorization: Bearer <student0> | status ${own.status}`);
  t.diagnostic(`EVIDENCE GET /api/auth/draft-key | student repeat call | GET /api/auth/draft-key | headers: Authorization: Bearer <student0> | status ${ownRepeat.status} | same key as first call: ${ownRepeat.body.key === own.body.key}`);
  t.diagnostic(`EVIDENCE GET /api/auth/draft-key | other student | GET /api/auth/draft-key | headers: Authorization: Bearer <student20> | status ${otherStudent.status} | different key from student0: ${otherStudent.body.key !== own.body.key}`);

  // 5. Nonexistent case: not applicable (no row parameter)
  t.diagnostic("EVIDENCE GET /api/auth/draft-key | nonexistent | GET /api/auth/draft-key | headers: n/a | status N/A (not applicable: no row parameter)");
});

test("env.ts throws at startup when DRAFT_KEY_SECRET is unset or shorter than 32 characters", () => {
  const envUrl = new URL("../src/lib/env.ts", import.meta.url).href;
  const script = `import(${JSON.stringify(envUrl)}).then(() => process.exit(0), (err) => { console.error(err?.message ?? String(err)); process.exit(1); });`;

  const unsetEnv = { ...process.env };
  delete unsetEnv.DRAFT_KEY_SECRET;
  unsetEnv.JWT_SECRET = unsetEnv.JWT_SECRET || "unit-test-jwt-secret-placeholder";

  const unsetRun = spawnSync(
    process.execPath,
    [...process.execArgv, "--input-type=module", "-e", script],
    { env: unsetEnv, encoding: "utf8" },
  );
  assert.notEqual(unsetRun.status, 0, "expected non-zero exit when DRAFT_KEY_SECRET is unset");
  assert.match(unsetRun.stderr, /Missing required environment variable: DRAFT_KEY_SECRET/);

  const shortEnv = { ...process.env, DRAFT_KEY_SECRET: "too-short-secret" };
  shortEnv.JWT_SECRET = shortEnv.JWT_SECRET || "unit-test-jwt-secret-placeholder";

  const shortRun = spawnSync(
    process.execPath,
    [...process.execArgv, "--input-type=module", "-e", script],
    { env: shortEnv, encoding: "utf8" },
  );
  assert.notEqual(shortRun.status, 0, "expected non-zero exit when DRAFT_KEY_SECRET is shorter than 32 characters");
  assert.match(shortRun.stderr, /DRAFT_KEY_SECRET must be at least 32 characters/);
});
