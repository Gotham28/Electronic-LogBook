export type OutboxKind = "case" | "procedure";

export type OutboxStatus = "queued" | "sending" | "failed" | "unreadable";

export type SendOutcome = "sent" | "retry" | "pause" | "failed";

export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const CLIENT_REJECTED_MESSAGE =
  "The server didn't accept this entry. Open it to fix and resend.";
export const SEND_FAILED_MESSAGE =
  "This entry could not be sent. Open it to review.";

export interface OutboxUserScope {
  id: number;
  isDemoMode?: boolean;
  impersonated?: boolean;
}

/** Computes the 7-day expiration timestamp for a newly queued draft. */
export function computeExpiresAt(createdAt: number): number {
  return createdAt + DRAFT_TTL_MS;
}

/** Maps an HTTP or network status code from a send attempt to an outbox action. */
export function classifySendResult(status: number): SendOutcome {
  if (status === 200 || status === 201) {
    return "sent";
  }
  if (status === 401) {
    return "pause";
  }
  if (status === 0 || status === 408 || status === 429 || (status >= 500 && status <= 599)) {
    return "retry";
  }
  return "failed";
}

/** Maps a terminal send status code to a generic, non-sensitive message. */
export function failureMessageForStatus(status: number): string {
  if (status >= 400 && status <= 499) {
    return CLIENT_REJECTED_MESSAGE;
  }
  return SEND_FAILED_MESSAGE;
}

/** Returns true once the draft's expiration instant has been reached. */
export function isExpired(record: { expiresAt: number }, now: number): boolean {
  return now >= record.expiresAt;
}

/** Selects records belonging to a different user when a real (non-demo, non-impersonated) account is active. */
export function recordsToWipeOnUser<T extends { ownerUserId: number }>(
  records: readonly T[],
  user: OutboxUserScope | null,
): T[] {
  if (!user || user.isDemoMode || user.impersonated) {
    return [];
  }
  return records.filter((record) => record.ownerUserId !== user.id);
}

/** Determines whether a create-submit error should queue the entry locally instead of failing inline. */
export function isQueueableFailure(err: unknown, online: boolean): boolean {
  if (online === false) {
    return true;
  }
  if (typeof err === "object" && err !== null && "status" in err) {
    const status = (err as { status: unknown }).status;
    if (typeof status === "number") {
      return status === 0 || status === 502 || status === 503 || status === 504;
    }
  }
  return false;
}
