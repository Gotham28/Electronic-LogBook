import type { Request, RequestHandler, Response } from "express";

export function isResidentSubscriptionExpired(req: Pick<Request, "user" | "method">, now = Date.now()) {
  const user = req.user;
  return req.method !== "GET" && req.method !== "HEAD" && user?.role === "student" &&
    user.accessExpiresAt != null && now >= user.accessExpiresAt.getTime();
}

// Run after the route has resolved the acting resident and the owned record, if any.
export function rejectExpiredResidentWrite(req: Request, res: Response) {
  if (!isResidentSubscriptionExpired(req)) return false;
  res.status(402).json({ code: "subscription_expired" });
  return true;
}

export const requireResidentWriteAccess: RequestHandler = (req, res, next) => {
  if (!rejectExpiredResidentWrite(req, res)) next();
};
