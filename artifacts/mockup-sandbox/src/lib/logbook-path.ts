import type { MinimumTarget } from "./logbook-minimums.ts";

export function buildLogbookPath<T extends MinimumTarget>(targets: readonly T[]) {
  let nextIndex = -1;
  let smallestShortfall = Infinity;
  for (const [index, target] of targets.entries()) {
    const shortfall = target.required - target.credited;
    if (shortfall > 0 && shortfall < smallestShortfall) {
      smallestShortfall = shortfall;
      nextIndex = index;
    }
  }
  return targets.map((target, index) => ({
    ...target,
    state: target.credited >= target.required ? "done" as const :
      index === nextIndex ? "current" as const : "pending" as const,
  }));
}
