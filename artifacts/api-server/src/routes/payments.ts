import { Router, type RequestHandler } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { db, paymentsTable, subscriptionPlansTable, usersTable } from "@workspace/db";
import { eq, and, isNull, sql } from "drizzle-orm";
import { requirePaymentToken } from "../middlewares/payment-token.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { finalizePayment } from "../lib/payment-finalize.js";
import { validate } from "../lib/validation.js";
import { logger } from "../lib/logger.js";

const router = Router();
const renewalRouter = Router();
router.use("/renewal", renewalRouter);
renewalRouter.use(requireAuth, requireRole(["student"]), (req, res, next) => {
  if (req.tokenClaims?.impersonatedBy !== undefined) {
    res.status(403).json({ message: "Renewal is unavailable during impersonation" }); return;
  }
  next();
});
router.use(requirePaymentToken);

// Status checks are read-only and can be polled after returning from checkout.
const attempts = new Map<number, { count: number; expires: number }>();
const limitAttempts: RequestHandler = (req, res, next) => {
  const now = Date.now();
  for (const [key, value] of attempts) if (value.expires <= now) attempts.delete(key);
  const key = req.paymentUser?.id ?? req.user!.id;
  const entry = attempts.get(key);
  if ((!entry && attempts.size >= 5000) || (entry && entry.count >= 20)) {
    res.setHeader("Retry-After", "900");
    res.status(429).json({ message: "Too many payment attempts. Try again later." });
    return;
  }
  attempts.set(key, { count: (entry?.count || 0) + 1, expires: entry?.expires || now + 900000 });
  next();
};

function razorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret, authorization: "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64") };
}

const REUSE_WINDOW_MS = 30 * 60 * 1000;
const RENEWAL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const yearsSchema = z.number().int().min(1).max(3);
const noPlan = "No subscription plan is configured";
const wrongOrder = "This payment does not belong to your account";
type PaymentPurpose = "signup" | "renewal";
type PaymentOwner = (req: Parameters<RequestHandler>[0]) => number;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function termPlan(connection: Pick<Transaction, "select">, departmentId: number | null, years: number) {
  const scoped = departmentId === null ? [] : await connection.select().from(subscriptionPlansTable)
    .where(and(eq(subscriptionPlansTable.departmentId, departmentId), eq(subscriptionPlansTable.active, true))).limit(1);
  const scope = scoped.length ? eq(subscriptionPlansTable.departmentId, departmentId!) : isNull(subscriptionPlansTable.departmentId);
  const plans = (months: number) => connection.select().from(subscriptionPlansTable)
    .where(and(scope, eq(subscriptionPlansTable.active, true), eq(subscriptionPlansTable.durationMonths, months))).limit(2);
  const exact = await plans(years * 12);
  if (exact.length > 1) return undefined;
  if (exact.length === 1) return { plan: exact[0], amountPaise: exact[0].amountPaise };
  const annual = await plans(12);
  if (annual.length !== 1) return undefined;
  return { plan: annual[0], amountPaise: annual[0].amountPaise * years };
}

function quote(purpose: PaymentPurpose, owner: PaymentOwner): RequestHandler {
  return async (req, res) => {
    const [user] = await db.select({ departmentId: usersTable.departmentId, accessExpiresAt: usersTable.accessExpiresAt })
      .from(usersTable).where(eq(usersTable.id, owner(req)));
    if (!user) { res.status(401).json({ message: "Account is unavailable" }); return; }
    if (purpose === "renewal" && !user.accessExpiresAt) {
      res.status(403).json({ message: "Your account does not require renewal" }); return;
    }
    const options = await Promise.all([1, 2, 3].map(async (years) => {
      const resolved = await termPlan(db, user.departmentId, years);
      return resolved ? { years, amountPaise: resolved.amountPaise, perYearPaise: Math.floor(resolved.amountPaise / years), currency: resolved.plan.currency } : undefined;
    }));
    if (options.some((option) => !option)) { res.status(500).json({ message: noPlan }); return; }
    if (new Set(options.map((option) => option!.currency)).size !== 1) { res.status(500).json({ message: noPlan }); return; }
    res.set("Cache-Control", "no-store").json({ currency: options[0]!.currency,
      options: options.map((option) => ({ years: option!.years, amountPaise: option!.amountPaise, perYearPaise: option!.perYearPaise })),
      accessExpiresAt: user.accessExpiresAt,
      renewalOpensAt: purpose === "renewal" && user.accessExpiresAt
        ? new Date(user.accessExpiresAt.getTime() - RENEWAL_WINDOW_MS) : null,
    });
  };
}

function createOrder(purpose: PaymentPurpose, owner: PaymentOwner): RequestHandler {
  return async (req, res) => {
    const credentials = razorpayCredentials();
    if (!credentials) { res.status(503).json({ message: "Payments are not configured" }); return; }
    const userId = owner(req);
    const { years } = req.body as { years: number };

    // The lock covers the decision and persistence. A bounded upstream request prevents
    // two tabs from issuing separate payable orders for this user.
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"payment-order:" + userId}))`);
      const [user] = await tx.select({ departmentId: usersTable.departmentId, accessExpiresAt: usersTable.accessExpiresAt,
        status: usersTable.status, role: usersTable.role }).from(usersTable)
        .where(eq(usersTable.id, userId)).for("update");
      if (!user) return { status: 401, message: "Account is unavailable" } as const;
      if (user.role !== "student" || user.status !== (purpose === "signup" ? "pending" : "approved")) {
        return { status: 403, message: "This account cannot start this payment" } as const;
      }

      if (purpose === "signup") {
        const [paid] = await tx.select({ id: paymentsTable.id }).from(paymentsTable)
          .where(and(eq(paymentsTable.userId, userId), eq(paymentsTable.status, "paid"),
            eq(paymentsTable.purpose, "signup"))).limit(1);
        if (paid) return { status: 409, message: "A completed payment already exists for this account" } as const;
      } else {
        if (!user.accessExpiresAt) return { status: 403, message: "Your account does not require renewal" } as const;
        if (user.accessExpiresAt.getTime() - Date.now() > RENEWAL_WINDOW_MS) {
          return { status: 409, message: "Renewal opens 30 days before your subscription expires" } as const;
        }
      }

      const [outstanding] = await tx.select().from(paymentsTable)
        .where(and(eq(paymentsTable.userId, userId), eq(paymentsTable.status, "created"))).limit(1).for("update");
      if (outstanding && Date.now() - outstanding.createdAt.getTime() <= REUSE_WINDOW_MS) {
        if (outstanding.years === years && outstanding.purpose === purpose) return { row: outstanding };
        return { status: 409, message: "A payment is already in progress" } as const;
      }

      const resolved = await termPlan(tx, user.departmentId, years);
      if (!resolved) return { status: 500, message: noPlan } as const;
      const { plan: selectedPlan, amountPaise } = resolved;
      let orderId: string;
      try {
        const response = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: credentials.authorization },
          body: JSON.stringify({ amount: amountPaise, currency: selectedPlan.currency,
            receipt: crypto.randomUUID(), payment_capture: 1 }),
          signal: AbortSignal.timeout(10000),
        });
        const order = await response.json().catch(() => null) as { id?: string } | null;
        if (!response.ok || typeof order?.id !== "string" || !order.id) {
          logger.error({ userId, status: response.status }, "Razorpay order creation failed");
          return { status: 502, message: "Unable to create payment order" } as const;
        }
        orderId = order.id;
      } catch {
        logger.error({ userId, status: 502 }, "Razorpay order request failed");
        return { status: 502, message: "Unable to create payment order" } as const;
      }

      if (outstanding) {
        await tx.update(paymentsTable).set({ status: "failed", updatedAt: new Date() })
          .where(eq(paymentsTable.id, outstanding.id));
      }
      const [row] = await tx.insert(paymentsTable).values({
        userId, planId: selectedPlan.id, razorpayOrderId: orderId, amountPaise,
        currency: selectedPlan.currency, years, purpose,
      }).returning();
      return { row };
    });
    if ("status" in result) { res.status(result.status!).json({ message: result.message }); return; }
    res.json({ orderId: result.row.razorpayOrderId, amountPaise: result.row.amountPaise,
      currency: result.row.currency, keyId: credentials.keyId });
  };
}

const verifyBody = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
}).strict();
const capturedPayment = z.object({
  id: z.string(),
  order_id: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  status: z.string(),
});

function ownedPayment(userId: number, orderId: string, purpose: PaymentPurpose) {
  return db.select().from(paymentsTable).where(and(eq(paymentsTable.userId, userId),
    eq(paymentsTable.razorpayOrderId, orderId), eq(paymentsTable.purpose, purpose))).limit(1);
}

function verifyOrder(purpose: PaymentPurpose, owner: PaymentOwner): RequestHandler {
  return async (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as z.infer<typeof verifyBody>;
    const [payment] = await ownedPayment(owner(req), razorpay_order_id, purpose);
    if (!payment) { res.status(403).json({ message: wrongOrder }); return; }
    if (payment.status === "paid") { res.json({ status: "paid" }); return; }
    const credentials = razorpayCredentials();
    if (!credentials) { res.status(503).json({ message: "Payments are not configured" }); return; }

    const expected = crypto.createHmac("sha256", credentials.keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
    const expectedBuffer = Buffer.from(expected, "utf8");
    const providedBuffer = Buffer.from(razorpay_signature, "utf8");
    if (expectedBuffer.length !== providedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
      res.status(400).json({ message: "Signature verification failed" });
      return;
    }

    let gatewayPayment: unknown;
    try {
      const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`, {
        headers: { Authorization: credentials.authorization }, signal: AbortSignal.timeout(10000),
      });
      if (response.ok) gatewayPayment = await response.json();
    } catch {
      // The owned status endpoint can recover once capture is confirmed.
    }
    const captured = capturedPayment.safeParse(gatewayPayment);
    if (!captured.success) { res.status(502).json({ message: "Unable to confirm payment" }); return; }
    const details = captured.data;
    if (details.status !== "captured" || details.id !== razorpay_payment_id || details.order_id !== razorpay_order_id) {
      res.status(409).json({ message: "Payment capture is not confirmed" });
      return;
    }

    // Razorpay's GET payment response provides creation time, not the capture instant.
    // Use the time at which this server confirmed capture when verify precedes the webhook.
    const result = await finalizePayment({ orderId: details.order_id, paymentId: details.id,
      amount: details.amount, currency: details.currency, paidAt: new Date() });
    if (result.status === "paid") { res.json(result); return; }
    res.status(409).json({ message: "This payment cannot be completed" });
  };
}

function orderStatus(purpose: PaymentPurpose, owner: PaymentOwner): RequestHandler<{ orderId: string }> {
  return async (req, res) => {
    const [payment] = await ownedPayment(owner(req), req.params.orderId, purpose);
    if (!payment) { res.status(403).json({ message: wrongOrder }); return; }
    res.set("Cache-Control", "no-store").json({ status: payment.status });
  };
}

const signupOwner: PaymentOwner = (req) => req.paymentUser!.id;
const renewalOwner: PaymentOwner = (req) => req.user!.id;
const orderBody = z.object({ years: yearsSchema }).strict();

router.get("/quote", quote("signup", signupOwner));
router.post("/create-order", limitAttempts, validate(orderBody), createOrder("signup", signupOwner));
router.post("/verify", limitAttempts, validate(verifyBody), verifyOrder("signup", signupOwner));
router.get("/status/:orderId", orderStatus("signup", signupOwner));

renewalRouter.get("/quote", quote("renewal", renewalOwner));
renewalRouter.post("/create-order", limitAttempts, validate(orderBody), createOrder("renewal", renewalOwner));
renewalRouter.post("/verify", limitAttempts, validate(verifyBody), verifyOrder("renewal", renewalOwner));
renewalRouter.get("/status/:orderId", orderStatus("renewal", renewalOwner));

export default router;
