import { before, after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { and, eq } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds, password, sentEmails } from "./support.js";
import { engine, db, collegesTable, departmentsTable, studentsTable, usersTable, getTestCollegeId } from "./database.js";
import {
  buildCanonicalMirrorEmails,
  buildMirrorSafeName,
  createOneClickTestAccount,
  provisionDepartment,
} from "../src/lib/department-provisioning.js";

let runtime: Awaited<ReturnType<typeof setup>>;
let admin: { id: number; token: string; role: string; departmentId: number | null };
let collegeId: number;
let serial = 0;

const generatedTestPassword = () => randomBytes(18).toString("base64url");

before(async () => {
  runtime = await setup();
  collegeId = await getTestCollegeId();
  const passwordHash = await bcrypt.hash(password, 10);
  const [adminUser] = await db.insert(usersTable).values({
    fullName: "One Click Test Admin",
    email: "one-click-test-admin@example.test",
    passwordHash,
    role: "admin",
    status: "approved",
    departmentId: null,
  }).returning({ id: usersTable.id });
  admin = {
    id: adminUser.id,
    token: jwt.sign({ id: adminUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
    role: "admin",
    departmentId: null,
  };
});

after(async () => {
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

type TestResponse = { status: number; body: any; headers: Headers };
const apiRequest = (path: string, account?: any, method = "GET", body?: unknown) =>
  request(runtime.base, path, account, method, body) as Promise<TestResponse>;

const call = (path: string, who?: keyof typeof a | "admin", method = "GET", body?: unknown) => {
  const account = who === "admin" ? admin : who ? a[who] : undefined;
  return apiRequest(path, account, method, body);
};

async function createProvisionedDepartment(tag: string) {
  const suffix = `${tag}-${++serial}`;
  const { departmentId: realDepartmentId } = await provisionDepartment({
    collegeId,
    name: `One Click ${suffix}`,
    code: `OC-${suffix}`,
    hod: { fullName: `One Click HOD ${suffix}`, email: `oc-hod-${suffix.toLowerCase()}@example.test` },
  }, generatedTestPassword());
  const [mirror] = await db.select().from(departmentsTable)
    .where(eq(departmentsTable.configSourceDepartmentId, realDepartmentId));
  assert.ok(mirror);
  const [college] = await db.select({ code: collegesTable.code }).from(collegesTable)
    .where(eq(collegesTable.id, collegeId));
  const safeName = buildMirrorSafeName(realDepartmentId, college?.code, mirror.code);
  return { realDepartmentId, mirror, safeName };
}

function evidence(
  t: TestContext,
  label: string,
  method: string,
  path: string,
  actor: string,
  reqBody: unknown,
  response: { status: number; body: any },
) {
  t.diagnostic(`${label}: ${method} /api${path} as ${actor} body=${JSON.stringify(reqBody)} -> ${response.status} ${JSON.stringify(response.body)}`);
}

test("§11 unauthenticated request returns 401 and creates no account", async (t) => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("s11-401");
  const beforeUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));

  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;
  const reqBody = { role: "student" };
  const res = await call(path, undefined, "POST", reqBody);
  evidence(t, "§11 unauthenticated", "POST", path, "unauthenticated", reqBody, res);
  assert.equal(res.status, 401);

  const afterUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));
  assert.equal(afterUsers.length, beforeUsers.length);
});

test("§11 HOD caller returns 403 and creates no account", async (t) => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("s11-403-hod");
  const beforeUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));

  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;
  const reqBody = { role: "student" };
  const res = await call(path, "hod0", "POST", reqBody);
  evidence(t, "§11 wrong role (HOD)", "POST", path, "accounts.hod0", reqBody, res);
  assert.equal(res.status, 403);

  const afterUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));
  assert.equal(afterUsers.length, beforeUsers.length);
});

test("§11 superadmin with another college's collegeId returns 403 and creates no account", async (t) => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("s11-403-college");
  const beforeUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));

  const [otherCollege] = await db.insert(collegesTable).values({
    name: "Other College Scope Check",
    code: `other-college-oc-${++serial}`,
    acceptingRegistrations: false,
  }).returning();

  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${otherCollege.id}`;
  const reqBody = { role: "student" };
  const res = await call(path, "admin", "POST", reqBody);
  evidence(t, "§11 cross-college superadmin", "POST", path, "admin", reqBody, res);
  assert.equal(res.status, 403);

  const afterUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));
  assert.equal(afterUsers.length, beforeUsers.length);
});

test("§11 valid real department returns 201", async (t) => {
  const { realDepartmentId } = await createProvisionedDepartment("s11-201");
  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;
  const reqBody = { role: "student" };
  const res = await call(path, "admin", "POST", reqBody);
  evidence(t, "§11 authorized superadmin", "POST", path, "admin", reqBody, res);
  assert.equal(res.status, 201);
  assert.equal(res.body.user.fullName, "Test Student 2");
});

test("§11 nonexistent department id returns 404", async (t) => {
  const path = `/superadmin/departments/999999999/test-accounts?collegeId=${collegeId}`;
  const reqBody = { role: "student" };
  const res = await call(path, "admin", "POST", reqBody);
  evidence(t, "§11 nonexistent department", "POST", path, "admin", reqBody, res);
  assert.equal(res.status, 404);
});

test("consecutive student and professor clicks increment numbers, omit secrets, and send no email", async () => {
  const { realDepartmentId, safeName } = await createProvisionedDepartment("consecutive");
  const emailsBefore = sentEmails.length;
  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;

  const s1 = await call(path, "admin", "POST", { role: "student" });
  const s2 = await call(path, "admin", "POST", { role: "student" });
  const p1 = await call(path, "admin", "POST", { role: "professor" });
  const p2 = await call(path, "admin", "POST", { role: "professor" });

  for (const res of [s1, s2, p1, p2]) {
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body), ["user"]);
    assert.deepEqual(Object.keys(res.body.user).sort(), ["email", "fullName", "id", "role", "status"]);
    assert.equal(/password|hash/i.test(JSON.stringify(res.body)), false);
  }

  assert.equal(s1.body.user.fullName, "Test Student 2");
  assert.equal(s1.body.user.email, `test.student2@${safeName}.test`);
  assert.equal(s1.body.user.role, "student");
  assert.equal(s1.body.user.status, "approved");

  assert.equal(s2.body.user.fullName, "Test Student 3");
  assert.equal(s2.body.user.email, `test.student3@${safeName}.test`);
  assert.equal(s2.body.user.role, "student");
  assert.equal(s2.body.user.status, "approved");

  assert.equal(p1.body.user.fullName, "Test Faculty 2");
  assert.equal(p1.body.user.email, `test.prof2@${safeName}.test`);
  assert.equal(p1.body.user.role, "professor");
  assert.equal(p1.body.user.status, "approved");

  assert.equal(p2.body.user.fullName, "Test Faculty 3");
  assert.equal(p2.body.user.email, `test.prof3@${safeName}.test`);
  assert.equal(p2.body.user.role, "professor");
  assert.equal(p2.body.user.status, "approved");

  assert.equal(sentEmails.length, emailsBefore);
});

test("stored password hash uses bcrypt cost 12, does not match mirror code, and differs across accounts", async () => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("hashes");
  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;

  const r1 = await call(path, "admin", "POST", { role: "student" });
  const r2 = await call(path, "admin", "POST", { role: "professor" });
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);

  const [u1] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable)
    .where(eq(usersTable.id, r1.body.user.id));
  const [u2] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable)
    .where(eq(usersTable.id, r2.body.user.id));

  assert.ok(u1?.passwordHash);
  assert.ok(u2?.passwordHash);
  assert.match(u1.passwordHash, /^\$2[aby]\$12\$/);
  assert.match(u2.passwordHash, /^\$2[aby]\$12\$/);
  assert.equal(await bcrypt.compare(mirror.code, u1.passwordHash), false);
  assert.equal(await bcrypt.compare(mirror.code, u2.passwordHash), false);
  assert.notEqual(u1.passwordHash, u2.passwordHash);
});

test("one-click student creates matching students row resolved by userId", async () => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("student-row");
  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;
  const dateBefore = new Date().toISOString().slice(0, 10);
  const yearBefore = new Date().getFullYear().toString();

  const res = await call(path, "admin", "POST", { role: "student" });
  const dateAfter = new Date().toISOString().slice(0, 10);
  const yearAfter = new Date().getFullYear().toString();
  assert.equal(res.status, 201);

  const userId = res.body.user.id as number;
  const [studentRow] = await db.select().from(studentsTable).where(eq(studentsTable.userId, userId));
  assert.ok(studentRow);
  assert.equal(studentRow.userId, userId);
  assert.equal(studentRow.registrationNumber, `TEST-${userId}`);
  assert.equal(studentRow.kuhsId, `UNIV-${userId}`);
  assert.ok([yearBefore, yearAfter].includes(studentRow.batch));
  assert.ok([dateBefore, dateAfter].includes(studentRow.dateOfJoining));
  assert.equal(studentRow.specialty, mirror.name);
  assert.equal(studentRow.adminProvisioned, true);
});

test("canonical email is never reused after hard-delete and numbered email used in another department is skipped", async () => {
  const { realDepartmentId, mirror, safeName } = await createProvisionedDepartment("email-skip");
  const canonical = buildCanonicalMirrorEmails(safeName);

  const [canonicalStudent] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(and(eq(usersTable.departmentId, mirror.id), eq(usersTable.email, canonical.student)));
  assert.ok(canonicalStudent);

  const deleted = await call(`/superadmin/users/${canonicalStudent.id}/hard?collegeId=${collegeId}`, "admin", "DELETE");
  assert.equal(deleted.status, 200);

  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;
  const firstAfterHardDelete = await call(path, "admin", "POST", { role: "student" });
  assert.equal(firstAfterHardDelete.status, 201);
  assert.equal(firstAfterHardDelete.body.user.fullName, "Test Student 2");
  assert.equal(firstAfterHardDelete.body.user.email, `test.student2@${safeName}.test`);
  assert.notEqual(firstAfterHardDelete.body.user.email, canonical.student);

  const otherPasswordHash = await bcrypt.hash(generatedTestPassword(), 10);
  await db.insert(usersTable).values({
    fullName: "Cross Dept Email Holder",
    email: `test.student3@${safeName}.test`,
    passwordHash: otherPasswordHash,
    role: "student",
    status: "approved",
    departmentId: departmentIds[0],
  });

  const skipsTakenEmail = await call(path, "admin", "POST", { role: "student" });
  assert.equal(skipsTakenEmail.status, 201);
  assert.equal(skipsTakenEmail.body.user.fullName, "Test Student 4");
  assert.equal(skipsTakenEmail.body.user.email, `test.student4@${safeName}.test`);
});

test("two concurrent clicks produce 201 with distinct numbers 2 and 3", async () => {
  const { realDepartmentId, safeName } = await createProvisionedDepartment("concurrent");
  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;

  const [r1, r2] = await Promise.all([
    call(path, "admin", "POST", { role: "student" }),
    call(path, "admin", "POST", { role: "student" }),
  ]);

  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);
  assert.deepEqual([r1.body.user.fullName, r2.body.user.fullName].sort(), ["Test Student 2", "Test Student 3"]);
  assert.deepEqual(
    [r1.body.user.email, r2.body.user.email].sort(),
    [`test.student2@${safeName}.test`, `test.student3@${safeName}.test`],
  );
});

test("invalid request bodies return 400 and create nothing", async () => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("bad-body");
  const beforeUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));
  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;

  for (const body of [{ role: "student", extra: 1 }, { role: "hod" }, { role: "admin" }, {}]) {
    const res = await call(path, "admin", "POST", body);
    assert.equal(res.status, 400);
  }

  const afterUsers = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));
  assert.equal(afterUsers.length, beforeUsers.length);
});

test("missing mirror, ambiguous mirror, and mirror id as :id fail without creating accounts", async () => {
  const [noMirrorDept] = await db.insert(departmentsTable).values({
    name: `No Mirror Dept ${++serial}`,
    code: `NOMIRR-${serial}`,
    isTest: false,
    collegeId,
  }).returning();

  const noMirrorRes = await call(`/superadmin/departments/${noMirrorDept.id}/test-accounts?collegeId=${collegeId}`, "admin", "POST", { role: "student" });
  assert.equal(noMirrorRes.status, 404);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.departmentId, noMirrorDept.id))).length, 0);

  const { realDepartmentId, mirror } = await createProvisionedDepartment("mirror-checks");
  const [mirrorTwo] = await db.insert(departmentsTable).values({
    name: `Second Mirror ${++serial}`,
    code: `TEST-AMBIG-OC-${serial}`,
    collegeId,
    isTest: true,
    configSourceDepartmentId: realDepartmentId,
  }).returning();

  const realBefore = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, realDepartmentId));
  const mirrorOneBefore = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));

  const ambiguousRes = await call(`/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`, "admin", "POST", { role: "student" });
  assert.equal(ambiguousRes.status, 409);
  assert.equal((await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, realDepartmentId))).length, realBefore.length);
  assert.equal((await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id))).length, mirrorOneBefore.length);
  assert.equal((await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirrorTwo.id))).length, 0);

  const { realDepartmentId: singleRealId, mirror: singleMirror } = await createProvisionedDepartment("mirror-as-id");
  const singleRealBefore = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, singleRealId));
  const singleMirrorBefore = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, singleMirror.id));

  const mirrorAsIdRes = await call(`/superadmin/departments/${singleMirror.id}/test-accounts?collegeId=${collegeId}`, "admin", "POST", { role: "student" });
  assert.equal(mirrorAsIdRes.status, 404);
  assert.equal((await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, singleRealId))).length, singleRealBefore.length);
  assert.equal((await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, singleMirror.id))).length, singleMirrorBefore.length);
});

test("helper-level stale mirror returns stale_mirror and creates nothing", async () => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("stale-helper");
  const realBefore = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, realDepartmentId));
  const mirrorBefore = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));

  const result = await createOneClickTestAccount(realDepartmentId, collegeId, "student", {
    onBeforeLockTransaction: async () => {
      await db.update(departmentsTable)
        .set({ configSourceDepartmentId: null })
        .where(eq(departmentsTable.id, mirror.id));
    },
  });

  assert.deepEqual(result, { status: "stale_mirror" });
  assert.equal((await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, realDepartmentId))).length, realBefore.length);
  assert.equal((await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id))).length, mirrorBefore.length);
});

test("email collision inside transaction returns 409 with no new row", async () => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("collision");
  const path = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;

  const created = await call(path, "admin", "POST", { role: "student" });
  assert.equal(created.status, 201);
  assert.equal(created.body.user.fullName, "Test Student 2");

  const mirrorBefore = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));
  const originalTransaction = db.transaction.bind(db);

  (db as any).transaction = async (callback: (tx: any) => Promise<any>, config?: any) =>
    originalTransaction(async (tx: any) => {
      const originalSelect = tx.select.bind(tx);
      const wrappedTx = new Proxy(tx, {
        get(target, prop, receiver) {
          if (prop !== "select") return Reflect.get(target, prop, receiver);
          return (...selectArgs: any[]) => {
            const qb = originalSelect(...selectArgs);
            const originalFrom = qb.from.bind(qb);
            qb.from = (table: any) => {
              const fromBuilder = originalFrom(table);
              if (table !== usersTable) return fromBuilder;
              return new Proxy(fromBuilder, {
                get(fbTarget, fbProp) {
                  if (fbProp === "where") return () => Promise.resolve([]);
                  return Reflect.get(fbTarget, fbProp);
                },
              });
            };
            return qb;
          };
        },
      });
      return callback(wrappedTx);
    }, config);

  try {
    const collisionRes = await call(path, "admin", "POST", { role: "student" });
    assert.equal(collisionRes.status, 409);
    assert.equal(collisionRes.body.message, "A test account with this email already exists. Please try again.");
    const mirrorAfter = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.departmentId, mirror.id));
    assert.equal(mirrorAfter.length, mirrorBefore.length);
  } finally {
    (db as any).transaction = originalTransaction;
  }
});

test("reset-test-credentials leaves one-click account hashes unchanged", async () => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("reset-preserve");
  const createPath = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;

  const createdStudent = await call(createPath, "admin", "POST", { role: "student" });
  const createdProf = await call(createPath, "admin", "POST", { role: "professor" });
  assert.equal(createdStudent.status, 201);
  assert.equal(createdProf.status, 201);

  const [studentBefore] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable)
    .where(eq(usersTable.id, createdStudent.body.user.id));
  const [profBefore] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable)
    .where(eq(usersTable.id, createdProf.body.user.id));

  const resetRes = await call(`/superadmin/departments/${realDepartmentId}/reset-test-credentials?collegeId=${collegeId}`, "admin", "POST", {
    expectedMirrorDepartmentId: mirror.id,
  });
  assert.equal(resetRes.status, 200);

  const [studentAfter] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable)
    .where(eq(usersTable.id, createdStudent.body.user.id));
  const [profAfter] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable)
    .where(eq(usersTable.id, createdProf.body.user.id));

  assert.equal(studentAfter.passwordHash, studentBefore.passwordHash);
  assert.equal(profAfter.passwordHash, profBefore.passwordHash);
});

test("Log in as impersonates new one-click resident and professor and auth/me marks session impersonated", async (t) => {
  const { realDepartmentId, mirror } = await createProvisionedDepartment("impersonate");
  const createPath = `/superadmin/departments/${realDepartmentId}/test-accounts?collegeId=${collegeId}`;

  const resident = await call(createPath, "admin", "POST", { role: "student" });
  const professor = await call(createPath, "admin", "POST", { role: "professor" });
  assert.equal(resident.status, 201);
  assert.equal(professor.status, 201);

  for (const created of [resident.body.user, professor.body.user]) {
    const impPath = `/superadmin/users/${created.id}/impersonate?collegeId=${collegeId}`;
    const impRes = await call(impPath, "admin", "POST", {});
    t.diagnostic(`impersonate ${created.role}: POST /api${impPath} -> ${impRes.status}`);
    assert.equal(impRes.status, 200);
    assert.ok(typeof impRes.body.token === "string" && impRes.body.token.length > 0);

    const meRes = await apiRequest("/auth/me", {
      id: created.id,
      token: impRes.body.token,
      role: created.role,
      departmentId: mirror.id,
    });
    t.diagnostic(`auth/me ${created.role}: GET /api/auth/me -> ${meRes.status} impersonated=${meRes.body?.impersonated}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.impersonated, true);
    assert.equal(meRes.body.id, created.id);
    assert.equal(meRes.body.role, created.role);
  }
});

test("provisioned mirror test HOD is denied account creation while real HOD succeeds", async (t) => {
  const { mirror, safeName } = await createProvisionedDepartment("hod-guard");
  const canonicalHodEmail = buildCanonicalMirrorEmails(safeName).hod;
  const [testHodRow] = await db.select().from(usersTable)
    .where(and(eq(usersTable.departmentId, mirror.id), eq(usersTable.email, canonicalHodEmail)));
  assert.ok(testHodRow);

  const testHodAccount = {
    id: testHodRow.id,
    departmentId: mirror.id,
    role: "hod",
    email: testHodRow.email,
    token: jwt.sign({ id: testHodRow.id, sessionVersion: testHodRow.sessionVersion }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
  };

  const suffix = `guard-${++serial}`;
  const deniedProfEmail = `denied-prof-${suffix}@example.test`;
  const deniedStudentEmail = `denied-student-${suffix}@example.test`;

  const testProfRes = await apiRequest("/admin/professors", testHodAccount, "POST", {
    fullName: "Blocked Mirror Prof",
    email: deniedProfEmail,
  });
  t.diagnostic(`POST /api/admin/professors as testHod -> ${testProfRes.status} ${JSON.stringify(testProfRes.body?.message)}`);
  assert.equal(testProfRes.status, 403);
  assert.equal(testProfRes.body.message, "Test HOD accounts cannot create faculty or resident accounts.");

  const testStudentRes = await apiRequest("/admin/students", testHodAccount, "POST", {
    fullName: "Blocked Mirror Student",
    email: deniedStudentEmail,
    password,
    registrationNumber: `BLK-REG-${suffix}`,
    batch: "2026",
    dateOfJoining: "2026-01-01",
    kuhsId: `BLK-KUHS-${suffix}`,
  });
  t.diagnostic(`POST /api/admin/students as testHod -> ${testStudentRes.status} ${JSON.stringify(testStudentRes.body?.message)}`);
  assert.equal(testStudentRes.status, 403);
  assert.equal(testStudentRes.body.message, "Test HOD accounts cannot create faculty or resident accounts.");

  assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, deniedProfEmail))).length, 0);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, deniedStudentEmail))).length, 0);

  const realProfRes = await apiRequest("/admin/professors", a.hod0, "POST", {
    fullName: "Allowed Real Prof",
    email: `real-prof-${suffix}@example.test`,
  });
  t.diagnostic(`POST /api/admin/professors as accounts.hod0 -> ${realProfRes.status} ${JSON.stringify(realProfRes.body?.message)}`);
  assert.equal(realProfRes.status, 201);

  const realStudentRes = await apiRequest("/admin/students", a.hod0, "POST", {
    fullName: "Allowed Real Student",
    email: `real-student-${suffix}@example.test`,
    password,
    registrationNumber: `REAL-REG-${suffix}`,
    batch: "2026",
    dateOfJoining: "2026-01-01",
    kuhsId: `REAL-KUHS-${suffix}`,
  });
  t.diagnostic(`POST /api/admin/students as accounts.hod0 -> ${realStudentRes.status} ${JSON.stringify(realStudentRes.body?.message)}`);
  assert.equal(realStudentRes.status, 201);
});
