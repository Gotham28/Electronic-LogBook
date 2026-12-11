/**
 * Pure Psychiatry navigation and loggable-entry helpers.
 *
 * The student sidebar and the log-type registry both read from here. The data comes
 * from `psychiatryNavigation` / `psychiatryPages`; callers gate on
 * `enabledFeatures.psychiatryWorkspace`, never on department identity.
 */

import type * as React from "react";
import { PSYCHIATRY_BASE, psychiatryNavigation, psychiatryPages } from "@workspace/api-zod";
import { Activity, BookOpen, CalendarDays, FileText, Home, LayoutDashboard, Printer, Stethoscope } from "lucide-react";

export const PSYCHIATRY_SHORT_CASES_PATH = `${PSYCHIATRY_BASE}/short-cases`;

export function psychiatrySectionIcon(section: string) {
  if (section === "home") return Home;
  if (["opd", "ward", "postings"].includes(section)) return CalendarDays;
  if (section === "summary") return Printer;
  if (section.startsWith("a_")) return BookOpen;
  if (["short-cases", "long", "proc"].includes(section)) return Stethoscope;
  if (["cl", "emer", "psy", "comm"].includes(section) || section.startsWith("psy-")) return Activity;
  return FileText;
}

export interface PsychiatryLogEntry {
  key: string;
  label: string;
  hint: string;
  group: string;
  href: string;
}

const PSY_LABEL: Record<string, string> = {
  "psy-intervention": "Intervention",
  "psy-assessment": "Assessment",
  "psy-month": "Monthly sign-off",
};

/** Short cases first, followed by the remaining entries in sidebar group order. */
export function psychiatryLogEntries(): PsychiatryLogEntry[] {
  const entries = psychiatryNavigation.flatMap((group) =>
    group.links.flatMap(([key, label]): PsychiatryLogEntry[] => {
      if (key === "short-cases") {
        return [{ key: "short-cases", label, hint: "Add short case", group: group.label, href: PSYCHIATRY_SHORT_CASES_PATH }];
      }
      if (key === "psy") {
        return Object.entries(psychiatryPages)
          .filter(([pageKey]) => pageKey.startsWith("psy-"))
          .map(([pageKey, page]) => ({
            key: pageKey,
            label: `${label} — ${PSY_LABEL[pageKey]}`,
            hint: page.add,
            group: group.label,
            href: `${PSYCHIATRY_BASE}/${pageKey}`,
          }));
      }
      const page = Object.hasOwn(psychiatryPages, key) ? psychiatryPages[key] : undefined;
      return page ? [{ key, label, hint: page.add, group: group.label, href: `${PSYCHIATRY_BASE}/${key}` }] : [];
    }),
  );
  const shortCases = entries.find((entry) => entry.key === "short-cases");
  return shortCases ? [shortCases, ...entries.filter((entry) => entry !== shortCases)] : entries;
}

/** The Psychiatry student's sidebar for the standard app shell. */
export function psychiatryStudentNavigation(): Array<{ title: string; icon: React.ComponentType<{ className?: string }>; href: string }> {
  return [
    { title: "Dashboard", icon: LayoutDashboard, href: "/" },
    ...psychiatryNavigation.flatMap((group) =>
      group.links
        .filter(([key]) => key !== "home")
        .map(([key, label]) => ({
          title: label,
          icon: psychiatrySectionIcon(key),
          href: key === "short-cases" ? PSYCHIATRY_SHORT_CASES_PATH : `${PSYCHIATRY_BASE}/${key}`,
        })),
    ),
    { title: "Older case records", icon: BookOpen, href: "/cases/legacy" },
  ];
}
