import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { setup, request, accounts as a, departmentIds, type Account } from "./support.js";
import { engine, db, paymentsTable, subscriptionPlansTable, usersTable, departmentsTable } from "./database.js";
import { eq } from "drizzle-orm";
import { equalElapsedPrevious, istDate, resolvePeriod, PeriodError } from "../src/lib/finance/periods.js";
import { allocateRange, allocatedThrough, monthlySchedule, termDays } from "../src/lib/finance/allocation.js";

// Synthetic payments only, against PGlite. No gateway or real database is involved.
let runtime: Awaited<ReturnType<typeof setup>>;
let admin: Account;
let impersonated: Account;
const ids: Record<string, number> = {};

const ist = (value: string) => new Date(value + "+05:30");
const termStart = new Date("2026-03-10T06:00:00Z");
const termEnd = new Date("2029-03-10T06:00:00Z");
const renewalStart = new Date("2026-03-12T06:00:00Z");
const renewalEnd = new Date("2027-03-12T06:00:00Z");
const lastUpdated = new Date("2026-03-25T08:30:00Z");

before(async () => {
  runtime = await setup();
  const [user] = await db.insert(usersTable).values({ fullName: "Finance Test Admin", email: "finance-admin@example.test",
    role: "admin", status: "approved" }).returning();
  const sign = (claims: object) => jwt.sign({ id: user.id, sessionVersion: 0, ...claims }, process.env.JWT_SECRET!, { expiresIn: "1h" });
  admin = { id: user.id, role: "admin", email: user.email, departmentId: 0, token: sign({}) };
  impersonated = { ...admin, token: sign({ impersonatedBy: user.id, impersonatorSessionVersion: 0 }) };

  await db.update(departmentsTable).set({ isTest: true }).where(eq(departmentsTable.id, departmentIds[2]));
  const [plan] = await db.insert(subscriptionPlansTable).values({
    code: "finance-test-plan", name: "Finance Test Plan", amountPaise: 150000, currency: "INR", durationMonths: 36,
  }).returning();

  const add = async (key: string, values: Omit<typeof paymentsTable.$inferInsert, "planId" | "razorpayOrderId" | "updatedAt">) => {
    const [row] = await db.insert(paymentsTable).values({ planId: plan.id, razorpayOrderId: `order_finance_${key}`,
      updatedAt: new Date("2026-03-01T00:00:00Z"), ...values }).returning();
    ids[key] = row.id;
  };
  const paid = (key: string, at: Date) => ({ status: "paid" as const, razorpayPaymentId: `pay_finance_${key}`, paidAt: at, createdAt: at });

  await add("signup", { userId: a.student0.id, amountPaise: 150000, currency: "INR", years: 3, purpose: "signup",
    ...paid("signup", termStart), periodStart: termStart, periodEnd: termEnd });
  await add("renewal", { userId: a.student1.id, amountPaise: 60000, currency: "INR", years: 1, purpose: "renewal",
    ...paid("renewal", renewalStart), periodStart: renewalStart, periodEnd: renewalEnd });
  await add("failed", { userId: a.student20.id, amountPaise: 99900, currency: "INR", status: "failed", createdAt: ist("2026-03-05T10:00:00") });
  await add("created", { userId: a.student21.id, amountPaise: 99900, currency: "INR", status: "created", createdAt: ist("2026-03-06T10:00:00") });
  await add("test", { userId: a.student2.id, amountPaise: 77700, currency: "INR", ...paid("test", ist("2026-03-11T10:00:00")),
    periodStart: ist("2026-03-11T10:00:00"), periodEnd: ist("2027-03-11T10:00:00") });
  // Captured in February, marked refunded in March, and without term dates.
  await add("refunded", { userId: a.student0.id, amountPaise: 50000, currency: "INR", ...paid("refunded", ist("2026-02-15T10:00:00")),
    status: "refunded", refundStatus: "processed", refundedAt: ist("2026-03-20T10:00:00") });
  // Marked paid without a gateway payment id: not a capture.
  await add("nocapture", { userId: a.student1.id, amountPaise: 88800, currency: "INR", status: "paid",
    paidAt: ist("2026-03-13T10:00:00"), createdAt: ist("2026-03-13T10:00:00") });
  await add("usd", { userId: a.student20.id, amountPaise: 2500, currency: "USD", ...paid("usd", ist("2026-03-14T10:00:00")),
    periodStart: ist("2026-03-14T10:00:00"), periodEnd: ist("2027-03-14T10:00:00") });
  await db.update(paymentsTable).set({ updatedAt: lastUpdated }).where(eq(paymentsTable.id, ids.usd));
});
after(async () => { if (runtime) await new Promise<void>((done) => runtime.server.close(() => done())); await engine.close(); });

const get = (path: string, account?: Account) => request(runtime.base, "/superadmin/finance" + path, account);
const march = "period=custom&from=2026-03-01&to=2026-03-31";

// --- Periods ---

test("period boundaries are Asia/Kolkata midnight", () => {
  const now = new Date("2026-12-05T20:00:00Z"); // 6 December 01:30 IST
  const dates = (kind: Parameters<typeof resolvePeriod>[0]) => {
    const p = resolvePeriod(kind, now);
    return [istDate(p.start), istDate(p.end)];
  };
  assert.equal(resolvePeriod("today", now).start.toISOString(), "2026-12-05T18:30:00.000Z");
  assert.deepEqual(dates("today"), ["2026-12-06", "2026-12-07"]);
  assert.deepEqual(dates("week"), ["2026-11-30", "2026-12-07"]); // Monday to Monday
  assert.deepEqual(dates("month"), ["2026-12-01", "2027-01-01"]);
  assert.deepEqual(dates("last_month"), ["2026-11-01", "2026-12-01"]);
  assert.deepEqual(dates("quarter"), ["2026-10-01", "2027-01-01"]);
  assert.deepEqual(dates("fy"), ["2026-04-01", "2027-04-01"]);
  assert.deepEqual(dates("year"), ["2026-01-01", "2027-01-01"]);
});

test("Indian financial year turns over at 1 April IST", () => {
  const before1April = resolvePeriod("fy", ist("2026-03-31T23:59:59"));
  const on1April = resolvePeriod("fy", ist("2026-04-01T00:00:00"));
  assert.deepEqual([istDate(before1April.start), istDate(before1April.end)], ["2025-04-01", "2026-04-01"]);
  assert.deepEqual([istDate(on1April.start), istDate(on1April.end)], ["2026-04-01", "2027-04-01"]);
  const previous = equalElapsedPrevious(on1April, ist("2026-04-01T00:00:00"));
  assert.equal(istDate(previous.start), "2025-04-01");
  assert.equal(previous.end.getTime(), previous.start.getTime());
  assert.equal(previous.clamped, false);
});

for (const [year, februaryEnd] of [[2026, "2026-03-01"], [2028, "2028-03-01"]] as const) {
  test(`31 March ${year} compares against all of February and says it was clamped`, () => {
    const now = ist(`${year}-03-31T12:00:00`);
    const previous = equalElapsedPrevious(resolvePeriod("month", now), now);
    assert.equal(previous.start.toISOString(), ist(`${year}-02-01T00:00:00`).toISOString());
    assert.equal(previous.end.toISOString(), ist(`${februaryEnd}T00:00:00`).toISOString());
    assert.equal(previous.clamped, true);
  });
}

test("1st of the month compares the same elapsed hours of the previous month", () => {
  const now = ist("2026-12-01T09:00:00");
  const previous = equalElapsedPrevious(resolvePeriod("month", now), now);
  assert.equal(previous.start.toISOString(), ist("2026-11-01T00:00:00").toISOString());
  assert.equal(previous.end.toISOString(), ist("2026-11-01T09:00:00").toISOString());
  assert.equal(previous.clamped, false);
});

test("a finished period compares with the whole previous one; custom uses an equal window", () => {
  const now = ist("2026-12-05T12:00:00");
  const last = equalElapsedPrevious(resolvePeriod("last_month", now), now);
  assert.deepEqual([istDate(last.start), istDate(last.end)], ["2026-10-01", "2026-11-01"]);
  const custom = equalElapsedPrevious(resolvePeriod("custom", now, { from: "2026-03-01", to: "2026-03-31" }), now);
  assert.deepEqual([istDate(custom.start), istDate(custom.end)], ["2026-01-29", "2026-03-01"]);
  const open = equalElapsedPrevious(resolvePeriod("custom", now, { from: "2026-12-01", to: "2026-12-10" }), now);
  assert.equal(open.start.toISOString(), ist("2026-11-21T00:00:00").toISOString());
  assert.equal(open.end.toISOString(), ist("2026-11-25T12:00:00").toISOString());
});

test("custom periods are validated", () => {
  const now = new Date();
  assert.doesNotThrow(() => resolvePeriod("custom", now, { from: "2023-01-01", to: "2025-12-31" }));
  for (const custom of [{ from: "2023-01-01", to: "2026-01-01" }, { from: "2026-02-02", to: "2026-02-01" },
    { from: "2026-02-30", to: "2026-03-01" }, { from: "2026-02-01" }]) {
    assert.throws(() => resolvePeriod("custom", now, custom), PeriodError);
  }
});

// --- Allocation ---

test("a 3-year 150000 paise term allocates exactly, by day and by month", () => {
  const total = termDays(termStart, termEnd);
  assert.equal(total, 1096);
  // Each calendar day taken on its own: 150000 / 1096 is 136.86 paise.
  const termDay = (offset: number) => new Date(ist("2026-03-10T00:00:00").getTime() + offset * 86_400_000);
  const days = Array.from({ length: total }, (_, i) => allocateRange(150000, termStart, termEnd, termDay(i), termDay(i + 1)));
  assert.ok(days.every((paise) => paise === 136 || paise === 137));
  assert.equal(days[0], 136);
  assert.equal(days.at(-1), 137);
  assert.equal(days.reduce((sum, paise) => sum + paise, 0), 150000);
  assert.equal(allocatedThrough(150000, total, total + 5), 150000);
  assert.equal(allocateRange(150000, termStart, termEnd, termDay(-30), termDay(0)), 0);
  assert.equal(allocateRange(150000, termStart, termEnd, termDay(total), termDay(total + 30)), 0);

  const schedule = monthlySchedule(150000, termStart, termEnd);
  assert.equal(schedule.reduce((sum, row) => sum + row.amountPaise, 0), 150000);
  assert.equal(schedule.reduce((sum, row) => sum + row.days, 0), total);
  assert.equal(schedule[0].month, "2026-03");
  assert.equal(schedule.at(-1)!.month, "2029-03");

  // April 2026 is term days 22..52.
  const april = Math.floor(150000 * 52 / 1096) - Math.floor(150000 * 22 / 1096);
  assert.equal(allocateRange(150000, termStart, termEnd, ist("2026-04-01T00:00:00"), ist("2026-05-01T00:00:00")), april);
  assert.equal(schedule.find((row) => row.month === "2026-04")!.amountPaise, april);
});

test("a term shorter than one IST day counts as one day", () => {
  assert.equal(termDays(termStart, termStart), 1);
  assert.deepEqual(monthlySchedule(100, termStart, termStart), [{ month: "2026-03", days: 1, amountPaise: 100 }]);
});

// --- Authorization ---

test("every finance route is admin-only and refuses impersonated sessions", async () => {
  for (const path of ["/summary", "/payments", `/payments/${ids.signup}`]) {
    assert.equal((await get(path)).status, 401, path);
    for (const who of [a.student0, a.faculty0, a.hod0]) assert.equal((await get(path, who)).status, 403, `${path} ${who.role}`);
    const refused = await get(path, impersonated);
    assert.equal(refused.status, 403, path);
    assert.deepEqual(refused.body, { message: "Finance is not available in an impersonated session" });
    assert.equal((await get(path, admin)).status, 200, path);
  }
  assert.equal((await get("/payments/999999", admin)).status, 404);
});

test("bad input is a 400", async () => {
  for (const path of ["/summary?period=forever", "/summary?period=custom", "/summary?period=custom&from=2026-03-02&to=2026-03-01",
    "/summary?period=custom&from=2020-01-01&to=2026-01-01", "/summary?period=month&period=year",
    "/payments?period=nope", "/payments?include=everything", "/payments?limit=201", "/payments?cursor=-1",
    "/payments/abc", "/payments/0", "/payments/99999999999"]) {
    assert.equal((await get(path, admin)).status, 400, path);
  }
});

// --- Money rules ---

test("one captured 1500 rupee payment is counted once, as one seat", async () => {
  const { status, body } = await get("/summary?period=custom&from=2026-03-10&to=2026-03-10", admin);
  assert.equal(status, 200);
  assert.equal(body.current.gross.inrPaise, 150000);
  assert.equal(body.current.seats, 1);
});

test("summary excludes created, failed, uncaptured and test rows and keeps currencies apart", async () => {
  const { body } = await get(`/summary?${march}`, admin);
  const current = body.current;
  assert.equal(current.gross.inrPaise, 210000);
  assert.deepEqual(current.gross.byCurrency, [{ currency: "INR", amountPaise: 210000, count: 2 }, { currency: "USD", amountPaise: 2500, count: 1 }]);
  assert.equal(current.seats, 3);
  assert.deepEqual(current.testExcluded, { count: 1, byCurrency: [{ currency: "INR", amountPaise: 77700, count: 1 }] });
  assert.deepEqual(current.refunds, { count: 1, amountPaise: null, amountLabel: "not recorded", undatedCount: 0 });
  assert.equal(current.localOrders.createdCount, 1);
  assert.equal(current.localOrders.failedCount, 1);
  assert.equal(current.localOrders.label, "local order rows, not gateway attempts");
  assert.equal(current.coverage.missingDatesCount, 1);

  const seats = (rows: Array<{ key: string; seats: number }>) => Object.fromEntries(rows.map((row) => [row.key, row.seats]));
  assert.deepEqual(seats(current.mix.purpose), { signup: 2, renewal: 1 });
  assert.deepEqual(seats(current.mix.years), { "1": 2, "3": 1 });
  assert.deepEqual(current.mix.plans.map((row: any) => [row.name, row.seats]), [["Finance Test Plan", 3]]);
  assert.deepEqual(current.mix.affiliations.map((row: any) => [row.departmentId, row.departmentName, row.seats, row.amounts]), [
    [departmentIds[0], "Pediatrics", 2, [{ currency: "INR", amountPaise: 150000 }, { currency: "USD", amountPaise: 2500 }]],
    [departmentIds[1], "Dermatology", 1, [{ currency: "INR", amountPaise: 60000 }]],
  ]);
  assert.ok(current.mix.affiliations.every((row: any) => row.collegeName === "Government Medical College Kannur"));

  // The previous window (29 January to 1 March) holds only the payment later marked refunded.
  assert.equal(body.previous.gross.inrPaise, 50000);
  assert.deepEqual(body.delta.grossInrPaise, { absolute: 160000, pct: 320 });
  assert.equal(body.comparison.basis, "full_previous");
  assert.equal(body.dataThrough, lastUpdated.toISOString());
  const connected = body.sources.filter((source: any) => source.status === "connected").map((source: any) => source.id);
  assert.deepEqual(connected, ["elogbook_payments"]);
  assert.equal(body.sources.filter((source: any) => source.status === "not_connected").length, 8);
});

test("percentage change is null when the previous window is zero", async () => {
  const { body } = await get("/summary?period=custom&from=2026-02-15&to=2026-02-15", admin);
  assert.deepEqual(body.delta.grossInrPaise, { absolute: 50000, pct: null });
});

test("coverage for a full month follows the day formula", async () => {
  const { body } = await get("/summary?period=custom&from=2026-04-01&to=2026-04-30", admin);
  const share = (amount: number, total: number, from: number, to: number) => Math.floor(amount * to / total) - Math.floor(amount * from / total);
  // signup: term days 22..52 of 1096. renewal: term days 20..50 of 365.
  assert.equal(body.current.coverage.inrPaise, share(150000, 1096, 22, 52) + share(60000, 365, 20, 50));
  assert.equal(body.current.gross.inrPaise, 0);
});

test("payments list exposes no name or email, filters test rows and pages by id", async () => {
  const keys = ["amountPaise", "collegeName", "currency", "departmentName", "id", "isTest", "paidAt", "periodEnd", "periodStart",
    "planName", "purpose", "razorpayOrderId", "razorpayPaymentId", "refundStatus", "status", "userId", "years"];
  const live = await get(`/payments?${march}`, admin);
  assert.deepEqual(live.body.items.map((row: any) => row.id), [ids.usd, ids.nocapture, ids.created, ids.failed, ids.renewal, ids.signup]);
  const all = await get(`/payments?${march}&include=all`, admin);
  assert.equal(all.body.items.length, 7);
  const onlyTest = await get(`/payments?${march}&include=test`, admin);
  assert.deepEqual(onlyTest.body.items.map((row: any) => [row.id, row.isTest]), [[ids.test, true]]);
  for (const row of all.body.items) {
    assert.deepEqual(Object.keys(row).sort(), keys);
    assert.ok(!("email" in row) && !("fullName" in row));
  }
  assert.ok(!JSON.stringify(all.body).includes("@example.test"));

  const first = await get(`/payments?${march}&limit=4`, admin);
  assert.deepEqual(first.body.items.map((row: any) => row.id), [ids.usd, ids.nocapture, ids.created, ids.failed]);
  assert.equal(first.body.nextCursor, ids.failed);
  const rest = await get(`/payments?${march}&limit=4&cursor=${first.body.nextCursor}`, admin);
  assert.deepEqual(rest.body.items.map((row: any) => row.id), [ids.renewal, ids.signup]);
  assert.equal(rest.body.nextCursor, null);
});

test("payment detail returns an exact monthly schedule, or none for an uncaptured row", async () => {
  const detail = await get(`/payments/${ids.signup}`, admin);
  assert.equal(detail.body.payment.userId, a.student0.id);
  assert.equal(detail.body.monthlySchedule.reduce((sum: number, row: any) => sum + row.amountPaise, 0), 150000);
  assert.match(detail.body.allocationMethod, /cumulative floor/);
  assert.ok(!("email" in detail.body.payment) && !("fullName" in detail.body.payment));
  assert.equal((await get(`/payments/${ids.failed}`, admin)).body.monthlySchedule, null);
  assert.equal((await get(`/payments/${ids.refunded}`, admin)).body.monthlySchedule, null);
});

// The tests below add rows, so they stay last.

const signupAndRenewal = (from: Date, to: Date) =>
  allocateRange(150000, termStart, termEnd, from, to) + allocateRange(60000, renewalStart, renewalEnd, from, to);

async function addRow(key: string, values: Omit<typeof paymentsTable.$inferInsert, "planId" | "razorpayOrderId" | "updatedAt" | "currency">) {
  const [{ planId }] = await db.select({ planId: paymentsTable.planId }).from(paymentsTable).where(eq(paymentsTable.id, ids.signup));
  const [row] = await db.insert(paymentsTable).values({ planId, currency: "INR", razorpayOrderId: `order_finance_${key}`,
    updatedAt: new Date("2026-03-01T00:00:00Z"), ...values }).returning();
  return row.id;
}

// Every row here has term dates, so only the capture rule decides whether there is a schedule.
test("payment detail gives a schedule only for a captured row, even when term dates exist", async () => {
  const at = ist("2025-07-15T10:00:00");
  const termed = { userId: a.student1.id, amountPaise: 30000, periodStart: at, periodEnd: ist("2025-08-15T10:00:00"), createdAt: at };
  const schedule = async (id: number) => (await get(`/payments/${id}`, admin)).body.monthlySchedule;
  const uncaptured = {
    failed: { status: "failed" as const, razorpayPaymentId: "pay_finance_detail_f", paidAt: at },
    created: { status: "created" as const, razorpayPaymentId: "pay_finance_detail_c", paidAt: at },
    withoutGatewayId: { status: "paid" as const, paidAt: at },
    withoutCaptureTime: { status: "paid" as const, razorpayPaymentId: "pay_finance_detail_n" },
  };
  for (const [key, shape] of Object.entries(uncaptured)) {
    assert.equal(await schedule(await addRow(`detail_${key}`, { ...termed, ...shape })), null, key);
  }
  const refunded = await addRow("detail_refunded", { ...termed, status: "refunded", razorpayPaymentId: "pay_finance_detail_r", paidAt: at });
  assert.equal((await schedule(refunded)).reduce((sum: number, row: any) => sum + row.amountPaise, 0), 30000);
});

test("only paid or refunded rows count, even when a row has a gateway id and a capture time", async () => {
  const at = ist("2026-06-15T10:00:00");
  const termed = { userId: a.student0.id, amountPaise: 40000, periodStart: at, periodEnd: ist("2027-06-15T10:00:00"), createdAt: at };
  await addRow("failed_captured_shape", { ...termed, status: "failed", razorpayPaymentId: "pay_finance_f", paidAt: at });
  await addRow("created_captured_shape", { ...termed, status: "created", razorpayPaymentId: "pay_finance_c", paidAt: at });
  await addRow("paid_without_time", { ...termed, status: "paid", razorpayPaymentId: "pay_finance_n" });
  const { body } = await get("/summary?period=custom&from=2026-06-01&to=2026-06-30", admin);
  assert.equal(body.current.gross.inrPaise, 0);
  assert.equal(body.current.seats, 0);
  assert.equal(body.current.coverage.inrPaise, signupAndRenewal(ist("2026-06-01T00:00:00"), ist("2026-07-01T00:00:00")));
});

test("an open period compares equal elapsed time, with coverage change over whole days", async () => {
  const today = ist(`${istDate(new Date())}T00:00:00`).getTime();
  const day = (offset: number) => new Date(today + offset * 86_400_000);
  // A 21-day window from 10 days ago, so the previous window starts 31 days ago.
  const term = async (key: string, userId: number, amountPaise: number, startDay: number) => {
    const start = day(startDay);
    await addRow(key, { userId, amountPaise, status: "paid", razorpayPaymentId: `pay_finance_${key}`, paidAt: start,
      periodStart: start, periodEnd: day(startDay + 100), createdAt: start });
    return { amountPaise, start, end: day(startDay + 100) };
  };
  const rows = [await term("open_a", a.student0.id, 10000, -5), await term("open_b", a.student1.id, 5000, -3),
    await term("open_previous", a.student0.id, 20000, -29)];
  const coverage = (from: Date, to: Date) => signupAndRenewal(from, to) +
    rows.reduce((sum, row) => sum + allocateRange(row.amountPaise, row.start, row.end, from, to), 0);

  const { body } = await get(`/summary?period=custom&from=${istDate(day(-10))}&to=${istDate(day(10))}`, admin);
  assert.equal(body.period.open, true);
  assert.equal(body.comparison.basis, "equal_elapsed");
  assert.equal(body.comparison.clamped, false);
  assert.equal(body.comparison.start, day(-31).toISOString());
  assert.equal(istDate(new Date(body.comparison.end)), istDate(day(-21)));
  assert.deepEqual(body.delta.grossInrPaise, { absolute: -5000, pct: -25 });
  assert.deepEqual(body.delta.seats, { absolute: 1, pct: 100 });

  const toDate = coverage(day(-10), day(0));
  const before = coverage(day(-31), day(-21));
  assert.notEqual(toDate, before);
  assert.equal(body.current.coverage.inrPaise, coverage(day(-10), day(11)));
  assert.equal(body.previous.coverage.inrPaise, before);
  assert.equal(body.delta.coverageInrPaise.absolute, toDate - before);
});

test("a range that has not started has no coverage change and no full previous period", async () => {
  const day = (offset: number) => istDate(new Date(Date.now() + offset * 86_400_000));
  const { body } = await get(`/summary?period=custom&from=${day(10)}&to=${day(20)}`, admin);
  assert.equal(body.period.open, false);
  assert.equal(body.comparison.basis, "unfinished_previous");
  assert.equal(body.delta.coverageInrPaise, null);
});

test("coverage change is null until a whole day of the period has passed", async () => {
  const { body } = await get("/summary?period=today", admin);
  assert.equal(body.period.open, true);
  assert.equal(body.delta.coverageInrPaise, null);
});
