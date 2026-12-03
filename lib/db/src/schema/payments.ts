import { pgTable, serial, text, integer, timestamp, unique, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { usersTable } from "./users.js";
import { subscriptionPlansTable } from "./subscription_plans.js";

// userId is always usersTable.id - never studentsTable.id (AGENTS.md section 4). No column
// here may ever hold patient data or a leave reason.
export const paymentsTable = pgTable("payments", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  planId: integer("plan_id").notNull().references(() => subscriptionPlansTable.id),
  razorpayOrderId: text("razorpay_order_id").notNull(),
  razorpayPaymentId: text("razorpay_payment_id"),
  amountPaise: integer("amount_paise").notNull(),
  currency: text("currency").notNull(),
  years: integer("years").notNull().default(1),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  periodStart: timestamp("period_start", { withTimezone: true }),
  periodEnd: timestamp("period_end", { withTimezone: true }),
  purpose: text("purpose", { enum: ["signup", "renewal"] }).notNull().default("signup"),
  status: text("status", { enum: ["created", "paid", "failed", "refunded"] }).notNull().default("created"),
  refundStatus: text("refund_status"),
  refundedAt: timestamp("refunded_at"),
  refundNote: text("refund_note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("payments_razorpay_order_id_unique").on(t.razorpayOrderId),
  uniqueIndex("payments_one_created_per_user").on(t.userId).where(sql`${t.status} = 'created'`),
  uniqueIndex("payments_razorpay_payment_id_unique").on(t.razorpayPaymentId).where(sql`${t.razorpayPaymentId} IS NOT NULL`),
  check("payments_years_check", sql`${t.years} BETWEEN 1 AND 3`),
  check("payments_purpose_check", sql`${t.purpose} IN ('signup', 'renewal')`),
  check("payments_status_check", sql`${t.status} IN ('created', 'paid', 'failed', 'refunded')`),
]);

export const insertPaymentSchema = createInsertSchema(paymentsTable);
export type InsertPayment = typeof paymentsTable.$inferInsert;
export type Payment = typeof paymentsTable.$inferSelect;
