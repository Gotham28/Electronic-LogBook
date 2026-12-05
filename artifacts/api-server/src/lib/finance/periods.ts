// Finance reporting periods. Every boundary is Asia/Kolkata midnight, returned as a UTC
// instant. India is UTC+5:30 with no daylight saving, so a fixed offset is exact.
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const MAX_CUSTOM_YEARS = 3;

export const PERIOD_KINDS = ["today", "week", "month", "last_month", "quarter", "fy", "year", "custom"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

/** `end` is exclusive. */
export type Period = { kind: PeriodKind; start: Date; end: Date; label: string };
export type PreviousPeriod = { start: Date; end: Date; clamped: boolean };

export class PeriodError extends Error {}

/** Whole IST calendar days since 1970-01-01 for an instant. */
export function istDayNumber(instant: Date): number {
  return Math.floor((instant.getTime() + IST_OFFSET_MS) / DAY_MS);
}

export function istParts(instant: Date): { year: number; month: number; day: number } {
  const shifted = new Date(instant.getTime() + IST_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), day: shifted.getUTCDate() };
}

/** IST midnight starting the given date. `month` is 0-based; out-of-range values roll over. */
export function istMidnight(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day) - IST_OFFSET_MS);
}

/** `YYYY-MM-DD` of the IST date containing the instant. */
export function istDate(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function parseIstDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new PeriodError("Dates must be YYYY-MM-DD");
  const result = istMidnight(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (istDate(result) !== value) throw new PeriodError("Not a real calendar date");
  return result;
}

function span(kind: PeriodKind, start: Date, end: Date): Period {
  const first = istDate(start);
  const last = istDate(new Date(end.getTime() - 1));
  return { kind, start, end, label: first === last ? first : `${first} to ${last}` };
}

export function resolvePeriod(kind: PeriodKind, now: Date, custom?: { from?: string; to?: string }): Period {
  const { year, month, day } = istParts(now);
  switch (kind) {
    case "today":
      return span(kind, istMidnight(year, month, day), istMidnight(year, month, day + 1));
    case "week": {
      const sinceMonday = (new Date(Date.UTC(year, month, day)).getUTCDay() + 6) % 7;
      return span(kind, istMidnight(year, month, day - sinceMonday), istMidnight(year, month, day - sinceMonday + 7));
    }
    case "month":
      return span(kind, istMidnight(year, month, 1), istMidnight(year, month + 1, 1));
    case "last_month":
      return span(kind, istMidnight(year, month - 1, 1), istMidnight(year, month, 1));
    case "quarter": {
      const first = month - (month % 3);
      return span(kind, istMidnight(year, first, 1), istMidnight(year, first + 3, 1));
    }
    case "fy": {
      const startYear = month >= 3 ? year : year - 1;
      return span(kind, istMidnight(startYear, 3, 1), istMidnight(startYear + 1, 3, 1));
    }
    case "year":
      return span(kind, istMidnight(year, 0, 1), istMidnight(year + 1, 0, 1));
    case "custom": {
      if (!custom?.from || !custom.to) throw new PeriodError("A custom period needs both from and to");
      const start = parseIstDate(custom.from);
      const lastDay = parseIstDate(custom.to);
      if (lastDay < start) throw new PeriodError("from must be on or before to");
      const end = new Date(lastDay.getTime() + DAY_MS);
      const parts = istParts(start);
      if (end > istMidnight(parts.year + MAX_CUSTOM_YEARS, parts.month, parts.day)) {
        throw new PeriodError(`A custom period cannot exceed ${MAX_CUSTOM_YEARS} years`);
      }
      return span(kind, start, end);
    }
  }
}

const MONTHS_BACK: Partial<Record<PeriodKind, number>> = { month: 1, last_month: 1, quarter: 3, fy: 12, year: 12 };

function previousWindow(period: Period): { start: Date; end: Date } {
  const months = MONTHS_BACK[period.kind];
  if (months !== undefined) {
    const { year, month } = istParts(period.start);
    return { start: istMidnight(year, month - months, 1), end: period.start };
  }
  // today, week and custom: the window of equal length immediately before.
  return { start: new Date(period.start.getTime() * 2 - period.end.getTime()), end: period.start };
}

/**
 * The comparison window. While the period is still open (it contains `now`), the previous
 * window is cut to the same elapsed time; `clamped` says the previous window was shorter
 * than that (31 March against February). A finished period compares with the whole one.
 */
export function equalElapsedPrevious(period: Period, now: Date): PreviousPeriod {
  const previous = previousWindow(period);
  if (now < period.start || now >= period.end) return { ...previous, clamped: false };
  const cut = previous.start.getTime() + (now.getTime() - period.start.getTime());
  return { start: previous.start, end: new Date(Math.min(cut, previous.end.getTime())), clamped: cut > previous.end.getTime() };
}
