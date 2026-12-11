import { pgTable, serial, integer, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users.js";

// One row per subscribed device (migration 0059). userId is usersTable.id, never studentsTable.id.
export const pushSubscriptionsTable = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastQueuePushAt: timestamp("last_queue_push_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("push_subscriptions_endpoint_uidx").on(table.endpoint),
  index("push_subscriptions_user_idx").on(table.userId),
]);

export type PushSubscriptionRow = typeof pushSubscriptionsTable.$inferSelect;
