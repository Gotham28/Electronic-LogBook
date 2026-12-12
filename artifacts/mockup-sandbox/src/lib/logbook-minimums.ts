export type ProgressGap = { label: string; verified: number; target: number };
export type MinimumRow = { label: string; value: string; progress: number };

function finiteCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function gapsFromTargets(targets: unknown): ProgressGap[] {
  if (!Array.isArray(targets)) throw new Error("Invalid minimums targets");
  return targets.map((value) => {
    if (!value || typeof value !== "object") throw new Error("Invalid minimum target");
    const item = value as Record<string, unknown>;
    if (typeof item.group !== "string" || typeof item.name !== "string" ||
      !finiteCount(item.credited) || !finiteCount(item.required) || !finiteCount(item.remaining)) {
      throw new Error("Invalid minimum target");
    }
    return { label: `${item.group}: ${item.name}`, verified: item.credited, target: item.required, remaining: item.remaining };
  }).filter((gap) => gap.remaining > 0).map(({ label, verified, target }) => ({ label, verified, target }));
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
