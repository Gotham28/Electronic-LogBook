export type ProgressGap = { label: string; verified: number; target: number };
export type MinimumRow = { label: string; value: string; progress: number };
export type MinimumTarget = { group: string; name: string; credited: number; required: number; remaining: number };

function finiteCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function readMinimumTargets(targets: unknown): MinimumTarget[] {
  if (!Array.isArray(targets)) throw new Error("Invalid minimums targets");
  return targets.map((value) => {
    if (!value || typeof value !== "object") throw new Error("Invalid minimum target");
    const item = value as Record<string, unknown>;
    if (typeof item.group !== "string" || typeof item.name !== "string" ||
      !finiteCount(item.credited) || !finiteCount(item.required) || !finiteCount(item.remaining)) {
      throw new Error("Invalid minimum target");
    }
    return { group: item.group, name: item.name, credited: item.credited, required: item.required, remaining: item.remaining };
  });
}

export function gapsFromTargets(targets: unknown): ProgressGap[] {
  return readMinimumTargets(targets).filter((target) => target.remaining > 0)
    .map(({ group, name, credited, required }) => ({ label: `${group}: ${name}`, verified: credited, target: required }));
}

export function isLogCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

type ProcedureMinimumTarget = MinimumTarget & { procedureTypeId: number };
type ProcedureMinimumSummary = { logged: number; creditedTowardTotal: number; requiredTotal: number };
export type LogbookCompletion =
  | { enrolled: false }
  | { enrolled: true; configured: false }
  | { enrolled: true; configured: true; targets: ProcedureMinimumTarget[]; summary: ProcedureMinimumSummary };

export function readLogbookCompletion(value: unknown): LogbookCompletion {
  if (!value || typeof value !== "object") throw new Error("Invalid completion response");
  const { enrolled, configured, targets, summary } = value as Record<string, unknown>;
  if (enrolled === false) return { enrolled };
  if (enrolled === true && configured === false) return { enrolled, configured };
  if (enrolled !== true || configured !== true || !Array.isArray(targets) || !summary || typeof summary !== "object") {
    throw new Error("Incomplete completion response");
  }
  const { logged, creditedTowardTotal, requiredTotal } = summary as Record<string, unknown>;
  const ids = new Set<number>();
  const parsed = readMinimumTargets(targets).map((target, index) => {
    const { procedureTypeId } = targets[index];
    const { credited, required, remaining } = target;
    if (!isLogCount(procedureTypeId) || procedureTypeId === 0 || ids.has(procedureTypeId) ||
      !isLogCount(credited) || !isLogCount(required) || required === 0 || remaining !== Math.max(0, required - credited)) {
      throw new Error("Invalid completion target");
    }
    ids.add(procedureTypeId);
    return { ...target, procedureTypeId };
  });
  if (!parsed.length || !isLogCount(logged) || !isLogCount(creditedTowardTotal) || !isLogCount(requiredTotal) ||
    requiredTotal !== parsed.reduce((sum, target) => sum + target.required, 0) ||
    creditedTowardTotal !== parsed.reduce((sum, target) => sum + Math.min(target.credited, target.required), 0)) {
    throw new Error("Invalid completion summary");
  }
  return { enrolled, configured, targets: parsed, summary: { logged, creditedTowardTotal, requiredTotal } };
}

export function rowsFromValidatedGaps(gaps: unknown): MinimumRow[] {
  if (!Array.isArray(gaps)) throw new Error("Invalid minimum gaps");
  return gaps.map((value) => {
    if (!value || typeof value !== "object") throw new Error("Invalid minimum gap");
    const item = value as Record<string, unknown>;
    if (typeof item.label !== "string" || !finiteCount(item.verified) || !finiteCount(item.target)) throw new Error("Invalid minimum gap");
    return { label: item.label, value: `${item.verified} / ${item.target}`, progress: item.target > 0 ? Math.min(100, item.verified / item.target * 100) : 0 };
  });
}

export function rowsFromTargets(targets: unknown): MinimumRow[] {
  return rowsFromValidatedGaps(gapsFromTargets(targets));
}

export function rowsFromGaps(response: unknown): MinimumRow[] {
  if (!response || typeof response !== "object" || !Array.isArray((response as Record<string, unknown>).gaps)) throw new Error("Invalid minimums response");
  return rowsFromValidatedGaps((response as { gaps: unknown }).gaps);
}
