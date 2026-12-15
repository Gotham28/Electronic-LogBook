import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { setup, accounts as a, sentEmails } from "./support.js";
import { engine, db, paymentsTable, subscriptionPlansTable, usersTable } from "./database.js";
import { eq } from "drizzle-orm";

// Fixture tests against PGlite (see support.ts / database.ts) - these prove the route's
// signature check, event routing, ownership lookup, amount check and idempotent writes
// behave correctly. They do NOT exercise the raw-body middleware wiring against real
// Razorpay traffic (real HTTP framing, chunked bodies, etc.) - that needs a live test webhook.
process.env.RAZORPAY_WEBHOOK_SECRET = "test-only-webhook-secret";
const razorpayTestSecret = "test-only-razorpay-key-secret";
process.env.RAZORPAY_KEY_ID = "test-only-razorpay-key-id";
process.env.RAZORPAY_KEY_SECRET = razorpayTestSecret;

let runtime: Awaited<ReturnType<typeof setup>>;
let planId: number;
const gatewayPayments = new Map<string, { order_id: string; amount: number; currency: string; status: string }>();
const gatewayOrders: { amount: number; currency: string }[] = [];

before(async () => {
  const fetchFixture = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const address = String(url);
    if (address === "https://api.razorpay.com/v1/orders") {
      gatewayOrders.push(JSON.parse(options!.body as string));
      return Response.json({ id: `order_test_${gatewayOrders.length}` });
    }
    if (address.startsWith("https://api.razorpay.com/v1/payments/")) {
      const id = decodeURIComponent(address.split("/").at(-1)!);
      const payment = gatewayPayments.get(id);
      return payment ? Response.json({ id, ...payment }) : new Response(null, { status: 404 });
    }
    return fetchFixture(url, options);
  };
  runtime = await setup();
  const [plan] = await db.insert(subscriptionPlansTable).values({
    code: "webhook-test-plan", name: "Webhook Test Plan", amountPaise: 140000, currency: "INR", durationMonths: 36, active: false,
    // Inactive so it does not collide with pg-term-3y; it is only a foreign-key target for inserted payment rows.
  }).returning();
  planId = plan.id;
});
after(async () => { if (runtime) await new Promise<void>((done) => runtime.server.close(() => done())); await engine.close(); });

function sign(rawBody: string) {
  return crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!).update(rawBody).digest("hex");
}

async function postWebhook(rawBody: string, signature?: string) {
  const response = await fetch(runtime.base + "/api/payments/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(signature !== undefined ? { "X-Razorpay-Signature": signature } : {}) },
    body: rawBody,
  });
  return response.status;
}

async function insertPayment(
  orderId: string, userId: number, amountPaise = 140000,
  status: "created" | "paid" | "failed" | "refunded" = "created",
  razorpayPaymentId: string | null = null,
) {
  const [row] = await db.insert(paymentsTable).values({ userId, planId, razorpayOrderId: orderId, amountPaise, currency: "INR", status, razorpayPaymentId }).returning();
  return row;
}

async function paymentRow(orderId: string) {
  const [row] = await db.select().from(paymentsTable).where(eq(paymentsTable.razorpayOrderId, orderId)).limit(1);
  return row;
}

function capturedBody(orderId: string, paymentId: string, amount: number, currency = "INR", at = new Date()) {
  return JSON.stringify({ event: "payment.captured", created_at: Math.floor(at.getTime() / 1000),
    payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, currency } } } });
}
function failedBody(orderId: string, paymentId: string, amount: number) {
  return JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { id: paymentId, order_id: orderId, amount } } } });
}

test("verified payment alerts the HOD but leaves approval pending until the HOD decides (no live charge)", async () => {
  const orderId = "order_verify_without_charge";
  const paymentId = "pay_test_only_verified";
  const student = a.pending2;
  await insertPayment(orderId, student.id);
  gatewayPayments.set(paymentId, { order_id: orderId, amount: 140000, currency: "INR", status: "captured" });
  const paymentToken = jwt.sign({ id: student.id, scope: "payment" }, process.env.JWT_SECRET!, { expiresIn: "10m" });
  const signature = crypto.createHmac("sha256", razorpayTestSecret).update(`${orderId}|${paymentId}`).digest("hex");
  const emailStart = sentEmails.length;

  const verify = await fetch(runtime.base + "/api/payments/verify", {
    method: "POST",
    headers: { Authorization: `Bearer ${paymentToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }),
  });
  assert.equal(verify.status, 200);
  assert.deepEqual(await verify.json(), { status: "paid", hodEmailAccepted: true });
  assert.equal((await paymentRow(orderId))!.status, "paid");
  const verified = (await paymentRow(orderId))!;
  const duplicate = capturedBody(orderId, paymentId, 140000);
  assert.equal(await postWebhook(duplicate, sign(duplicate)), 200);
  assert.deepEqual(await paymentRow(orderId), verified);
  assert.equal((await db.select({ status: usersTable.status }).from(usersTable).where(eq(usersTable.id, student.id)).limit(1))[0].status, "pending",
    "payment confirmation must not approve the student's account");

  const paymentEmails = sentEmails.slice(emailStart);
  const hodNotice = paymentEmails.filter((email) => email.subject === "Action Required: Pending Student Approval");
  assert.equal(hodNotice.length, 1);
  assert.equal(hodNotice[0].to, a.hod2.email);
  assert.equal(paymentEmails.filter((email) => email.subject === "Your E-LogBook Account Has Been Approved").length, 0,
    "the student must not receive an approval email before HOD review");

  const decision = await fetch(runtime.base + `/api/admin/students/${student.id}/approve`, {
    method: "POST", headers: { Authorization: `Bearer ${a.hod2.token}`, "Content-Type": "application/json" }, body: "{}",
  });
  assert.equal(decision.status, 200);
  assert.equal((await decision.json()).emailAccepted, true);
  assert.equal((await db.select({ status: usersTable.status }).from(usersTable).where(eq(usersTable.id, student.id)).limit(1))[0].status, "approved");
  const studentNotices = sentEmails.slice(emailStart).filter((email) => email.subject === "Your E-LogBook Account Has Been Approved");
  assert.equal(studentNotices.length, 1);
  assert.equal(studentNotices[0].to, student.email);
});

test("missing X-Razorpay-Signature header -> 400, payments row unchanged", async () => {
  await insertPayment("order_missing_sig", a.pending0.id);
  const body = capturedBody("order_missing_sig", "pay_1", 140000);
  const status = await postWebhook(body);
  assert.equal(status, 400);
  assert.equal((await paymentRow("order_missing_sig"))!.status, "created");
});

test("wrong signature -> 400, payments row unchanged", async () => {
  await insertPayment("order_wrong_sig", a.faculty1.id);
  const body = capturedBody("order_wrong_sig", "pay_2", 140000);
  const status = await postWebhook(body, "0".repeat(64));
  assert.equal(status, 400);
  assert.equal((await paymentRow("order_wrong_sig"))!.status, "created");
});

test("valid signature, payment.captured, known order at 'created' -> 200, row becomes 'paid' with razorpay_payment_id stored", async () => {
  await db.delete(paymentsTable).where(eq(paymentsTable.razorpayOrderId, "order_missing_sig"));
  await insertPayment("order_captured", a.pending0.id);
  const emailStart = sentEmails.length;
  const body = capturedBody("order_captured", "pay_captured_1", 140000);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  const row = await paymentRow("order_captured");
  assert.equal(row!.status, "paid");
  assert.equal(row!.razorpayPaymentId, "pay_captured_1");
  assert.equal((await db.select({ status: usersTable.status }).from(usersTable).where(eq(usersTable.id, a.pending0.id)).limit(1))[0].status, "pending",
    "payment capture must leave the student's HOD approval status unchanged");
  const notices = sentEmails.slice(emailStart).filter((email) => email.subject === "Action Required: Pending Student Approval");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].to, a.hod0.email);
  assert.match(notices[0].text, /is awaiting your approval/);
});

test("the exact same request replayed a second time -> 200, row still 'paid', unchanged", async () => {
  const emailStart = sentEmails.length;
  const body = capturedBody("order_captured", "pay_captured_1", 140000);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  const row = await paymentRow("order_captured");
  assert.equal(row!.status, "paid");
  assert.equal(row!.razorpayPaymentId, "pay_captured_1");
  assert.equal(sentEmails.slice(emailStart).filter((email) => email.subject === "Action Required: Pending Student Approval").length, 0);
  const token = jwt.sign({ id: a.pending0.id, scope: "payment" }, process.env.JWT_SECRET!);
  const verify = await fetch(runtime.base + "/api/payments/verify", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ razorpay_order_id: "order_captured", razorpay_payment_id: "pay_captured_1",
      razorpay_signature: crypto.createHmac("sha256", razorpayTestSecret).update("order_captured|pay_captured_1").digest("hex") }),
  });
  assert.equal(verify.status, 200);
  assert.deepEqual(await paymentRow("order_captured"), row);
});

test("valid signature, payment.captured, unknown order id -> 200, no row created", async () => {
  const body = capturedBody("order_does_not_exist", "pay_unknown", 140000);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  assert.equal(await paymentRow("order_does_not_exist"), undefined);
});

test("valid signature, event 'subscription.charged' (unhandled) -> 200, nothing written", async () => {
  await insertPayment("order_unhandled_event", a.faculty2.id);
  const body = JSON.stringify({ event: "subscription.charged", payload: {} });
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  assert.equal((await paymentRow("order_unhandled_event"))!.status, "created");
});

test("valid signature, payment.failed on a 'created' row -> 200, row becomes 'failed'", async () => {
  await insertPayment("order_failed", a.pending0.id);
  const body = failedBody("order_failed", "pay_failed_1", 140000);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  assert.equal((await paymentRow("order_failed"))!.status, "failed");
});

test("valid signature, payment.failed on a row already at 'paid' -> 200, row STILL 'paid'", async () => {
  await insertPayment("order_already_paid", a.pending1.id, 140000, "paid");
  const body = failedBody("order_already_paid", "pay_should_not_apply", 140000);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  assert.equal((await paymentRow("order_already_paid"))!.status, "paid");
});

test("capture with mismatched amount or currency leaves the order unfulfilled", async () => {
  await insertPayment("order_amount_mismatch", a.pending2.id, 140000);
  const body = capturedBody("order_amount_mismatch", "pay_mismatch", 99999);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  assert.equal((await paymentRow("order_amount_mismatch"))!.status, "created");
  const wrongCurrency = capturedBody("order_amount_mismatch", "pay_mismatch", 140000, "USD");
  assert.equal(await postWebhook(wrongCurrency, sign(wrongCurrency)), 200);
  assert.equal((await paymentRow("order_amount_mismatch"))!.status, "created");
});

test("payment.failed then payment.captured on the same order id -> 200, row ends at 'paid' with the captured payment id (Fix 1 regression)", async () => {
  await insertPayment("order_failed_then_captured", a.student0.id);
  const failedReq = failedBody("order_failed_then_captured", "pay_declined_attempt", 140000);
  assert.equal(await postWebhook(failedReq, sign(failedReq)), 200);
  assert.equal((await paymentRow("order_failed_then_captured"))!.status, "failed");

  const capturedReq = capturedBody("order_failed_then_captured", "pay_succeeded_attempt", 140000);
  const status = await postWebhook(capturedReq, sign(capturedReq));
  assert.equal(status, 200);
  const row = await paymentRow("order_failed_then_captured");
  assert.equal(row!.status, "paid");
  assert.equal(row!.razorpayPaymentId, "pay_succeeded_attempt");
});

test("valid signature, payment.captured against a row already 'refunded' -> 200, row STILL 'refunded', razorpay_payment_id unchanged", async () => {
  await insertPayment("order_refunded_stays_refunded", a.faculty0.id, 140000, "refunded", "pay_original_before_refund");
  const body = capturedBody("order_refunded_stays_refunded", "pay_should_not_apply", 140000);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  const row = await paymentRow("order_refunded_stays_refunded");
  assert.equal(row!.status, "refunded");
  assert.equal(row!.razorpayPaymentId, "pay_original_before_refund");
});

test("RAZORPAY_WEBHOOK_SECRET unset -> 400, payments row unchanged", async () => {
  await insertPayment("order_secret_unset", a.hod0.id);
  const body = capturedBody("order_secret_unset", "pay_irrelevant", 140000);
  const signature = sign(body); // computed while the secret is still set, before deleting it below
  const original = process.env.RAZORPAY_WEBHOOK_SECRET;
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  let status: number;
  try {
    status = await postWebhook(body, signature);
  } finally {
    process.env.RAZORPAY_WEBHOOK_SECRET = original;
  }
  assert.equal(status, 400);
  assert.equal((await paymentRow("order_secret_unset"))!.status, "created");
});

test("a gateway payment ID cannot finalize two orders", async () => {
  await insertPayment("order_duplicate_paid_attempt", a.pending0.id, 140000, "created");
  const body = capturedBody("order_duplicate_paid_attempt", "pay_captured_1", 140000);
  const status = await postWebhook(body, sign(body));
  assert.equal(status, 200);
  assert.equal((await paymentRow("order_duplicate_paid_attempt"))!.status, "created");
});

test("signup order snapshots pricing, reuses the same term, and rejects a different term until stale", async () => {
  const create = async (years: unknown) => fetch(runtime.base + "/api/payments/create-order", {
    method: "POST", headers: { Authorization: `Bearer ${jwt.sign({ id: a.pending1.id, scope: "payment" }, process.env.JWT_SECRET!)}`,
      "Content-Type": "application/json" }, body: JSON.stringify({ years }),
  });
  await db.delete(paymentsTable).where(eq(paymentsTable.razorpayOrderId, "order_already_paid"));
  assert.equal((await create(4)).status, 400);
  for (const years of [1, 2, 3]) {
    const response = await create(years);
    assert.equal(response.status, 200);
    const order = await response.json();
    assert.equal(order.amountPaise, [99900, 159800, 179700][years - 1]);
    assert.equal(gatewayOrders.at(-1)!.amount, [99900, 159800, 179700][years - 1]);
    assert.equal((await paymentRow(order.orderId))!.years, years);
    assert.equal((await paymentRow(order.orderId))!.amountPaise, [99900, 159800, 179700][years - 1]);
    const expectedPlan = (await db.select({ id: subscriptionPlansTable.id }).from(subscriptionPlansTable).where(eq(subscriptionPlansTable.code, `pg-term-${years}y`)).limit(1))[0];
    assert.equal((await paymentRow(order.orderId))!.planId, expectedPlan.id);
    assert.equal((await (await create(years)).json()).orderId, order.orderId);
    assert.equal((await create(years === 1 ? 2 : 1)).status, 409);
    await db.update(paymentsTable).set({ createdAt: new Date(Date.now() - 31 * 60 * 1000) })
      .where(eq(paymentsTable.razorpayOrderId, order.orderId));
  }
  assert.equal(gatewayOrders.length, 3);
  assert.equal((await paymentRow("order_test_1"))!.status, "failed");
  assert.equal((await paymentRow("order_test_2"))!.status, "failed");
  const concurrent = await Promise.all([create(1), create(2)]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 409]);
  assert.equal(gatewayOrders.length, 4);
  await assert.rejects(insertPayment("order_outstanding_constraint", a.pending1.id), /payments_one_created_per_user|Failed query/);
});

test("GET /api/payments/status/:orderId enforces payment-token ownership", async (t) => {
  const token = (userId: number) => jwt.sign({ id: userId, scope: "payment" }, process.env.JWT_SECRET!);
  const lookup = (orderId: string, actor?: number) => fetch(runtime.base + "/api/payments/status/" + orderId,
    { headers: actor ? { Authorization: `Bearer ${token(actor)}` } : {} });
  for (const [orderId, actor, expected] of [["order_captured", undefined, 401], ["order_captured", a.pending1.id, 403],
    ["order_captured", a.pending0.id, 200], ["order_missing", a.pending0.id, 403]] as const) {
    const response = await lookup(orderId, actor);
    t.diagnostic(`GET /api/payments/status/${orderId} actor=${actor ?? "none"} -> ${response.status}`);
    assert.equal(response.status, expected);
    if (expected === 200) assert.deepEqual(await response.json(), { status: "paid" });
  }
});

const renewalPath = "/api/payments/renewal";
const msPerDay = 24 * 60 * 60 * 1000;
function paymentRequest(path: string, token?: string, body?: unknown) {
  return fetch(runtime.base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("signup quote uses the department annual plan and rejects ambiguity at that scope", async (t) => {
  const path = "/api/payments/quote";
  const user = a.pending1;
  const paymentToken = jwt.sign({ id: user.id, scope: "payment" }, process.env.JWT_SECRET!);
  for (const [actor, token, expected] of [["anonymous", undefined, 401], ["resident session", a.student1.token, 401],
    ["pending applicant", paymentToken, 200]] as const) {
    const response = await paymentRequest(path, token);
    t.diagnostic(`GET ${path} actor=${actor} -> ${response.status}`);
    assert.equal(response.status, expected);
  }
  assert.equal((await paymentRequest("/api/payments/create-order", paymentToken, {})).status, 400);
  const globalQuote = await paymentRequest(path, paymentToken);
  assert.equal(globalQuote.status, 200);
  assert.deepEqual((await globalQuote.json()).options, [
    { years: 1, amountPaise: 99900, perYearPaise: 99900 },
    { years: 2, amountPaise: 159800, perYearPaise: 79900 },
    { years: 3, amountPaise: 179700, perYearPaise: 59900 },
  ]);
  let fallbackPlan: { id: number } | undefined;
  let fallbackApplicant: { id: number } | undefined;
  let fallbackOrderId: string | undefined;
  try {
    for (const code of ["pg-term-1y", "pg-term-2y", "pg-term-3y"]) await db.update(subscriptionPlansTable).set({ active: false }).where(eq(subscriptionPlansTable.code, code));
    [fallbackPlan] = await db.insert(subscriptionPlansTable).values({ code: "test-global-fallback", name: "Fallback plan", amountPaise: 64000,
    durationMonths: 12, active: true, departmentId: null }).returning({ id: subscriptionPlansTable.id });
    const fallbackQuote = await paymentRequest(path, paymentToken);
    assert.equal(fallbackQuote.status, 200);
    assert.deepEqual((await fallbackQuote.json()).options, [
    { years: 1, amountPaise: 64000, perYearPaise: 64000 },
    { years: 2, amountPaise: 128000, perYearPaise: 64000 },
    { years: 3, amountPaise: 192000, perYearPaise: 64000 },
    ]);
    [fallbackApplicant] = await db.insert(usersTable).values({ fullName: "Fallback applicant", email: "fallback-applicant@example.test",
    passwordHash: "test-only", role: "student", status: "pending", departmentId: user.departmentId }).returning({ id: usersTable.id });
    const fallbackToken = jwt.sign({ id: fallbackApplicant.id, scope: "payment" }, process.env.JWT_SECRET!);
  const fallbackOrder = await paymentRequest("/api/payments/create-order", fallbackToken, { years: 2 });
    assert.equal(fallbackOrder.status, 200);
    const fallbackOrderBody = await fallbackOrder.json();
    fallbackOrderId = fallbackOrderBody.orderId;
  assert.equal(gatewayOrders.at(-1)!.amount, 128000);
  const fallbackPayment = await paymentRow(fallbackOrderBody.orderId);
  assert.equal(fallbackPayment!.amountPaise, 128000);
    assert.equal(fallbackPayment!.planId, fallbackPlan.id);
  } finally {
    if (fallbackOrderId) await db.delete(paymentsTable).where(eq(paymentsTable.razorpayOrderId, fallbackOrderId));
    if (fallbackApplicant) await db.delete(paymentsTable).where(eq(paymentsTable.userId, fallbackApplicant.id));
    if (fallbackApplicant) await db.delete(usersTable).where(eq(usersTable.id, fallbackApplicant.id));
    if (fallbackPlan) await db.delete(subscriptionPlansTable).where(eq(subscriptionPlansTable.id, fallbackPlan.id));
    for (const code of ["pg-term-1y", "pg-term-2y", "pg-term-3y"]) await db.update(subscriptionPlansTable).set({ active: true }).where(eq(subscriptionPlansTable.code, code));
  }
  const [ambiguousGlobal] = await db.insert(subscriptionPlansTable).values({ code: "global-ambiguous-24", name: "Ambiguous global term", amountPaise: 159800,
    durationMonths: 24, active: true, departmentId: null }).returning({ id: subscriptionPlansTable.id });
  let ambiguityApplicant: { id: number } | undefined;
  try {
    const globalAmbiguity = await paymentRequest(path, paymentToken);
    assert.equal(globalAmbiguity.status, 500);
    assert.deepEqual(await globalAmbiguity.json(), { message: "No subscription plan is configured" });
    [ambiguityApplicant] = await db.insert(usersTable).values({ fullName: "Ambiguity applicant", email: "ambiguity-applicant@example.test",
      passwordHash: "test-only", role: "student", status: "pending", departmentId: user.departmentId }).returning({ id: usersTable.id });
    const ambiguityToken = jwt.sign({ id: ambiguityApplicant.id, scope: "payment" }, process.env.JWT_SECRET!);
    const ambiguousOrder = await paymentRequest("/api/payments/create-order", ambiguityToken, { years: 2 });
    assert.equal(ambiguousOrder.status, 500);
    assert.deepEqual(await ambiguousOrder.json(), { message: "No subscription plan is configured" });
  } finally {
    if (ambiguityApplicant) await db.delete(paymentsTable).where(eq(paymentsTable.userId, ambiguityApplicant.id));
    if (ambiguityApplicant) await db.delete(usersTable).where(eq(usersTable.id, ambiguityApplicant.id));
    await db.delete(subscriptionPlansTable).where(eq(subscriptionPlansTable.id, ambiguousGlobal.id));
  }
  const activeBeforeNone = (await db.select({ id: subscriptionPlansTable.id }).from(subscriptionPlansTable)
    .where(eq(subscriptionPlansTable.active, true)));
  try {
    await db.update(subscriptionPlansTable).set({ active: false }).where(eq(subscriptionPlansTable.active, true));
    const noActiveQuote = await paymentRequest(path, paymentToken);
    assert.equal(noActiveQuote.status, 500);
    assert.deepEqual(await noActiveQuote.json(), { message: "No subscription plan is configured" });
  } finally {
    for (const plan of activeBeforeNone) await db.update(subscriptionPlansTable).set({ active: true }).where(eq(subscriptionPlansTable.id, plan.id));
  }
  try {
    await db.update(subscriptionPlansTable).set({ currency: "USD" }).where(eq(subscriptionPlansTable.code, "pg-term-2y"));
    const mixedCurrencyQuote = await paymentRequest(path, paymentToken);
    assert.equal(mixedCurrencyQuote.status, 500);
    assert.deepEqual(await mixedCurrencyQuote.json(), { message: "No subscription plan is configured" });
  } finally {
    await db.update(subscriptionPlansTable).set({ currency: "INR" }).where(eq(subscriptionPlansTable.code, "pg-term-2y"));
  }
  const rows = await db.insert(subscriptionPlansTable).values({ code: "scoped-annual", name: "Scoped annual", amountPaise: 72000,
    durationMonths: 12, departmentId: user.departmentId }).returning({ id: subscriptionPlansTable.id });
  const scoped = await paymentRequest(path, paymentToken);
  assert.equal(scoped.status, 200);
  assert.deepEqual((await scoped.json()).options, [72000, 144000, 216000].map((amountPaise, index) => ({ years: index + 1, amountPaise, perYearPaise: 72000 })));
  rows.push(...await db.insert(subscriptionPlansTable).values({ code: "scoped-ambiguous", name: "Ambiguous annual", amountPaise: 71000,
    durationMonths: 12, departmentId: user.departmentId }).returning({ id: subscriptionPlansTable.id }));
  const ambiguity = await paymentRequest(path, paymentToken);
  assert.equal(ambiguity.status, 500);
  assert.deepEqual(await ambiguity.json(), { message: "No subscription plan is configured" });
  for (const row of rows) await db.delete(subscriptionPlansTable).where(eq(subscriptionPlansTable.id, row.id));
  const paidToken = jwt.sign({ id: a.pending0.id, scope: "payment" }, process.env.JWT_SECRET!);
  assert.deepEqual(await (await paymentRequest("/api/payments/create-order", paidToken, { years: 1 })).json(),
    { message: "A completed payment already exists for this account" });
});

test("renewal quote and order are self-scoped, and create enforces the 30-day window", async (t) => {
  const student = a.student1;
  const impersonation = jwt.sign({ id: student.id, impersonatedBy: a.hod1.id }, process.env.JWT_SECRET!);
  const absent = jwt.sign({ id: 999999999 }, process.env.JWT_SECRET!);
  await db.update(usersTable).set({ accessExpiresAt: new Date(Date.now() + 31 * msPerDay) }).where(eq(usersTable.id, student.id));
  assert.equal((await paymentRequest(`${renewalPath}/create-order`, student.token, { years: 1 })).status, 409);
  assert.equal((await paymentRequest(`${renewalPath}/create-order`, a.student2.token, { years: 1 })).status, 403);
  const expiry = new Date(Date.now() + 10 * msPerDay);
  await db.update(usersTable).set({ accessExpiresAt: expiry }).where(eq(usersTable.id, student.id));
  await insertPayment("order_historical_signup", student.id, 140000, "paid");

  let orderId = "";
  for (const [method, route, body] of [["GET", "/quote", undefined], ["POST", "/create-order", { years: 2 }]] as const) {
    for (const [actor, token, expected] of [["anonymous", undefined, 401], ["staff", a.hod1.token, 403],
      ["impersonated", impersonation, 403], ["deleted account", absent, 401], ["resident", student.token, 200]] as const) {
      const response = await paymentRequest(renewalPath + route, token, body);
      t.diagnostic(`${method} ${renewalPath + route} actor=${actor} -> ${response.status}`);
      assert.equal(response.status, expected);
      if (expected !== 200) continue;
      const value = await response.json();
      if (method === "GET") {
        assert.equal(value.accessExpiresAt, expiry.toISOString());
        assert.deepEqual(value.options, [{ years: 1, amountPaise: 99900, perYearPaise: 99900 }, { years: 2, amountPaise: 159800, perYearPaise: 79900 }, { years: 3, amountPaise: 179700, perYearPaise: 59900 }]);
      } else {
        orderId = value.orderId;
        assert.equal(value.amountPaise, 159800);
      }
    }
  }
  const paymentId = "pay_renewal_early";
  gatewayPayments.set(paymentId, { order_id: orderId, amount: 159800, currency: "INR", status: "captured" });
  const emailStart = sentEmails.length;
  for (const [actor, token, id, expected] of [["anonymous", undefined, orderId, 401], ["other resident", a.student2.token, orderId, 403],
    ["resident", student.token, "missing-renewal-order", 403], ["resident", student.token, orderId, 200]] as const) {
    const signature = crypto.createHmac("sha256", razorpayTestSecret).update(`${id}|${paymentId}`).digest("hex");
    const verified = await paymentRequest(`${renewalPath}/verify`, token, {
      razorpay_order_id: id, razorpay_payment_id: paymentId, razorpay_signature: signature,
    });
    t.diagnostic(`POST ${renewalPath}/verify order=${id} actor=${actor} -> ${verified.status}`);
    assert.equal(verified.status, expected);
    const status = await paymentRequest(`${renewalPath}/status/${id}`, token);
    t.diagnostic(`GET ${renewalPath}/status/${id} actor=${actor} -> ${status.status}`);
    assert.equal(status.status, expected);
  }
  const finalized = (await paymentRow(orderId))!;
  assert.equal(finalized.purpose, "renewal");
  assert.equal(finalized.periodStart!.toISOString(), expiry.toISOString());
  const next = new Date(expiry);
  next.setUTCFullYear(next.getUTCFullYear() + 2);
  if (next.getUTCMonth() !== expiry.getUTCMonth()) next.setUTCDate(0);
  assert.equal(finalized.periodEnd!.toISOString(), next.toISOString());
  const duplicate = capturedBody(orderId, paymentId, 159800);
  assert.equal(await postWebhook(duplicate, sign(duplicate)), 200);
  assert.deepEqual(await paymentRow(orderId), finalized);
  const me = await paymentRequest("/api/auth/me", student.token);
  assert.equal((await me.json()).accessExpiresAt, next.toISOString());
  assert.equal(sentEmails.length, emailStart);
});

test("after expiry a renewal starts at confirmed capture and repeat webhooks preserve the period", async () => {
  const student = a.student2;
  const capturedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db.update(usersTable).set({ accessExpiresAt: new Date(capturedAt.getTime() - msPerDay) }).where(eq(usersTable.id, student.id));
  const response = await paymentRequest(`${renewalPath}/create-order`, student.token, { years: 1 });
  assert.equal(response.status, 200);
  const { orderId } = await response.json();
  const capture = capturedBody(orderId, "pay_renewal_after_expiry", 99900, "INR", capturedAt);
  const emailStart = sentEmails.length;
  assert.equal(await postWebhook(capture, sign(capture)), 200);
  const finalized = (await paymentRow(orderId))!;
  assert.equal(finalized.periodStart!.toISOString(), capturedAt.toISOString());
  assert.equal(finalized.paidAt!.toISOString(), capturedAt.toISOString());
  assert.equal(await postWebhook(capture, sign(capture)), 200);
  assert.deepEqual(await paymentRow(orderId), finalized);
  assert.equal(sentEmails.length, emailStart);
});
