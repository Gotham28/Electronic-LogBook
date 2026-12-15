// Picks the queue entries a faculty member can verify in one go, and builds the request body for
// POST /api/logs/batch-verify. The body carries only logType and logId, never patient fields.

export const BATCH_VERIFY_LIMIT = 50;

export type BatchLogType = "case" | "procedure" | "academic" | "conference" | "clinical_work";
export type BatchVerifyItem = { logType: BatchLogType; logId: number };

const BATCH_LOG_TYPES: readonly string[] = ["case", "procedure", "academic", "conference", "clinical_work"];

type QueueItem = { id?: unknown; dbId?: unknown; logType?: unknown; status?: unknown; takesRating?: unknown };

type RoutineOptions = {
  // Queue ids already actioned this session (the portal's evaluatedLogs keys).
  evaluatedIds?: ReadonlySet<string>;
  // Same shape as the portal's competency policy; undefined means it has not loaded.
  policy?: { enrolled: boolean } | undefined;
};

// Procedures are routine only when the single-item Verify path would let them through without a
// role-performed confirmation: the policy has loaded and the department is not enrolled in it.
export function routineBatch(items: readonly QueueItem[], options: RoutineOptions = {}): BatchVerifyItem[] {
  const { evaluatedIds, policy } = options;
  const picked: BatchVerifyItem[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (picked.length >= BATCH_VERIFY_LIMIT) break;
    if (typeof item.logType !== "string" || !BATCH_LOG_TYPES.includes(item.logType)) continue;
    const logId = Number(item.dbId);
    if (!Number.isInteger(logId) || logId <= 0) continue;
    if (item.status !== undefined && item.status !== "pending") continue;
    if (typeof item.id === "string" && evaluatedIds?.has(item.id)) continue;
    if (item.logType === "procedure" && (!policy || policy.enrolled)) continue;
    // An entry that takes a rating is verified on its own screen.
    if (item.takesRating === true) continue;
    const key = `${item.logType}:${logId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({ logType: item.logType as BatchLogType, logId });
  }
  return picked;
}

export function batchVerifyBody(items: readonly BatchVerifyItem[]): { items: BatchVerifyItem[] } {
  return { items: items.map(({ logType, logId }) => ({ logType, logId })) };
}

export type BatchVerifyOutcome = { verified: number; needIndividual: number };

// Reads the server response without trusting its shape; null means it was not usable.
export function summarizeBatchResponse(response: unknown): BatchVerifyOutcome | null {
  const data = response as { verifiedCount?: unknown; results?: unknown } | null;
  if (!data || typeof data.verifiedCount !== "number" || !Array.isArray(data.results)) return null;
  const needIndividual = data.results.filter((r) => (r as { outcome?: unknown })?.outcome === "needs_individual_review").length;
  return { verified: data.verifiedCount, needIndividual };
}
