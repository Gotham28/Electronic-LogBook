import { Router, type IRouter, type RequestHandler } from "express";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, pushSubscriptionsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth.js";
import { validate } from "../lib/validation.js";
import { getVapidPublicKey } from "../lib/push.js";

// Every route owns its rows through req.user.id (usersTable.id). No route accepts a user id from the
// client, and no route returns an endpoint or its keys.

const router: IRouter = Router();

const MAX_SUBSCRIPTIONS_PER_USER = 10;

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

const base64Url = (max: number) => z.string().max(max).regex(/^[A-Za-z0-9_-]+$/);

const subscribeBody = z.object({
  endpoint: z.string().max(2048).refine(isHttpsUrl, "Endpoint must be an https URL"),
  keys: z.object({ p256dh: base64Url(200), auth: base64Url(64) }).strict(),
}).strict();

const unsubscribeBody = z.object({ endpoint: z.string().min(1).max(2048) }).strict();

// An impersonating admin must not register their own device against the impersonated account.
const refuseImpersonation: RequestHandler = (req, res, next) => {
  if (req.tokenClaims?.impersonatedBy) {
    res.status(403).json({ message: "Notifications cannot be set up while impersonating another account" });
    return;
  }
  next();
};

router.get("/vapid-public-key", requireAuth, (_req, res) => {
  const publicKey = getVapidPublicKey();
  if (!publicKey) {
    res.status(503).json({ message: "Push notifications are not configured" });
    return;
  }
  res.json({ publicKey });
});

router.post("/subscriptions", requireAuth, refuseImpersonation, validate(subscribeBody), async (req, res) => {
  const userId = req.user!.id;
  const { endpoint, keys: { p256dh, auth } } = req.body as z.infer<typeof subscribeBody>;
  const [row] = await db.insert(pushSubscriptionsTable)
    .values({ userId, endpoint, p256dh, auth })
    // A browser shared across logins belongs to the latest user. The hourly review-queue throttle is
    // per reviewer, so it is cleared when the device changes hands.
    .onConflictDoUpdate({
      target: pushSubscriptionsTable.endpoint,
      set: {
        userId, p256dh, auth,
        lastQueuePushAt: sql`CASE WHEN ${pushSubscriptionsTable.userId} = excluded.user_id THEN ${pushSubscriptionsTable.lastQueuePushAt} END`,
      },
    })
    .returning({ id: pushSubscriptionsTable.id });

  // Keep this device and the newest others, up to the cap.
  const surplus = await db.select({ id: pushSubscriptionsTable.id }).from(pushSubscriptionsTable)
    .where(and(eq(pushSubscriptionsTable.userId, userId), ne(pushSubscriptionsTable.id, row.id)))
    .orderBy(desc(pushSubscriptionsTable.createdAt), desc(pushSubscriptionsTable.id))
    .offset(MAX_SUBSCRIPTIONS_PER_USER - 1);
  if (surplus.length) {
    await db.delete(pushSubscriptionsTable).where(and(eq(pushSubscriptionsTable.userId, userId),
      inArray(pushSubscriptionsTable.id, surplus.map((item) => item.id))));
  }

  res.status(201).json({ id: row.id });
});

router.delete("/subscriptions", requireAuth, validate(unsubscribeBody), async (req, res) => {
  const { endpoint } = req.body as z.infer<typeof unsubscribeBody>;
  const [row] = await db.select({ id: pushSubscriptionsTable.id, userId: pushSubscriptionsTable.userId })
    .from(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.endpoint, endpoint)).limit(1);
  if (!row) {
    res.status(404).json({ message: "Subscription not found" });
    return;
  }
  if (row.userId !== req.user!.id) {
    res.status(403).json({ message: "Forbidden: this subscription belongs to another account" });
    return;
  }
  await db.delete(pushSubscriptionsTable).where(and(eq(pushSubscriptionsTable.id, row.id),
    eq(pushSubscriptionsTable.userId, req.user!.id)));
  res.json({ ok: true });
});

export default router;
