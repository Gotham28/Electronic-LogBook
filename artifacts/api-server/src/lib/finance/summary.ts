// Read-only finance figures from the payments table. payments.userId is usersTable.id
// (AGENTS.md section 4): affiliation is joined through users.departmentId, which is the
// resident's CURRENT department, not the one at the time of sale. Nothing here selects a
// name, an email or any clinical field.
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, max, or, sql, type SQL } from "drizzle-orm";
import { db, paymentsTable, usersTable, departmentsTable, collegesTable, subscriptionPlansTable } from "@workspace/db";
import { allocateRange } from "./allocation.js";
import { istDayNumber } from "./periods.js";

export type Range = { start: Date; end: Date };
type CurrencyTotal = { currency: string; amountPaise: number; count: number };
type Bucket<K> = K & { seats: number; amounts: Array<{ currency: string; amountPaise: number }> };

const captured = () => and(
  inArray(paymentsTable.status, ["paid", "refunded"]),
  isNotNull(paymentsTable.razorpayPaymentId),
  isNotNull(paymentsTable.paidAt),
)!;
const isTestRow = sql<boolean>`coalesce(${departmentsTable.isTest}, false)`;
const notTest = sql`${isTestRow} = false`;

function addCurrency(totals: Map<string, CurrencyTotal>, currency: string, amountPaise: number, rows: number) {
  const total = totals.get(currency) ?? { currency, amountPaise: 0, count: 0 };
  total.amountPaise += amountPaise;
  total.count += rows;
  totals.set(currency, total);
}
const sorted = (totals: Map<string, CurrencyTotal>) => [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency));

function bucketer<K extends object>() {
  const buckets = new Map<string, { fields: K; seats: number; totals: Map<string, CurrencyTotal> }>();
  return {
    add(id: string, fields: K, currency: string, amountPaise: number, rows: number) {
      const bucket = buckets.get(id) ?? { fields, seats: 0, totals: new Map() };
      bucket.seats += rows;
      addCurrency(bucket.totals, currency, amountPaise, rows);
      buckets.set(id, bucket);
    },
    list(): Array<Bucket<K>> {
      return [...buckets.values()].sort((a, b) => b.seats - a.seats).map(({ fields, seats, totals }) => ({
        ...fields, seats, amounts: sorted(totals).map(({ currency, amountPaise }) => ({ currency, amountPaise })),
      }));
    },
  };
}

/** One captured row is one purchased seat. */
async function salesFor(range: Range) {
  const rows = await db.select({
    currency: paymentsTable.currency, purpose: paymentsTable.purpose, years: paymentsTable.years,
    planId: subscriptionPlansTable.id, planName: subscriptionPlansTable.name,
    departmentId: departmentsTable.id, departmentName: departmentsTable.name, collegeName: collegesTable.name,
    isTest: isTestRow,
    rows: count(),
    amountPaise: sql<number>`sum(${paymentsTable.amountPaise})`.mapWith(Number),
  }).from(paymentsTable)
    .innerJoin(usersTable, eq(paymentsTable.userId, usersTable.id))
    .innerJoin(subscriptionPlansTable, eq(paymentsTable.planId, subscriptionPlansTable.id))
    .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
    .leftJoin(collegesTable, eq(departmentsTable.collegeId, collegesTable.id))
    .where(and(captured(), gte(paymentsTable.paidAt, range.start), lt(paymentsTable.paidAt, range.end)))
    .groupBy(paymentsTable.currency, paymentsTable.purpose, paymentsTable.years, subscriptionPlansTable.id,
      subscriptionPlansTable.name, departmentsTable.id, departmentsTable.name, collegesTable.name, departmentsTable.isTest);

  const gross = new Map<string, CurrencyTotal>();
  const test = new Map<string, CurrencyTotal>();
  const purpose = bucketer<{ key: string }>();
  const years = bucketer<{ key: string }>();
  const plans = bucketer<{ planId: number; name: string }>();
  const affiliations = bucketer<{ departmentId: number | null; departmentName: string | null; collegeName: string | null }>();
  let seats = 0;
  let testCount = 0;
  for (const row of rows) {
    if (row.isTest) {
      testCount += row.rows;
      addCurrency(test, row.currency, row.amountPaise, row.rows);
      continue;
    }
    seats += row.rows;
    addCurrency(gross, row.currency, row.amountPaise, row.rows);
    const add = <K extends object>(target: ReturnType<typeof bucketer<K>>, id: string, fields: K) =>
      target.add(id, fields, row.currency, row.amountPaise, row.rows);
    add(purpose, row.purpose, { key: row.purpose });
    add(years, String(row.years), { key: String(row.years) });
    add(plans, String(row.planId), { planId: row.planId, name: row.planName });
    add(affiliations, String(row.departmentId), { departmentId: row.departmentId, departmentName: row.departmentName, collegeName: row.collegeName });
  }
  return {
    gross: { inrPaise: gross.get("INR")?.amountPaise ?? 0, byCurrency: sorted(gross) },
    seats,
    mix: { purpose: purpose.list(), years: years.list(), plans: plans.list(), affiliations: affiliations.list() },
    testExcluded: { count: testCount, byCurrency: sorted(test) },
  };
}

/** Rows marked refunded. The table stores no refunded amount, so none is reported. */
async function refundsFor(range: Range) {
  const marked = or(eq(paymentsTable.status, "refunded"), isNotNull(paymentsTable.refundStatus));
  const countWhere = async (when: SQL) => (await db.select({ rows: count() }).from(paymentsTable)
    .innerJoin(usersTable, eq(paymentsTable.userId, usersTable.id))
    .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
    .where(and(marked, notTest, when)))[0].rows;
  return {
    count: await countWhere(and(gte(paymentsTable.refundedAt, range.start), lt(paymentsTable.refundedAt, range.end))!),
    amountPaise: null,
    amountLabel: "not recorded",
    undatedCount: await countWhere(isNull(paymentsTable.refundedAt)),
  };
}

/** Straight-line entitlement coverage. All captured terms are read; each is floored on its own. */
async function coverageFor(range: Range) {
  const rows = await db.select({
    currency: paymentsTable.currency, amountPaise: paymentsTable.amountPaise,
    periodStart: paymentsTable.periodStart, periodEnd: paymentsTable.periodEnd,
  }).from(paymentsTable)
    .innerJoin(usersTable, eq(paymentsTable.userId, usersTable.id))
    .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
    .where(and(captured(), notTest));
  const totals = new Map<string, CurrencyTotal>();
  let missingDatesCount = 0;
  for (const row of rows) {
    if (!row.periodStart || !row.periodEnd) { missingDatesCount++; continue; }
    const amount = allocateRange(row.amountPaise, row.periodStart, row.periodEnd, range.start, range.end);
    if (amount > 0) addCurrency(totals, row.currency, amount, 1);
  }
  return { inrPaise: totals.get("INR")?.amountPaise ?? 0, byCurrency: sorted(totals), missingDatesCount };
}

/** Local order rows by creation date. These are not gateway payment attempts. */
async function localOrdersFor(range: Range) {
  const rows = await db.select({ status: paymentsTable.status, rows: count() }).from(paymentsTable)
    .innerJoin(usersTable, eq(paymentsTable.userId, usersTable.id))
    .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
    .where(and(inArray(paymentsTable.status, ["created", "failed"]), notTest,
      gte(paymentsTable.createdAt, range.start), lt(paymentsTable.createdAt, range.end)))
    .groupBy(paymentsTable.status);
  const of = (status: string) => rows.find((row) => row.status === status)?.rows ?? 0;
  return { createdCount: of("created"), failedCount: of("failed"), label: "local order rows, not gateway attempts" };
}

async function metricsFor(range: Range) {
  return {
    ...await salesFor(range),
    refunds: await refundsFor(range),
    coverage: await coverageFor(range),
    localOrders: await localOrdersFor(range),
  };
}

function change(current: number, previous: number) {
  return { absolute: current - previous, pct: previous === 0 ? null : Math.round((current - previous) / previous * 1000) / 10 };
}

const NOT_CONNECTED: Array<[string, string, string]> = [
  ["razorpay_api", "Razorpay payments and refunds API", "Arrives in Task 2"],
  ["razorpay_settlements", "Razorpay settlements and fees", "Arrives in Task 2"],
  ["bank", "Bank statement", "Arrives in Task 6"],
  ["neon_billing", "Neon billing", "Arrives in Task 5"],
  ["render_billing", "Render billing", "Arrives in Task 5"],
  ["cloudflare_r2", "Cloudflare R2", "Arrives in Task 5"],
  ["openai_costs", "OpenAI costs", "Arrives in Task 5"],
  ["resend", "Resend", "Arrives in Task 5"],
];

/**
 * `asOf` bounds the coverage comparison only: while a period is open, headline coverage is
 * for the whole selected period but its change is measured over the elapsed whole days.
 * Until one whole day has elapsed (including a period that has not started) there is nothing
 * to compare, so that change is null.
 */
export async function getFinanceSummary(range: Range, compareRange: Range, asOf: Date) {
  const current = await metricsFor(range);
  const previous = await metricsFor(compareRange);
  const open = asOf >= range.start && asOf < range.end;
  const noWholeDay = asOf < range.start || (open && istDayNumber(asOf) === istDayNumber(range.start));
  const coverageToDate = open
    ? (await coverageFor({ start: range.start, end: asOf })).inrPaise
    : current.coverage.inrPaise;
  const [latest] = await db.select({ updatedAt: max(paymentsTable.updatedAt) }).from(paymentsTable);
  const dataThrough = latest?.updatedAt?.toISOString() ?? null;
  return {
    current,
    previous,
    delta: {
      grossInrPaise: change(current.gross.inrPaise, previous.gross.inrPaise),
      seats: change(current.seats, previous.seats),
      coverageInrPaise: noWholeDay ? null : change(coverageToDate, previous.coverage.inrPaise),
    },
    dataThrough,
    sources: [
      { id: "elogbook_payments", name: "E-Logbook payments table", status: "connected" as const, note: "Local order and capture rows", dataThrough },
      ...NOT_CONNECTED.map(([id, name, note]) => ({ id, name, status: "not_connected" as const, note, dataThrough: null })),
    ],
  };
}

const paymentColumns = {
  id: paymentsTable.id, razorpayOrderId: paymentsTable.razorpayOrderId, razorpayPaymentId: paymentsTable.razorpayPaymentId,
  amountPaise: paymentsTable.amountPaise, currency: paymentsTable.currency, status: paymentsTable.status,
  refundStatus: paymentsTable.refundStatus, purpose: paymentsTable.purpose, years: paymentsTable.years,
  planName: subscriptionPlansTable.name, paidAt: paymentsTable.paidAt, periodStart: paymentsTable.periodStart,
  periodEnd: paymentsTable.periodEnd, userId: paymentsTable.userId, collegeName: collegesTable.name,
  departmentName: departmentsTable.name, isTest: isTestRow,
};

const paymentRows = () => db.select(paymentColumns).from(paymentsTable)
  .innerJoin(usersTable, eq(paymentsTable.userId, usersTable.id))
  .innerJoin(subscriptionPlansTable, eq(paymentsTable.planId, subscriptionPlansTable.id))
  .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
  .leftJoin(collegesTable, eq(departmentsTable.collegeId, collegesTable.id));

/** Newest first. A row is dated by capture, or by creation if it was never captured. */
export async function listPayments(range: Range, include: "live" | "test" | "all", limit: number, cursor?: number) {
  const inRange = or(
    and(gte(paymentsTable.paidAt, range.start), lt(paymentsTable.paidAt, range.end)),
    and(isNull(paymentsTable.paidAt), gte(paymentsTable.createdAt, range.start), lt(paymentsTable.createdAt, range.end)),
  );
  const rows = await paymentRows()
    .where(and(inRange,
      include === "all" ? undefined : sql`${isTestRow} = ${include === "test"}`,
      cursor === undefined ? undefined : lt(paymentsTable.id, cursor)))
    .orderBy(desc(paymentsTable.id))
    .limit(limit + 1);
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items[items.length - 1].id : null };
}

export async function findPayment(paymentId: number) {
  const [row] = await paymentRows().where(eq(paymentsTable.id, paymentId)).limit(1);
  return row;
}
