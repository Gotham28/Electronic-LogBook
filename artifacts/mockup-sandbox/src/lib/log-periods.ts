export type LogPeriod = "week" | "month" | "year" | "all";

const enGb = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const monthYear = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long" });
const weekdayDate = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

export function weekDays(now: Date): Date[] {
  const start = startOfWeek(now);
  return Array.from({ length: 7 }, (_, index) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
}

export function monthWeeks(now: Date): { index: number; days: Date[] }[] {
  const year = now.getFullYear();
  const month = now.getMonth();
  const totalDays = new Date(year, month + 1, 0).getDate();
  const weeks: { index: number; days: Date[] }[] = [];
  for (let day = 1; day <= totalDays;) {
    const first = new Date(year, month, day);
    const days = [first];
    while (days.length < 7 && day + days.length <= totalDays && new Date(year, month, day + days.length).getDay() !== 1) {
      days.push(new Date(year, month, day + days.length));
    }
    weeks.push({ index: weeks.length + 1, days });
    day += days.length;
  }
  return weeks;
}

export function countByDay(dates: (Date | null)[], days: Date[]): number[] {
  return days.map((day) => dates.filter((date) => date !== null && date.getFullYear() === day.getFullYear() && date.getMonth() === day.getMonth() && date.getDate() === day.getDate()).length);
}

export function periodRangeLabel(period: LogPeriod, now: Date): string {
  if (period === "all") return "All time";
  if (period === "year") return String(now.getFullYear());
  if (period === "month") return monthYear.format(now);
  const days = weekDays(now);
  return `${enGb.format(days[0])} – ${enGb.format(days[6])}`;
}

export function entryGroupLabel(date: Date | null, period: LogPeriod, now: Date): string {
  if (!date) return "No date";
  if (period === "week") {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const entry = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (entry.getTime() === today.getTime()) return "Today";
    if (entry.getTime() === new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime()) return "Yesterday";
    return weekdayDate.format(date);
  }
  if (period === "month") {
    const week = monthWeeks(now).find(({ days }) => days.some((day) => day.getDate() === date.getDate() && day.getMonth() === date.getMonth() && day.getFullYear() === date.getFullYear()));
    if (!week) return `Week 1 · ${enGb.format(date)}`;
    const first = week.days[0];
    const last = week.days[week.days.length - 1];
    return `Week ${week.index} · ${first.getDate()}${first.getMonth() !== last.getMonth() ? ` ${enGb.format(first).replace(/^\d+ /, "")}` : ""}${first.getDate() === last.getDate() ? ` ${enGb.format(first).replace(/^\d+ /, "")}` : `–${last.getDate()} ${enGb.format(last).replace(/^\d+ /, "")}`}`;
  }
  if (period === "year") return monthName.format(date);
  return monthYear.format(date);
}

export function parseEntryDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export function startOfWeek(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
}

export function isInPeriod(date: Date | null, period: LogPeriod, now: Date): boolean {
  if (period === "all") return true;
  if (!date) return false;
  if (period === "week") {
    const start = startOfWeek(now);
    return date >= start && date < new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  }
  if (period === "month") return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
  return date.getFullYear() === now.getFullYear();
}

export function weekGroup(date: Date | null, now: Date): "this" | "last" | "earlier" {
  if (!date) return "earlier";
  const start = startOfWeek(now);
  if (date >= start) return "this";
  return date >= new Date(start.getFullYear(), start.getMonth(), start.getDate() - 7) ? "last" : "earlier";
}
