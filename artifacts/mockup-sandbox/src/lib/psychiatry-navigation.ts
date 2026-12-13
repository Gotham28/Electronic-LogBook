/**
 * Pure Psychiatry navigation and loggable-entry helpers.
 *
 * The student sidebar and the log-type registry both read from here. The data comes
 * from `psychiatryNavigation` / `psychiatryPages`; callers gate on
 * `enabledFeatures.psychiatryWorkspace`, never on department identity.
 */

import type * as React from "react";
import { PSYCHIATRY_BASE, psychiatryNavigation, psychiatryPages } from "@workspace/api-zod";
import { Activity, BookOpen, ClipboardCheck, CalendarDays, FileText, Home, LayoutDashboard, Printer, Stethoscope } from "lucide-react";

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

/** The project's own art (public/fresh/icon-<key>.png) for a Psychiatry section's (+) tile. */
export function psychiatrySectionArt(section: string): string {
  if (["short-cases", "long"].includes(section)) return "case";
  if (["opd", "ward", "postings"].includes(section)) return "posting";
  if (["cl", "emer", "proc", "comm"].includes(section)) return "procedure";
  if (section === "psy" || section.startsWith("psy-")) return "residents";
  if (section.startsWith("a_")) return "academic";
  if (section === "thesis" || section === "research") return "thesis";
  if (section === "ach") return "certificate";
  return "sections";
}

// Clinical tiles in the (+) sheet: cases together, then logs, then services, then psychology.
const SHEET_ORDER = ["short-cases", "long", "opd", "ward", "cl", "emer", "proc", "comm", "psy-intervention", "psy-assessment", "psy-month"];

/** Sort key for the (+) sheet only; sections not listed keep their sidebar order. */
export function psychiatrySheetRank(section: string): number {
  const index = SHEET_ORDER.indexOf(section);
  return index === -1 ? SHEET_ORDER.length : index;
}

export interface PsychiatryLogEntry {
  key: string;
  label: string;
  hint: string;
  group: string;
  href: string;
  /** A shorter name for the (+) sheet's tiles. */
  shortLabel?: string;
}

// Tile names in the (+) sheet, where "Clinical psychology — Monthly sign-off" does not fit.
const SHORT_LABEL: Record<string, string> = {
  "psy-intervention": "Psychology intervention", "psy-assessment": "Psychology assessment", "psy-month": "Psychology sign-off",
  cl: "Consultation liaison", emer: "Emergencies", a_cp: "Case presentation", a_sem: "Lecture / Seminar", a_cme: "CME & conferences",
};

/** A short name for a section, where its full title is too long for a tile or a list row. */
export const psychiatryShortLabel = (key: string): string | undefined => SHORT_LABEL[key];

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
  for (const entry of entries) if (SHORT_LABEL[entry.key]) entry.shortLabel = SHORT_LABEL[entry.key];
  const shortCases = entries.find((entry) => entry.key === "short-cases");
  return shortCases ? [shortCases, ...entries.filter((entry) => entry !== shortCases)] : entries;
}

/** Where a Psychiatry section opens. */
export function psychiatrySectionHref(key: string) {
  return key === "short-cases" ? PSYCHIATRY_SHORT_CASES_PATH : `${PSYCHIATRY_BASE}/${key}`;
}

/** The three section groups, each opening one page of tiles (see PsychiatryGroupPage). */
export const PSYCHIATRY_GROUPS = [
  { id: "clinical", title: "Clinical", icon: Stethoscope, source: "Clinical" },
  { id: "academics", title: "Academics", icon: BookOpen, source: "Academics" },
  { id: "records", title: "Research & records", icon: FileText, source: "Research & records" },
] as const;

export function psychiatryGroupLinks(groupId: string): Array<{ key: string; label: string; href: string }> {
  const group = PSYCHIATRY_GROUPS.find((item) => item.id === groupId);
  const source = psychiatryNavigation.find((item) => item.label === group?.source);
  const links: ReadonlyArray<readonly [string, string, ...unknown[]]> = source?.links ?? [];
  return links
    .filter(([key]) => key !== "home" && key !== "summary")
    .map(([key, label]) => ({ key, label, href: psychiatrySectionHref(key) }));
}

/**
 * The Psychiatry student's sidebar: Dashboard, three groups and the summary. Each group item
 * stays highlighted on its own section pages, so the sidebar never needs one link per section.
 */
export function psychiatryStudentNavigation(): Array<{ title: string; icon: React.ComponentType<{ className?: string }>; href: string; activePaths?: string[] }> {
  return [
    { title: "Dashboard", icon: LayoutDashboard, href: "/" },
    ...PSYCHIATRY_GROUPS.map((group) => ({
      title: group.title,
      icon: group.icon,
      href: `${PSYCHIATRY_BASE}/group/${group.id}`,
      activePaths: psychiatryGroupLinks(group.id).map((link) => link.href),
    })),
    // Faculty marks and quarterly appraisals: residents see them here; they stay out of the printed report.
    { title: "Assessments", icon: ClipboardCheck, href: "/assessments" },
    { title: "Summary & print", icon: Printer, href: `${PSYCHIATRY_BASE}/summary` },
  ];
}
