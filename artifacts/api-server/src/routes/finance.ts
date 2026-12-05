// Platform finance, read-only. Admin accounts only, and never from an impersonated session.
// Logs carry ids and status codes only (AGENTS.md section 8).
import { Router, type IRouter, type RequestHandler, type Request, type Response } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { PERIOD_KINDS, PeriodError, equalElapsedPrevious, istDate, resolvePeriod, type Period } from "../lib/finance/periods.js";
import { ALLOCATION_METHOD, monthlySchedule } from "../lib/finance/allocation.js";
import { findPayment, getFinanceSummary, listPayments } from "../lib/finance/summary.js";

const refuseImpersonation: RequestHandler = (req, res, next) => {
  if (req.tokenClaims?.impersonatedBy !== undefined) {
    res.status(403).json({ message: "Finance is not available in an impersonated session" });
    return;
  }
  next();
};

const router: IRouter = Router();
router.use(requireAuth, requireRole(["admin"]), refuseImpersonation);

const MAX_ID = 2_147_483_647; // payments.id is a 4-byte serial
const idParam = z.coerce.number().int().positive().max(MAX_ID);
const periodQuery = z.object({
  period: z.enum(PERIOD_KINDS).default("month"),
  from: z.string().optional(),
  to: z.string().optional(),
});
const listQuery = periodQuery.extend({
  include: z.enum(["test", "all"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: idParam.optional(),
});

/** Parses the query and its period, or answers 400 and returns undefined. */
function parseQuery<T extends z.infer<typeof periodQuery>>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>, req: Request, res: Response, now: Date,
): { query: T; period: Period } | undefined {
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: "Invalid query parameters" });
    return undefined;
  }
  try {
    return { query: parsed.data, period: resolvePeriod(parsed.data.period, now, parsed.data) };
  } catch (error) {
    if (!(error instanceof PeriodError)) throw error;
    res.status(400).json({ message: error.message });
    return undefined;
  }
}

router.get("/summary", async (req, res) => {
  const now = new Date();
  const parsed = parseQuery(periodQuery, req, res, now);
  if (!parsed) return;
  const { period } = parsed;
  const previous = equalElapsedPrevious(period, now);
  const open = now >= period.start && now < period.end;
  const summary = await getFinanceSummary(period, previous, now);
  res.json({
    period: { kind: period.kind, label: period.label, start: period.start.toISOString(), end: period.end.toISOString(), open },
    comparison: {
      start: previous.start.toISOString(), end: previous.end.toISOString(), clamped: previous.clamped,
      // A period that has not started has a previous window that is itself still running or ahead.
      basis: open ? "equal_elapsed" : now < period.start ? "unfinished_previous" : "full_previous",
      // An empty window (the first instant of a period) still names its start date.
      label: [istDate(previous.start), istDate(new Date(Math.max(previous.start.getTime(), previous.end.getTime() - 1)))]
        .filter((value, index, all) => all.indexOf(value) === index).join(" to "),
    },
    ...summary,
  });
});

router.get("/payments", async (req, res) => {
  const parsed = parseQuery(listQuery, req, res, new Date());
  if (!parsed) return;
  const { query, period } = parsed;
  res.json(await listPayments(period, query.include ?? "live", query.limit, query.cursor));
});

router.get("/payments/:paymentId", async (req, res) => {
  const id = idParam.safeParse(req.params.paymentId);
  if (!id.success) {
    res.status(400).json({ message: "Invalid payment id" });
    return;
  }
  const payment = await findPayment(id.data);
  if (!payment) {
    req.log.info({ paymentId: id.data, status: 404 }, "Finance payment not found");
    res.status(404).json({ message: "Payment not found" });
    return;
  }
  const captured = (payment.status === "paid" || payment.status === "refunded") && payment.razorpayPaymentId && payment.paidAt;
  const schedule = captured && payment.periodStart && payment.periodEnd
    ? monthlySchedule(payment.amountPaise, payment.periodStart, payment.periodEnd)
    : null;
  res.json({ payment, monthlySchedule: schedule, allocationMethod: ALLOCATION_METHOD });
});

export default router;
