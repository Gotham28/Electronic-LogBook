// Straight-line allocation of one payment over the IST calendar days of its term, in whole
// paise. Every figure is a difference of cumulative floors, so any partition of the term
// sums exactly to the amount. This is entitlement coverage, not recognised revenue: the
// GST and revenue-recognition policy is not decided.
import { istDayNumber, istMidnight, istParts } from "./periods.js";

export const ALLOCATION_METHOD =
  "Straight-line over Asia/Kolkata calendar days from the term start day up to, not including, the term end day. " +
  "Paise are allocated by cumulative floor, so the parts sum exactly to the payment. Tax basis pending.";

export function termDays(periodStart: Date, periodEnd: Date): number {
  return Math.max(1, istDayNumber(periodEnd) - istDayNumber(periodStart));
}

/** Paise allocated to the first `k` days of a term of `totalDays`. */
export function allocatedThrough(amountPaise: number, totalDays: number, k: number): number {
  const days = Math.min(Math.max(k, 0), totalDays);
  // BigInt keeps amount * days exact; its division truncates, which is floor for these non-negative values.
  return Number((BigInt(amountPaise) * BigInt(days)) / BigInt(totalDays));
}

/** Paise falling on term days within [rangeStart, rangeEnd), both taken at IST day granularity. */
export function allocateRange(amountPaise: number, periodStart: Date, periodEnd: Date, rangeStart: Date, rangeEnd: Date): number {
  const total = termDays(periodStart, periodEnd);
  const first = istDayNumber(periodStart);
  const from = allocatedThrough(amountPaise, total, istDayNumber(rangeStart) - first);
  const to = allocatedThrough(amountPaise, total, istDayNumber(rangeEnd) - first);
  return Math.max(0, to - from);
}

/** IST calendar-month buckets (`YYYY-MM`) that sum exactly to the amount. */
export function monthlySchedule(amountPaise: number, periodStart: Date, periodEnd: Date): Array<{ month: string; days: number; amountPaise: number }> {
  const total = termDays(periodStart, periodEnd);
  const first = istDayNumber(periodStart);
  const buckets: Array<{ month: string; days: number; amountPaise: number }> = [];
  let { year, month } = istParts(periodStart);
  let done = 0;
  while (done < total) {
    const next = istMidnight(year, month + 1, 1);
    const through = Math.min(total, istDayNumber(next) - first);
    buckets.push({
      month: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7),
      days: through - done,
      amountPaise: allocatedThrough(amountPaise, total, through) - allocatedThrough(amountPaise, total, done),
    });
    done = through;
    ({ year, month } = istParts(next));
  }
  return buckets;
}
