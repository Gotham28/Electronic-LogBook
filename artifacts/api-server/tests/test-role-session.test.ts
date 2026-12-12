import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { setup, request, accounts, departmentIds, password } from "./support.js";
import { db, departmentsTable, engine, getTestCollegeId, usersTable } from "./database.js";
import { provisionMirrorForRealDepartment, resetMirrorTestCredentials } from "../src/lib/department-provisioning.js";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => { runtime = await setup(); });
after(async () => {
  if (runtime) await new Promise<void>(done => runtime.server.close(() => done()));
  await engine.close();
});

async function mirror(index: number) {
  const [source] = await db.insert(departmentsTable).values({ collegeId: await getTestCollegeId(),
    name: "Fixture " + index, code: "SOURCE-" + index }).returning();
  const { mirrorDepartmentId } = await provisionMirrorForRealDepartment(source.id, source.name, null);
  assert.ok(mirrorDepartmentId);
  const [dept] = await db.select().from(departmentsTable).where(eq(departmentsTable.id, mirrorDepartmentId));
  const roster = await db.select().from(usersTable).where(eq(usersTable.departmentId, dept.id));
  const member = (role: string) => roster.find(account => account.role === role)!;
  const login = async (role: string) => {
    const result = await request(runtime.base, "/auth/login", undefined, "POST",
      { username: member(role).email, password: dept.code });
    assert.equal(result.status, 200);
    return result.body;
  };
  return { dept, member, login };
}

const switchTo = (user: any, role: string) => request(runtime.base, "/auth/test-role", user, "POST", { role });
const me = (user: any) => request(runtime.base, "/auth/me", user);

test("only direct default Test HOD sign-in grants switching, with no client-selected account or department", async () => {
  const { login, member } = await mirror(0);
  const guest = await switchTo(undefined, "student");
  assert.equal(guest.status, 401);
  assert.equal(guest.body.message, "No token found in cookies or authorization header");
  const live = await request(runtime.base, "/auth/login", undefined, "POST", { username: accounts.hod0.email, password });
  assert.equal(live.status, 200);
  for (const user of [live.body, await login("student"), await login("professor")]) {
    assert.equal(user.testRoles, undefined);
    const denied = await switchTo(user, "student");
    assert.equal(denied.status, 403);
    assert.equal(denied.body.message, "Sign in with the default Test HOD account to switch roles.");
  }
  const impersonation = jwt.sign({ id: member("hod").id, sessionVersion: 0, impersonatedBy: accounts.hod0.id },
    process.env.JWT_SECRET!, { expiresIn: "20m" });
  assert.equal((await switchTo({ token: impersonation }, "student")).status, 403);
  const hod = await login("hod");
  for (const body of [{ role: "admin" }, { role: "student", departmentId: departmentIds[1] },
    { role: "professor", userId: accounts.faculty0.id }]) {
    assert.equal((await request(runtime.base, "/auth/test-role", hod, "POST", body)).status, 400);
  }
});

test("HOD → Student → Faculty → HOD retains mirror, student ownership and session lifetime through refresh", async t => {
  const { login, member, dept } = await mirror(1);
  const hod = await login("hod");
  assert.deepEqual(hod.testRoles, ["student", "professor", "hod"]);
  const directStudent = await login("student");
  const student = await switchTo(hod, "student");
  assert.equal(student.status, 200);
  assert.ok(student.headers.get("set-cookie")?.includes("HttpOnly"));
  assert.equal(student.body.id, member("student").id);
  assert.equal(student.body.role, "student");
  assert.equal(student.body.departmentId, dept.id);
  assert.equal(student.body.studentProfileId, directStudent.studentProfileId);
  const { id, role, departmentId, studentProfileId, testRoles } = student.body;
  t.diagnostic("POST /api/auth/test-role as default Test HOD -> 200 " +
    JSON.stringify({ id, role, departmentId, studentProfileId, testRoles }));
  assert.ok(student.body.studentProfileId);
  assert.equal((jwt.decode(student.body.token) as jwt.JwtPayload).exp, (jwt.decode(hod.token) as jwt.JwtPayload).exp);
  assert.equal((await request(runtime.base, "/auth/draft-key", student.body)).status, 403);
  assert.equal((await request(runtime.base, "/students/" + student.body.studentProfileId + "/dashboard", student.body)).status, 200);
  assert.equal((await request(runtime.base, "/students/" + accounts.student0.studentId + "/dashboard", student.body)).status, 403);
  const refresh = await request(runtime.base, "/auth/refresh", student.body, "POST", {});
  assert.equal(refresh.status, 200);
  assert.deepEqual((await me(refresh.body)).body.testRoles, hod.testRoles);
  const faculty = await switchTo(refresh.body, "professor");
  assert.equal(faculty.status, 200);
  assert.equal(faculty.body.id, member("professor").id);
  assert.equal(faculty.body.studentProfileId, null);
  const back = await switchTo(faculty.body, "hod");
  assert.equal(back.status, 200);
  assert.equal(back.body.id, hod.id);
  assert.equal((await request(runtime.base, "/auth/logout", faculty.body, "POST", {})).status, 200);
  for (const session of [hod, student.body, refresh.body, faculty.body, back.body]) {
    assert.equal((await me(session)).status, 401);
  }
  assert.equal((await me(directStudent)).status, 200);
});

test("missing default accounts never fall back to custom users, inactive roles and ambiguous links fail closed", async () => {
  const { login, member, dept } = await mirror(2);
  const hod = await login("hod");
  const faculty = await switchTo(hod, "professor");
  assert.equal(faculty.status, 200);
  await db.update(usersTable).set({ email: "custom-faculty@example.test" }).where(eq(usersTable.id, member("professor").id));
  const missing = await switchTo(hod, "professor");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.message, "This default test account is missing.");
  assert.equal((await me(faculty.body)).status, 401);
  await db.update(usersTable).set({ status: "rejected" }).where(eq(usersTable.id, member("student").id));
  assert.equal((await switchTo(hod, "student")).status, 403);
  assert.deepEqual((await me(hod)).body.testRoles, ["hod"]);
  await db.insert(departmentsTable).values({ name: "Duplicate mirror", code: "DUPLICATE", collegeId: dept.collegeId,
    configSourceDepartmentId: dept.configSourceDepartmentId, isTest: true });
  assert.equal((await me(hod)).status, 401);
  assert.equal((await login("hod")).testRoles, undefined);
});

test("resetting the default credentials revokes switched sessions and the original login", async () => {
  const { login, dept } = await mirror(3);
  const hod = await login("hod");
  const faculty = await switchTo(hod, "professor");
  assert.equal(faculty.status, 200);
  const reset = await resetMirrorTestCredentials(dept.configSourceDepartmentId!, dept.collegeId,
    { expectedMirrorDepartmentId: dept.id });
  assert.equal(reset.status, "ok");
  assert.equal((await me(hod)).status, 401);
  assert.equal((await me(faculty.body)).status, 401);
  assert.equal((await switchTo(await login("hod"), "student")).status, 200);
});
