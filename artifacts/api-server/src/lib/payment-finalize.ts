import { db, paymentsTable, usersTable } from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { notifyCurrentHodOfPaidStudent } from "./student-notifications.js";
import { logger } from "./logger.js";

interface Capture {
  orderId: string;
  paymentId: string;
  amount: number;
  currency: string;
  paidAt: Date;
}

export async function finalizePayment(capture: Capture) {
  const result = await db.transaction(async (tx) => {
    const [order] = await tx.select({ userId: paymentsTable.userId }).from(paymentsTable)
      .where(eq(paymentsTable.razorpayOrderId, capture.orderId));
    if (!order) return { status: "missing" } as const;

    const [user] = await tx.select({ expiry: usersTable.accessExpiresAt }).from(usersTable)
      .where(eq(usersTable.id, order.userId)).for("update");
    if (!user) return { status: "missing" } as const;
    const [payment] = await tx.select().from(paymentsTable)
      .where(eq(paymentsTable.razorpayOrderId, capture.orderId)).for("update");
    if (!payment) return { status: "missing" } as const;
    if (payment.amountPaise !== capture.amount || payment.currency !== capture.currency) {
      return { status: "mismatch" } as const;
    }
    if (payment.status === "paid") {
      return { status: payment.razorpayPaymentId === capture.paymentId ? "paid" : "mismatch" } as const;
    }

    const periodStart = payment.purpose === "renewal" && user.expiry && user.expiry > capture.paidAt
      ? user.expiry : capture.paidAt;
    const [updated] = await tx.update(paymentsTable).set({
      status: "paid", razorpayPaymentId: capture.paymentId, paidAt: capture.paidAt, periodStart,
      periodEnd: sql`((${periodStart.toISOString()}::timestamptz AT TIME ZONE 'UTC') + make_interval(months => ${payment.years * 12})) AT TIME ZONE 'UTC'`,
      updatedAt: new Date(),
    }).where(and(eq(paymentsTable.id, payment.id), inArray(paymentsTable.status, ["created", "failed"])))
      .returning({ periodEnd: paymentsTable.periodEnd });
    if (!updated) return { status: "unavailable" } as const;

    await tx.update(usersTable).set({ accessExpiresAt: updated.periodEnd }).where(eq(usersTable.id, order.userId));
    return { status: "paid", notifyUserId: payment.purpose === "signup" ? order.userId : undefined } as const;
  });

  if (result.status !== "paid" || result.notifyUserId === undefined) return { status: result.status };
  try {
    await notifyCurrentHodOfPaidStudent(result.notifyUserId);
    return { status: "paid", hodEmailAccepted: true } as const;
  } catch {
    logger.error({ userId: result.notifyUserId, status: 200 }, "HOD student approval request email failed after payment");
    return { status: "paid", hodEmailAccepted: false } as const;
  }
}
