import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, departmentConfigsTable, engine, usersTable } from "./database.js";
import { accounts as a, password, request, setup, type Account } from "./support.js";
import { isResidentSubscriptionExpired } from "../src/middlewares/subscription-expiry.js";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => { runtime = await setup(); });
after(async () => {
  if (runtime) await new Promise<void>((resolve) => runtime.server.close(() => resolve()));
  await engine.close();
});

const call = (path: string, actor?: Account, method = "GET", body?: unknown) => request(runtime.base, path, actor, method, body);
const setExpiry = (actor: Account, accessExpiresAt: Date | null) => db.update(usersTable)
  .set({ accessExpiresAt }).where(eq(usersTable.id, actor.id));
const readOnly = { code: "subscription_expired" };

test("the first instant of expiry is read-only, with null expiry and staff exempt", () => {
  const expiry = new Date("2026-12-01T12:00:00Z");
  const user = { id: 81, role: "student", departmentId: 1, sessionVersion: 0, accessExpiresAt: expiry };
  assert.equal(isResidentSubscriptionExpired({ method: "POST", user }, expiry.getTime() - 1), false);
  assert.equal(isResidentSubscriptionExpired({ method: "POST", user }, expiry.getTime()), true);
  assert.equal(isResidentSubscriptionExpired({ method: "HEAD", user }, expiry.getTime()), false);
  assert.equal(isResidentSubscriptionExpired({ method: "DELETE", user: { ...user, accessExpiresAt: null } }, expiry.getTime()), false);
  assert.equal(isResidentSubscriptionExpired({ method: "PATCH", user: { ...user, role: "hod" } }, expiry.getTime()), false);
});

test("expired case logs remain readable and both student aliases enforce expiry after access checks", async (t) => {
  const owner = a.student0;
  const other = a.student20;
  const studentPath = `/students/${owner.studentId}`;
  const casePath = `${studentPath}/case-logs`;
  const payload = { supervisorId: a.faculty0.id, date: "2026-01-05", patientAge: "18", patientGender: "other", diagnosisFinal: "Test fixture" };
  const noExpiry = await call(casePath, owner, "POST", payload);
  assert.equal(noExpiry.status, 201);
  await setExpiry(owner, new Date(Date.now() + 86_400_000));
  const active = await call(casePath, owner, "POST", payload);
  assert.equal(active.status, 201);
  const id = noExpiry.body.id;
  await setExpiry(owner, new Date(Date.now() - 1));
  const head = await fetch(`${runtime.base}/api/student/${owner.studentId}/logs`, {
    method: "HEAD", headers: { Authorization: `Bearer ${owner.token}` },
  });
  assert.equal(head.status, 200);
  for (const [method, path, actor, body, expected] of [
    ["GET", `${studentPath}/logs`, owner, undefined, 200],
    ["POST", casePath, undefined, payload, 401],
    ["POST", casePath, other, payload, 403],
    ["POST", casePath, owner, payload, 402],
    ["POST", `/student/${owner.studentId}/case-logs`, owner, payload, 402],
    ["PATCH", `${casePath}/${id}`, owner, {}, 402],
    ["DELETE", `${casePath}/${id}`, owner, undefined, 402],
    ["DELETE", `${casePath}/999999999`, owner, undefined, 404],
    ["GET", `${studentPath}/logs`, a.faculty0, undefined, 200],
    ["GET", `${studentPath}/logs`, a.hod0, undefined, 200],
    ["PATCH", `/logs/case/${id}/review`, a.faculty0, { status: "verified" }, 200],
    ["PATCH", `/logs/case/${active.body.id}/review`, a.hod0, { status: "verified" }, 200],
    ["GET", "/profile", owner, undefined, 200],
    ["POST", "/auth/refresh", owner, {}, 200],
  ] as const) {
    const result = await call(path, actor, method, body);
    t.diagnostic(`${method} /api${path} actor=${actor?.id ?? "none"} -> ${result.status}`);
    assert.equal(result.status, expected);
    if (expected === 402) assert.deepEqual(result.body, readOnly);
  }
  const login = await call("/auth/login", undefined, "POST", { username: owner.email, password });
  assert.equal(login.status, 200);
});

test("Psychiatry expiry blocks owned writes while preserving entry ownership and reads", async () => {
  const owner = a.student0;
  const other = a.student20;
  await setExpiry(owner, null);
  await db.update(departmentConfigsTable).set({ enabledFeatures: { psychiatryWorkspace: true } })
    .where(eq(departmentConfigsTable.departmentId, owner.departmentId));
  const path = "/psychiatry/entries/a_cp";
  const body = { values: { date: "2026-01-05", diagnosis: "6A70", reviewerId: String(a.faculty0.id), attendees: [String(other.id)], discussion: "Test fixture" } };
  const created = await call(path, owner, "POST", body);
  assert.equal(created.status, 201);
  await setExpiry(owner, new Date(0));
  await setExpiry(other, new Date(0));
  const post = await call(path, owner, "POST", body);
  assert.equal(post.status, 402);
  assert.deepEqual(post.body, readOnly);
  const edit = await call(`${path}/${created.body.id}`, owner, "PATCH", { ...body, revision: 1 });
  assert.equal(edit.status, 402);
  assert.deepEqual(edit.body, readOnly);
  assert.equal((await call(`${path}/${created.body.id}`, other, "PATCH", { ...body, revision: 1 })).status, 403);
  assert.equal((await call(`${path}/999999999`, owner, "PATCH", { ...body, revision: 1 })).status, 404);
  assert.equal((await call("/psychiatry/entries", owner)).status, 200);
});

test("expiry blocks assignment submissions for the recipient after resolving ownership", async () => {
  const owner = a.student0;
  const type = await call("/assignments/types", a.faculty0, "POST", { name: "Fixture", description: "Test fixture" });
  assert.equal(type.status, 201);
  const assignment = await call("/assignments", a.faculty0, "POST", { typeId: type.body.id, title: "Test fixture",
    instructions: "Test fixture", dueAt: new Date(Date.now() + 86_400_000).toISOString(), studentIds: [owner.studentId] });
  assert.equal(assignment.status, 201);
  await setExpiry(owner, new Date(0));
  await setExpiry(a.student20, new Date(0));
  const assignments = await call("/assignments", owner);
  assert.equal(assignments.status, 200);
  const id = assignments.body.items[0].id;
  const path = `/assignments/${id}/submit`;
  const payload = { response: "Test fixture" };
  const submission = await call(path, owner, "POST", payload);
  assert.equal(submission.status, 402);
  assert.deepEqual(submission.body, readOnly);
  assert.equal((await call(path, a.student20, "POST", payload)).status, 409);
  assert.equal((await call("/assignments/999999999/submit", owner, "POST", payload)).status, 409);
  await setExpiry(owner, null);
  assert.equal((await call(path, owner, "POST", payload)).status, 200);
});
