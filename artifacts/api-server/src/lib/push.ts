import webpush from "web-push";
import { and, count, eq, isNull, lt, or, sql } from "drizzle-orm";
import {
  db, pushSubscriptionsTable, usersTable, studentsTable, caseLogsTable, procedureLogsTable,
  academicLogsTable, conferencesTable, clinicalWorkLogsTable,
} from "@workspace/db";
import { logger } from "./logger.js";

/**
 * Free web push (VAPID). Every user id here is a usersTable.id.
 * Payloads carry ids and counts only, and nothing here logs an endpoint, a key, a payload or an
 * error body (AGENTS.md sec 8 and 10).
 */

export type PushLogType = "case" | "procedure" | "academic" | "conference" | "clinical_work";

export type PushPayload =
  | { v: 1; type: "entry_returned"; logType: PushLogType; logId: number }
  | { v: 1; type: "review_queue"; count: number }
  | { v: 1; type: "signup_pending"; count: number };

export type PushTarget = { id: number; endpoint: string; p256dh: string; auth: string };

export type PushTransport = (subscription: PushTarget, payload: string) => Promise<unknown>;

const LOG_TYPES: ReadonlySet<string> = new Set<PushLogType>(["case", "procedure", "academic", "conference", "clinical_work"]);
const TTL_SECONDS = 86400;

let warnedUnconfigured = false;

function readVapidDetails(): { publicKey: string; privateKey: string; subject: string } | null {
  const env = {
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY?.trim(),
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY?.trim(),
    VAPID_SUBJECT: process.env.VAPID_SUBJECT?.trim(),
  };
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT) {
    return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
  }
  if (!warnedUnconfigured) {
    warnedUnconfigured = true;
    const missing = Object.entries(env).filter(([, value]) => !value).map(([name]) => name);
    logger.warn({ missing }, "Web push is off: VAPID settings are not set");
  }
  return null;
}

export function isPushConfigured(): boolean {
  return readVapidDetails() !== null;
}

export function getVapidPublicKey(): string | null {
  return readVapidDetails()?.publicKey ?? null;
}

function nonNegativeInteger(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid push payload number");
  return value;
}

export function entryReturnedPayload(logType: PushLogType, logId: number): PushPayload {
  if (!LOG_TYPES.has(logType)) throw new Error("Invalid push log type");
  return { v: 1, type: "entry_returned", logType, logId: nonNegativeInteger(logId) };
}

export function reviewQueuePayload(waiting: number): PushPayload {
  return { v: 1, type: "review_queue", count: nonNegativeInteger(waiting) };
}

export function signupPendingPayload(waiting: number): PushPayload {
  return { v: 1, type: "signup_pending", count: nonNegativeInteger(waiting) };
}

const defaultTransport: PushTransport = async (subscription, payload) => {
  const vapidDetails = readVapidDetails();
  if (!vapidDetails) return;
  await webpush.sendNotification(
    { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
    payload,
    { TTL: TTL_SECONDS, vapidDetails },
  );
};

let transport: PushTransport = defaultTransport;

export function setPushTransportForTests(fn: PushTransport): void {
  transport = fn;
}

export function resetPushTransportForTests(): void {
  transport = defaultTransport;
}

const targetColumns = {
  id: pushSubscriptionsTable.id,
  endpoint: pushSubscriptionsTable.endpoint,
  p256dh: pushSubscriptionsTable.p256dh,
  auth: pushSubscriptionsTable.auth,
};

async function deliver(userId: number, targets: PushTarget[], payload: PushPayload): Promise<void> {
  const serialised = JSON.stringify(payload);
  await Promise.all(targets.map(async (target) => {
    try {
      await transport(target, serialised);
    } catch (error) {
      const statusCode = (error as { statusCode?: number } | null)?.statusCode;
      // 404/410: the push service no longer knows this device.
      if (statusCode === 404 || statusCode === 410) {
        try {
          await db.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.id, target.id));
        } catch {
          logger.warn({ userId, subscriptionId: target.id, statusCode }, "Could not remove an expired push subscription");
        }
        return;
      }
      logger.warn({ userId, subscriptionId: target.id, statusCode }, "Push delivery failed");
    }
  }));
}

export async function sendPushToUser(userId: number, payload: PushPayload): Promise<void> {
  if (!isPushConfigured()) return;
  const targets = await db.select(targetColumns).from(pushSubscriptionsTable)
    .where(eq(pushSubscriptionsTable.userId, userId));
  await deliver(userId, targets, payload);
}

/** Pending, non-deleted entries naming this reviewer, across the tables the log review route covers. */
async function countWaitingForReviewer(reviewerUserId: number): Promise<number> {
  const results = await Promise.all([
    db.select({ total: count() }).from(caseLogsTable).where(and(
      eq(caseLogsTable.supervisorId, reviewerUserId), eq(caseLogsTable.status, "pending"), isNull(caseLogsTable.deletedAt))),
    db.select({ total: count() }).from(procedureLogsTable).where(and(
      eq(procedureLogsTable.supervisorId, reviewerUserId), eq(procedureLogsTable.status, "pending"), isNull(procedureLogsTable.deletedAt))),
    db.select({ total: count() }).from(academicLogsTable).where(and(
      eq(academicLogsTable.supervisorId, reviewerUserId), eq(academicLogsTable.status, "pending"))),
    db.select({ total: count() }).from(conferencesTable).where(and(
      eq(conferencesTable.supervisorId, reviewerUserId), eq(conferencesTable.status, "pending"))),
    db.select({ total: count() }).from(clinicalWorkLogsTable).where(and(
      eq(clinicalWorkLogsTable.supervisorId, reviewerUserId), eq(clinicalWorkLogsTable.status, "pending"), isNull(clinicalWorkLogsTable.deletedAt))),
  ]);
  return results.reduce((sum, [row]) => sum + Number(row?.total ?? 0), 0);
}

// The three event helpers are called with `void`, so none of them may ever reject.

export async function notifyEntryReturned(studentUserId: number, logType: PushLogType, logId: number): Promise<void> {
  try {
    await sendPushToUser(studentUserId, entryReturnedPayload(logType, logId));
  } catch {
    logger.warn({ userId: studentUserId }, "Entry-returned push failed");
  }
}

export async function notifyReviewQueue(reviewerUserId: number): Promise<void> {
  try {
    if (!isPushConfigured()) return;
    const waiting = await countWaitingForReviewer(reviewerUserId);
    if (waiting === 0) return;
    // Claim the hourly slot in one statement so two submissions at once cannot both send.
    const claimed = await db.update(pushSubscriptionsTable)
      .set({ lastQueuePushAt: sql`now()` })
      .where(and(
        eq(pushSubscriptionsTable.userId, reviewerUserId),
        or(isNull(pushSubscriptionsTable.lastQueuePushAt),
          lt(pushSubscriptionsTable.lastQueuePushAt, sql`now() - interval '1 hour'`)),
      ))
      .returning(targetColumns);
    await deliver(reviewerUserId, claimed, reviewQueuePayload(waiting));
  } catch {
    logger.warn({ userId: reviewerUserId }, "Review-queue push failed");
  }
}

export async function notifySignupPending(hodUserId: number, departmentId: number): Promise<void> {
  try {
    if (!isPushConfigured()) return;
    // Same predicate as GET /api/admin/students/pending.
    const [row] = await db.select({ total: count() }).from(usersTable)
      .innerJoin(studentsTable, eq(usersTable.id, studentsTable.userId))
      .where(and(eq(usersTable.role, "student"), eq(usersTable.status, "pending"), eq(usersTable.departmentId, departmentId)));
    const waiting = Number(row?.total ?? 0);
    if (waiting === 0) return;
    await sendPushToUser(hodUserId, signupPendingPayload(waiting));
  } catch {
    logger.warn({ userId: hodUserId }, "Sign-up push failed");
  }
}
