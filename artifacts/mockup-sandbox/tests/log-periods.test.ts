import assert from "node:assert/strict";
import test from "node:test";
import { countByDay, entryGroupLabel, isInPeriod, monthWeeks, parseEntryDate, periodRangeLabel, startOfWeek, weekDays, weekGroup } from "../src/lib/log-periods.ts";

test("week starts Monday and includes Monday through Sunday", () => {
  const monday = new Date(2026, 11, 7);
  assert.equal(startOfWeek(new Date(2026, 11, 13)).getDate(), 7);
  assert.equal(isInPeriod(new Date(2026, 11, 7), "week", monday), true);
  assert.equal(isInPeriod(new Date(2026, 11, 6), "week", monday), false);
  assert.equal(isInPeriod(new Date(2026, 11, 13), "week", monday), true);
  assert.equal(isInPeriod(new Date(2026, 11, 14), "week", monday), false);
});

test("month and year boundaries use local calendar dates", () => {
  const now = new Date(2026, 0, 2);
  assert.equal(isInPeriod(new Date(2025, 11, 31), "month", now), false);
  assert.equal(isInPeriod(new Date(2026, 0, 31), "month", now), true);
  assert.equal(isInPeriod(new Date(2025, 11, 31), "year", now), false);
  assert.equal(isInPeriod(new Date(2026, 11, 31), "year", now), true);
  assert.equal(isInPeriod(new Date(2025, 11, 29), "week", new Date(2026, 0, 1)), true);
});

test("invalid or absent dates are excluded except from all time", () => {
  const now = new Date(2026, 5, 10);
  assert.equal(parseEntryDate("2026-02-30"), null);
  assert.equal(parseEntryDate(undefined), null);
  for (const period of ["week", "month", "year"] as const) assert.equal(isInPeriod(null, period, now), false);
  assert.equal(isInPeriod(null, "all", now), true);
});

test("ranges use their start date and entries group by week", () => {
  assert.deepEqual(parseEntryDate("2026-06-08 to 2026-06-10"), new Date(2026, 5, 8));
  const now = new Date(2026, 5, 10);
  assert.equal(weekGroup(new Date(2026, 5, 8), now), "this");
  assert.equal(weekGroup(new Date(2026, 5, 1), now), "last");
  assert.equal(weekGroup(new Date(2026, 4, 25), now), "earlier");
  assert.equal(weekGroup(null, now), "earlier");
});

test("calendar helpers clip Sunday-start months and count by local day", () => {
  const weeks = monthWeeks(new Date(2026, 1, 12));
  assert.deepEqual(weeks[0].days.map((d) => d.getDate()), [1]);
  assert.equal(weeks.at(-1)?.days.at(-1)?.getDate(), 28);
  const days = weekDays(new Date(2026, 11, 10));
  assert.deepEqual(days.map((d) => d.getDate()), [7, 8, 9, 10, 11, 12, 13]);
  assert.deepEqual(countByDay([new Date(2026, 11, 7), new Date(2026, 11, 7), null], days), [2, 0, 0, 0, 0, 0, 0]);
});

test("period labels and grouping handle month boundaries and missing dates", () => {
  const now = new Date(2026, 11, 9);
  assert.equal(periodRangeLabel("week", now), "7 Dec – 13 Dec");
  assert.equal(periodRangeLabel("month", now), "December 2026");
  assert.equal(periodRangeLabel("year", now), "2026");
  assert.equal(periodRangeLabel("all", now), "All time");
  assert.equal(periodRangeLabel("week", new Date(2026, 10, 30)), "30 Nov – 6 Dec");
  assert.equal(entryGroupLabel(new Date(2026, 11, 9), "week", now), "Today");
  assert.equal(entryGroupLabel(new Date(2026, 11, 8), "week", now), "Yesterday");
  assert.equal(entryGroupLabel(new Date(2026, 11, 7), "month", now), "Week 2 · 7–13 Dec");
  assert.equal(entryGroupLabel(new Date(2026, 11, 7), "year", now), "December");
  assert.equal(entryGroupLabel(new Date(2026, 11, 7), "all", now), "December 2026");
  assert.equal(entryGroupLabel(null, "week", now), "No date");
  assert.equal(entryGroupLabel(new Date(2026, 1, 1), "month", new Date(2026, 1, 1)), "Week 1 · 1 Feb");
});
