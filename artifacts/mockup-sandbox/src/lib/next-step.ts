import type { ProgressGap } from "./logbook-minimums.ts";

export type NextStep = { action: "case" | "procedure" | "academic"; message: string; button: string; label: string };

export function pickNextStep(gaps: ProgressGap[]): NextStep | null {
  const remaining = gaps.filter((gap) => gap.target > gap.verified);
  if (!remaining.length) return null;
  const specific = remaining.filter((gap) => gap.label.includes(":"));
  const pool = specific.length ? specific : remaining;
  const chosen = pool.reduce((best, gap) => gap.target - gap.verified < best.target - best.verified ? gap : best);
  const n = chosen.target - chosen.verified;
  const name = chosen.label.includes(":") ? chosen.label.split(":").slice(1).join(":").trim() : "";
  const kind = chosen.label === "Cases" ? "case" : chosen.label.startsWith("Academic") ? "academic" : "procedure";
  const phrase = kind === "case" ? `case${n === 1 ? "" : "s"}` : kind === "academic" ? `academic activit${n === 1 ? "y" : "ies"}` : `procedure${n === 1 ? "" : "s"}`;
  const message = name ? `${name}: ${n} left to reach your minimum. Ready to log it?` : `${n} more verified ${phrase} to reach your minimum. Ready to log one?`;
  return { action: kind, message, button: kind === "case" ? "Log case" : kind === "academic" ? "Log activity" : "Log procedure", label: chosen.label };
}
