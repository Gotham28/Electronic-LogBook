import { describe, it, before, beforeEach, after, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import jwt from "jsonwebtoken";
import webpush from "web-push";
import { eq, inArray } from "drizzle-orm";
import { setup, request, accounts as a, departmentIds, simulateFailure, sentEmails } from "./support.js";
import {
  engine, db, usersTable, studentsTable, departmentConfigsTable, departmentCatalogTable, pushSubscriptionsTable,
  caseLogsTable, procedureLogsTable, academicLogsTable, conferencesTable, clinicalWorkLogsTable,
} from "./database.js";

// Obvious placeholders. The transport is always replaced, so nothing is ever signed or sent.
const DUMMY_VAPID = {
  VAPID_PUBLIC_KEY: "dummy-public-key-placeholder",
  VAPID_PRIVATE_KEY: "dummy-private-key-placeholder",
  VAPID_SUBJECT: "mailto:push-test@example.test",
};
Object.assign(process.env, DUMMY_VAPID);

const SENTINEL = "SENTINEL_PATIENT_TEXT_9f3";
const PATH = "/push/subscriptions";

type Sent = { subscriptionId: number; endpoint: string; payload: string };
let sent: Sent[] = [];
let transportError: (Error & { statusCode?: number }) | null = null;
let warnings: unknown[][] = [];

let runtime: Awaited<ReturnType<typeof setup>>;
let push: typeof import("../src/lib/push.js");
let notifyCurrentHodOfPendingStudent: typeof import("../src/lib/student-notifications.js").notifyCurrentHodOfPendingStudent;

const endpointFor = (label: string) => `https://push.example.test/device/${label}`;
const subscription = (label: string) => ({ endpoint: endpointFor(label), keys: { p256dh: `dummy-p256dh-${label}`, auth: "dummy-auth" } });
const call = (path: string, who?: keyof typeof a, method = "GET", body?: unknown) =>
  request(runtime.base, path, who ? a[who] : undefined, method, body);

const rowFor = async (label: string) =>
  (await db.select().from(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.endpoint, endpointFor(label))))[0];

async function subscribe(who: keyof typeof a, label: string) {
  const res = await call(PATH, who, "POST", subscription(label));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id as number;
}

const sentTo = (label: string, type?: string) =>
  sent.filter((item) => item.endpoint === endpointFor(label) && (!type || JSON.parse(item.payload).type === type));

async function waitFor(predicate: () => boolean | Promise<boolean>, what: string) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (await predicate()) return;
    await sleep(10);
  }
  assert.fail("Timed out waiting for " + what);
}
// For "nothing was sent" assertions: give the fire-and-forget work time to finish.
const settle = () => sleep(300);

function assertPayload(item: Sent, keys: string[]) {
  assert.deepEqual(Object.keys(JSON.parse(item.payload)), keys);
  assert.ok(!item.payload.includes("SENTINEL"), "payload must not carry any record text");
}

// Evidence for AGENTS.md §11: request line, endpoint label (never the URL), status and message.
function evidence(t: TestContext, label: string, method: string, who: string, device: string, res: { status: number; body: any }) {
  t.diagnostic(`${label}: ${method} /api${PATH} as ${who}, endpoint=<${device}> -> ${res.status} ${JSON.stringify(res.body)}`);
}

const caseBody = (supervisorId: number, text = "plain") => ({
  supervisorId, date: "2026-09-01", patientAge: "5", patientGender: "female", diagnosisFinal: `${text} final`,
  diagnosisProvisional: `${text} provisional`, patientUhid: `${text} uhid`, chiefComplaints: `${text} complaints`,
  history: `${text} history`, examination: `${text} examination`,
});

async function createCase(who: keyof typeof a, supervisorId: number, text?: string) {
  const res = await call(`/students/${a[who].studentId}/case-logs`, who, "POST", caseBody(supervisorId, text));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id as number;
}

before(async () => {
  runtime = await setup();
  push = await import("../src/lib/push.js");
  ({ notifyCurrentHodOfPendingStudent } = await import("../src/lib/student-notifications.js"));
  const { logger } = await import("../src/lib/logger.js");
  mock.method(logger, "warn", (...args: unknown[]) => { warnings.push(args); });
  await db.update(departmentConfigsTable).set({ enabledFeatures: { clinicalWorks: true } })
    .where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
  await db.insert(departmentCatalogTable).values(
    { departmentId: departmentIds[0], kind: "clinical_work_category", name: "Test work", value: "test_work" });
});

beforeEach(() => {
  Object.assign(process.env, DUMMY_VAPID);
  sent = [];
  warnings = [];
  transportError = null;
  simulateFailure.enabled = false;
  push.setPushTransportForTests(async (target, payload) => {
    sent.push({ subscriptionId: target.id, endpoint: target.endpoint, payload });
    if (transportError) throw transportError;
  });
});

after(async () => {
  await settle();
  push?.resetPushTransportForTests();
  mock.restoreAll();
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

describe("DELETE /api/push/subscriptions (AGENTS.md §11)", () => {
  before(async () => { await subscribe("student0", "A"); });

  it("(a) no cookie -> 401", async (t) => {
    const res = await call(PATH, undefined, "DELETE", { endpoint: endpointFor("A") });
    evidence(t, "(a)", "DELETE", "nobody", "A device", res);
    assert.equal(res.status, 401);
    assert.ok(await rowFor("A"), "row still exists");
  });

  it("(b) student B deletes student A's endpoint -> 403 and the row stays", async (t) => {
    const res = await call(PATH, "student20", "DELETE", { endpoint: endpointFor("A") });
    evidence(t, "(b)", "DELETE", "student B", "A device", res);
    assert.equal(res.status, 403);
    assert.equal((await rowFor("A")).userId, a.student0.id);
  });

  it("(c) A deletes A's endpoint -> 200 and the row is gone", async (t) => {
    const res = await call(PATH, "student0", "DELETE", { endpoint: endpointFor("A") });
    evidence(t, "(c)", "DELETE", "student A", "A device", res);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
    assert.equal(await rowFor("A"), undefined);
  });

  it("(d) unknown endpoint -> 404", async (t) => {
    const res = await call(PATH, "student0", "DELETE", { endpoint: endpointFor("never-registered") });
    evidence(t, "(d)", "DELETE", "student A", "unknown device", res);
    assert.equal(res.status, 404);
  });
});

describe("POST /api/push/subscriptions and the public key", () => {
  before(async () => { await db.delete(pushSubscriptionsTable); });

  it("no auth -> 401", async (t) => {
    const res = await call(PATH, undefined, "POST", subscription("anon"));
    evidence(t, "subscribe", "POST", "nobody", "anon device", res);
    assert.equal(res.status, 401);
    assert.equal(await rowFor("anon"), undefined);
  });

  it("valid body -> 201, owned by the caller's users.id", async (t) => {
    assert.notEqual(a.student0.id, a.student0.studentId, "fixture ids must differ");
    const res = await call(PATH, "student0", "POST", subscription("own"));
    evidence(t, "subscribe", "POST", "student A", "own device", res);
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body), ["id"]);
    assert.equal((await rowFor("own")).userId, a.student0.id);
  });

  it("http endpoint, extra keys or a client-supplied user id -> 400", async (t) => {
    const bad: Array<[string, unknown]> = [
      ["http endpoint", { ...subscription("bad"), endpoint: "http://push.example.test/device/bad" }],
      ["extra top-level key", { ...subscription("bad"), userId: a.student20.id }],
      ["extra nested key", { ...subscription("bad"), keys: { ...subscription("bad").keys, extra: "x" } }],
      ["non-base64url p256dh", { ...subscription("bad"), keys: { p256dh: "not base64url!", auth: "dummy-auth" } }],
      ["over-long auth", { ...subscription("bad"), keys: { p256dh: "dummy", auth: "a".repeat(65) } }],
      ["over-long endpoint", { ...subscription("bad"), endpoint: endpointFor("x".repeat(2048)) }],
    ];
    for (const [label, body] of bad) {
      const res = await call(PATH, "student0", "POST", body);
      t.diagnostic(`subscribe with ${label} -> ${res.status}`);
      assert.equal(res.status, 400, label);
    }
    assert.equal(await rowFor("bad"), undefined);
  });

  it("impersonated session -> 403", async (t) => {
    const token = jwt.sign({ id: a.student0.id, sessionVersion: 0, impersonatedBy: 999999, impersonatorSessionVersion: 0 },
      process.env.JWT_SECRET!, { expiresIn: "1h" });
    const res = await request(runtime.base, PATH, { ...a.student0, token }, "POST", subscription("impersonated"));
    evidence(t, "subscribe", "POST", "impersonated student A", "impersonated device", res);
    assert.equal(res.status, 403);
    assert.equal(await rowFor("impersonated"), undefined);
  });

  it("the same endpoint re-subscribed by another user moves to that user", async () => {
    const first = await subscribe("student0", "shared");
    await db.update(pushSubscriptionsTable).set({ lastQueuePushAt: new Date() }).where(eq(pushSubscriptionsTable.id, first));
    assert.equal(await subscribe("student0", "shared"), first);
    assert.ok((await rowFor("shared")).lastQueuePushAt, "same user keeps the hourly throttle");
    assert.equal(await subscribe("student20", "shared"), first);
    const row = await rowFor("shared");
    assert.equal(row.userId, a.student20.id);
    assert.equal(row.lastQueuePushAt, null, "a new owner does not inherit the previous throttle");
  });

  it("an 11th device evicts that user's oldest, and only that user's", async () => {
    await subscribe("student1", "bystander");
    for (let device = 1; device <= 11; device++) await subscribe("faculty1", `cap-${device}`);
    const rows = await db.select().from(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.userId, a.faculty1.id));
    assert.equal(rows.length, 10);
    assert.equal(await rowFor("cap-1"), undefined);
    assert.ok(await rowFor("cap-2"));
    assert.ok(await rowFor("cap-11"));
    assert.ok(await rowFor("bystander"));
  });

  it("GET vapid-public-key: 401 / 200 / 503", async (t) => {
    const anonymous = await call("/push/vapid-public-key");
    assert.equal(anonymous.status, 401);
    const configured = await call("/push/vapid-public-key", "student0");
    assert.equal(configured.status, 200);
    assert.deepEqual(configured.body, { publicKey: DUMMY_VAPID.VAPID_PUBLIC_KEY });
    process.env.VAPID_SUBJECT = "   ";
    const off = await call("/push/vapid-public-key", "student0");
    assert.equal(off.status, 503);
    assert.deepEqual(Object.keys(off.body), ["message"]);
    // The first unconfigured use in this process warns, naming the missing key and no value.
    assert.deepEqual(warnings.map((args) => args[0]), [{ missing: ["VAPID_SUBJECT"] }]);
    assert.ok(!JSON.stringify(warnings).includes("dummy-"));
    t.diagnostic(`GET /api/push/vapid-public-key -> ${anonymous.status} / ${configured.status} / ${off.status}`);
  });
});

// The warning is once per process and the 503 case above has already used it.
describe("VAPID not configured", () => {
  it("sends nothing and throws nothing", async () => {
    await db.delete(pushSubscriptionsTable);
    await subscribe("student0", "off-student");
    await subscribe("faculty0", "off-faculty");
    await subscribe("hod0", "off-hod");
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
    assert.equal(push.isPushConfigured(), false);
    const logId = await createCase("student0", a.faculty0.id);
    const review = await call(`/logs/case/${logId}/review`, "faculty0", "PATCH", { status: "rejected" });
    assert.equal(review.status, 200);
    await push.notifyEntryReturned(a.student0.id, "case", logId);
    await push.notifyReviewQueue(a.faculty0.id);
    await push.notifySignupPending(a.hod0.id, departmentIds[0]);
    await settle();
    assert.equal(sent.length, 0);
    assert.equal(warnings.length, 0, "the missing-settings warning is not repeated");
    assert.equal((await rowFor("off-faculty")).lastQueuePushAt, null);
  });
});

describe("payload privacy and recipients", () => {
  before(async () => { await db.delete(pushSubscriptionsTable); });

  it("review_queue and entry_returned carry ids and counts only, to the right users.id", async () => {
    // The account whose users.id equals the resident's students.id: it must receive nothing (AGENTS.md §4).
    const decoy = (Object.keys(a) as Array<keyof typeof a>).find((key) => a[key].id === a.student0.studentId);
    assert.ok(decoy, "a fixture user must collide with the resident's students.id");
    assert.notEqual(a[decoy].id, a.student0.id);
    await subscribe(decoy, "decoy");
    await subscribe("student0", "resident");
    await subscribe("faculty0", "reviewer");

    const logId = await createCase("student0", a.faculty0.id, SENTINEL);
    await waitFor(() => sentTo("reviewer", "review_queue").length === 1, "review-queue push");
    assertPayload(sentTo("reviewer")[0], ["v", "type", "count"]);

    sent = [];
    const review = await call(`/logs/case/${logId}/review`, "faculty0", "PATCH", { status: "rejected", comments: `${SENTINEL} comment` });
    assert.equal(review.status, 200);
    await waitFor(() => sent.length >= 1, "entry-returned push");
    await settle();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].endpoint, endpointFor("resident"));
    assert.equal((await db.select().from(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.id, sent[0].subscriptionId)))[0].userId, a.student0.id);
    assert.equal(sentTo("decoy").length, 0);
    assertPayload(sent[0], ["v", "type", "logType", "logId"]);
    assert.deepEqual(JSON.parse(sent[0].payload), { v: 1, type: "entry_returned", logType: "case", logId });
  });

  it("verifying an entry sends nothing to the resident", async () => {
    const logId = await createCase("student0", a.faculty0.id);
    await settle();
    sent = [];
    const review = await call(`/logs/case/${logId}/review`, "faculty0", "PATCH", { status: "verified" });
    assert.equal(review.status, 200);
    await settle();
    assert.equal(sent.length, 0);
  });

  it("a refused review sends nothing", async () => {
    const logId = await createCase("student0", a.faculty0.id);
    await settle();
    sent = [];
    const review = await call(`/logs/case/${logId}/review`, "faculty20", "PATCH", { status: "rejected" });
    assert.equal(review.status, 403);
    await settle();
    assert.equal(sent.length, 0);
  });

  it("signup_pending carries a count only, and is sent even when the email fails", async () => {
    await subscribe("hod0", "hod");
    await subscribe("hod1", "other-hod");
    const [user] = await db.insert(usersTable).values({ fullName: `${SENTINEL} name`, email: "push-signup@example.test",
      role: "student", status: "pending", departmentId: departmentIds[0], passwordHash: "x" }).returning();
    await db.insert(studentsTable).values({ userId: user.id, batch: "2026", registrationNumber: `${SENTINEL} reg`,
      kuhsId: "PUSH-1", specialty: "Pediatrics", dateOfJoining: "2026-01-01" });
    const emailsBefore = sentEmails.length;
    await notifyCurrentHodOfPendingStudent(user.id);
    await waitFor(() => sentTo("hod").length === 1, "sign-up push");
    assert.equal(sentEmails.length, emailsBefore + 1);
    assertPayload(sentTo("hod")[0], ["v", "type", "count"]);
    // pending0 from the fixtures plus the one just added; other departments are not counted.
    assert.deepEqual(JSON.parse(sentTo("hod")[0].payload), { v: 1, type: "signup_pending", count: 2 });
    assert.equal(sentTo("other-hod").length, 0);

    sent = [];
    simulateFailure.enabled = true;
    await assert.rejects(notifyCurrentHodOfPendingStudent(user.id), "the email failure still surfaces");
    await waitFor(() => sentTo("hod").length === 1, "sign-up push despite email failure");
  });
});

describe("review-queue trigger", () => {
  let waiting = 0;

  before(async () => {
    await db.delete(pushSubscriptionsTable);
    const reviewer = a.faculty20.id;
    const studentId = a.student0.studentId!;
    const caseRow = { studentId, supervisorId: reviewer, date: "2026-09-01", patientAge: "5", patientGender: "female" as const, diagnosisFinal: "x" };
    const procedureRow = { studentId, supervisorId: reviewer, procedureGroup: "g", procedureName: "p", date: "2026-09-01",
      patientUhid: "x", patientAge: "5", competencyLevel: "N/A" };
    const workRow = { studentId, supervisorId: reviewer, date: "2026-09-01", category: "test_work", patientAge: "5", patientSex: "female" as const, caseNumber: "1" };
    // Counted: one pending entry in each of the five tables.
    await db.insert(caseLogsTable).values({ ...caseRow, status: "pending" });
    await db.insert(procedureLogsTable).values({ ...procedureRow, status: "pending" });
    await db.insert(academicLogsTable).values({ studentId, supervisorId: reviewer, activityType: "discussion-0", topic: "t", date: "2026-09-01", status: "pending" });
    await db.insert(conferencesTable).values({ studentId, supervisorId: reviewer, conferenceName: "c", role: "attended", date: "2026-09-01", status: "pending" });
    await db.insert(clinicalWorkLogsTable).values({ ...workRow, status: "pending" });
    // Not counted: deleted or already reviewed.
    await db.insert(caseLogsTable).values({ ...caseRow, status: "pending", deletedAt: new Date() });
    await db.insert(caseLogsTable).values({ ...caseRow, status: "verified" });
    await db.insert(procedureLogsTable).values({ ...procedureRow, status: "pending", deletedAt: new Date() });
    await db.insert(clinicalWorkLogsTable).values({ ...workRow, status: "pending", deletedAt: new Date() });
    waiting = 5;
  });

  const allowNextPush = () => db.update(pushSubscriptionsTable)
    .set({ lastQueuePushAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
    .where(eq(pushSubscriptionsTable.userId, a.faculty20.id));

  it("two submissions within the hour produce one push with the live count", async () => {
    await subscribe("faculty20", "queue");
    await createCase("student0", a.faculty20.id);
    waiting += 1;
    await waitFor(() => sentTo("queue").length === 1, "first review-queue push");
    await createCase("student0", a.faculty20.id);
    waiting += 1;
    await settle();
    assert.equal(sentTo("queue").length, 1);
    assert.deepEqual(JSON.parse(sentTo("queue")[0].payload), { v: 1, type: "review_queue", count: waiting - 1 });

    await allowNextPush();
    sent = [];
    await createCase("student0", a.faculty20.id);
    waiting += 1;
    await waitFor(() => sentTo("queue").length === 1, "push after the hour");
    assert.equal(JSON.parse(sentTo("queue")[0].payload).count, waiting);
  });

  it("each of the other four create routes fires it", async (t) => {
    const reviewer = a.faculty20.id;
    const base = `/students/${a.student0.studentId}`;
    const routes: Array<[string, Record<string, unknown>]> = [
      ["procedure-logs", { supervisorId: reviewer, procedureGroup: "Test group 0", procedureName: "Test procedure 0",
        date: "2026-09-01", patientUhid: `${SENTINEL} uhid`, patientAge: "5", competencyLevel: "N/A" }],
      ["academic-logs", { supervisorId: reviewer, activityType: "discussion-0", topic: `${SENTINEL} topic`, date: "2026-09-01" }],
      ["conference-logs", { supervisorId: reviewer, conferenceName: `${SENTINEL} conference`, role: "attended", date: "2026-09-01" }],
      ["clinical-works", { supervisorId: reviewer, date: "2026-09-01", category: "test_work", patientAge: "5",
        patientSex: "female", caseNumber: `${SENTINEL} number`, competency: "observed" }],
    ];
    for (const [route, body] of routes) {
      await allowNextPush();
      sent = [];
      const res = await call(`${base}/${route}`, "student0", "POST", body);
      assert.equal(res.status, 201, `${route}: ${JSON.stringify(res.body)}`);
      waiting += 1;
      await waitFor(() => sentTo("queue").length === 1, `${route} push`);
      assertPayload(sentTo("queue")[0], ["v", "type", "count"]);
      assert.equal(JSON.parse(sentTo("queue")[0].payload).count, waiting, route);
      t.diagnostic(`POST ${route} -> 201, review_queue count=${waiting}`);
    }
  });

  it("an entry with no reviewer sends nothing", async () => {
    await allowNextPush();
    const res = await call(`/students/${a.student0.studentId}/conference-logs`, "student0", "POST",
      { conferenceName: "No reviewer", role: "attended", date: "2026-09-01" });
    assert.equal(res.status, 201);
    await settle();
    assert.equal(sent.length, 0);
  });
});

describe("delivery errors", () => {
  beforeEach(async () => { await db.delete(pushSubscriptionsTable); });

  const failWith = (statusCode?: number) => Object.assign(new Error(`${SENTINEL} push service body`), { statusCode });

  for (const statusCode of [404, 410]) {
    it(`a ${statusCode} from the push service deletes that subscription`, async () => {
      await subscribe("student0", "gone");
      await subscribe("student20", "kept");
      transportError = failWith(statusCode);
      await push.notifyEntryReturned(a.student0.id, "case", 1);
      assert.equal(await rowFor("gone"), undefined);
      assert.ok(await rowFor("kept"));
    });
  }

  it("any other failure keeps the row, leaves the route's status alone and logs ids only", async () => {
    const reviewerSubscription = await subscribe("faculty0", "failing-reviewer");
    const residentSubscription = await subscribe("student0", "failing-resident");
    transportError = failWith(500);
    const logId = await createCase("student0", a.faculty0.id, SENTINEL);
    await waitFor(() => warnings.length === 1, "review-queue failure log");
    const review = await call(`/logs/case/${logId}/review`, "faculty0", "PATCH", { status: "rejected" });
    assert.equal(review.status, 200);
    assert.equal(review.body.status, "rejected");
    await waitFor(() => warnings.length === 2, "entry-returned failure log");
    assert.ok(await rowFor("failing-reviewer"));
    assert.ok(await rowFor("failing-resident"));
    assert.deepEqual(warnings.map((args) => args[0]), [
      { userId: a.faculty0.id, subscriptionId: reviewerSubscription, statusCode: 500 },
      { userId: a.student0.id, subscriptionId: residentSubscription, statusCode: 500 },
    ]);
    const logged = JSON.stringify(warnings);
    for (const secret of ["SENTINEL", "push.example.test", "dummy-p256dh", "dummy-auth", "dummy-private-key"]) {
      assert.ok(!logged.includes(secret), `log must not contain ${secret}`);
    }
  });

  it("a failure with no status code is also swallowed", async () => {
    await subscribe("student0", "throwing");
    transportError = failWith(undefined);
    await push.notifyEntryReturned(a.student0.id, "case", 1);
    assert.ok(await rowFor("throwing"));
  });

  it("the default transport hands web-push the subscription, the JSON payload, a one-day TTL and the VAPID details", async () => {
    await subscribe("student0", "default");
    const send = mock.method(webpush, "sendNotification", async () => ({ statusCode: 201, body: "", headers: {} }));
    try {
      push.resetPushTransportForTests();
      await push.notifyEntryReturned(a.student0.id, "procedure", 7);
      assert.equal(send.mock.callCount(), 1);
      assert.deepEqual(send.mock.calls[0].arguments, [
        { endpoint: endpointFor("default"), keys: { p256dh: "dummy-p256dh-default", auth: "dummy-auth" } },
        JSON.stringify({ v: 1, type: "entry_returned", logType: "procedure", logId: 7 }),
        { TTL: 86400, vapidDetails: { publicKey: DUMMY_VAPID.VAPID_PUBLIC_KEY, privateKey: DUMMY_VAPID.VAPID_PRIVATE_KEY, subject: DUMMY_VAPID.VAPID_SUBJECT } },
      ]);
    } finally {
      send.mock.restore();
    }
  });

  it("deleting the user removes their subscriptions", async () => {
    const [user] = await db.insert(usersTable).values({ fullName: "Push Cascade", email: "push-cascade@example.test",
      role: "admin", status: "approved" }).returning();
    await db.insert(pushSubscriptionsTable).values({ userId: user.id, endpoint: endpointFor("cascade"), p256dh: "dummy", auth: "dummy" });
    await db.delete(usersTable).where(inArray(usersTable.id, [user.id]));
    assert.equal(await rowFor("cascade"), undefined);
  });
});
