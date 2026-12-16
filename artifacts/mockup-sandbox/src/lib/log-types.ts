/**
 * Pure registry of student loggable types.
 *
 * The mobile (+) sheet, Logbook filters (R2), Mochi write (R4, via `fieldSchema`),
 * and quick re-log (R9) all read from this module. Psychiatry log types (R7, the
 * `"psychiatry"` source) are implemented here, switched on only by
 * `enabledFeatures.psychiatryWorkspace`. Department differences belong in `DepartmentConfig`,
 * `academics`, and `AcademicLogbookProfile` — never in branches on department identity.
 */

import type * as React from "react";
import { bookRegisters, voiceLogFieldSchemaFor } from "@workspace/api-zod";
import { Award, FileText } from "lucide-react";
import type { AcademicLogbookProfile } from "@/lib/academic-logbook";
import type { DepartmentConfig } from "@/lib/department-context";
import { buildCreateIntentHref, isLogCreateEligible, type LogCreateActionId } from "@/lib/log-create-navigation";
import { psychiatryLogEntries, psychiatrySectionArt, psychiatrySectionIcon } from "@/lib/psychiatry-navigation";

export type LogTypeIcon = React.ComponentType<{ className?: string }>;
/** Where a log type comes from. "psychiatry" = Psychiatry workspace entry types (R7). */
export type LogTypeSource = "core" | "academic" | "psychiatry";
/** Slot for R4 (Mochi write). Kinds mirror PsychiatryField's core kinds; R4/R7 may extend. */
export type LogTypeFieldKind = "text" | "textarea" | "date" | "month" | "number" | "select" | "radio" | "chips";
export interface LogTypeFieldDefinition {
  key: string;
  label: string;
  kind: LogTypeFieldKind;
  choices?: readonly string[];
  optional?: boolean;
  maxLength?: number;
}
export interface LogTypeFieldSchema {
  readonly fields: readonly LogTypeFieldDefinition[];
}
export interface LogTypeItem {
  id: string;            // identical to today's MobileAddLogOption.id values
  label: string;         // the nav title (already resolved through department labels)
  href: string;          // the page route
  action: LogCreateActionId;
  icon: LogTypeIcon;
  createHref: string;    // buildCreateIntentHref(href, action), the ?create= intent URL
  source: LogTypeSource; // "academic" when action === "academic", else "core"
  fieldSchema: LogTypeFieldSchema | null; // always null in R1; R4 fills it
  // The next three are set only on Psychiatry items.
  group?: string; // (+) sheet group heading
  shortLabel?: string; // the (+) sheet tile's label, when the full label is too long for a tile
  hint?: string; // action text, e.g. "Add OPD month"
  art?: string; // public/fresh/icon-<art>.png key for the (+) sheet tile
  psychiatrySection?: string; // /api/psychiatry entries "section" key, for Logbook filters (R2)
}
export interface LogTypeNavigationEntry {
  href: string;
  title: string;
  icon: LogTypeIcon;
}
export interface StudentLogTypeInput {
  config: DepartmentConfig | null | undefined;
  /** The student navigation list in display order (navigationForRole("Student", ...) after the custom order). */
  navigation: readonly LogTypeNavigationEntry[];
  demoMode?: boolean;
  academicLogbook?: AcademicLogbookProfile | null;
  academics?: ReadonlyArray<{ value: string }>;
  clinicalWorkCategoriesCount?: number;
}

/** Exact page routes that open one create form. Academic routes are handled separately. */
export const LOG_TYPE_ROUTE_ACTIONS: Readonly<Record<string, LogCreateActionId>> = Object.freeze({
  "/cases": "case",
  "/procedures": "procedure",
  "/clinical-works": "clinical-work",
  "/conferences": "conference",
  "/postings": "posting",
  "/awards": "award",
  "/certifications": "certification",
  "/thesis": "thesis",
});

const SKIPPED_ROUTES = new Set(["/", "/dashboard", "/assessments", "/summary"]);

/** The URL that opens a log type's create form. */
export function logTypeCreateHref(href: string, action: LogCreateActionId): string {
  return action === "psychiatry-entry" ? `${href}/new` : buildCreateIntentHref(href, action);
}

/**
 * Derive the eligible, deduplicated list of student log types in navigation display order.
 */
export function studentLogTypes(input: StudentLogTypeInput): LogTypeItem[] {
  const {
    config,
    navigation,
    demoMode = false,
    academicLogbook,
    academics = [],
    clinicalWorkCategoriesCount = 0,
  } = input;
  if (!config) return [];
  if (!demoMode && config.enabledFeatures?.trainingBook === true) {
    return bookRegisters.filter(section => !section.staff).map(section => ({
      id: "register-" + section.id, label: section.title, icon: FileText, action: "academic",
      href: "/training-book/" + section.id + "/new", createHref: "/training-book/" + section.id + "/new",
      source: "academic", fieldSchema: voiceLogFieldSchemaFor("academic"),
    }));
  }
  if (config.enabledFeatures?.psychiatryWorkspace === true) {
    return psychiatryLogEntries().map((entry) => ({
      id: `psychiatry:${entry.key}`, label: entry.label, href: entry.href,
      action: "psychiatry-entry" as const, icon: psychiatrySectionIcon(entry.key),
      createHref: logTypeCreateHref(entry.href, "psychiatry-entry"),
      source: "psychiatry" as const, fieldSchema: null,
      group: entry.group, hint: entry.hint, psychiatrySection: entry.key, shortLabel: entry.shortLabel,
      art: psychiatrySectionArt(entry.key),
    }));
  }

  const items: LogTypeItem[] = [];
  const seenIds = new Set<string>();

  const tryPush = (
    id: string,
    label: string,
    href: string,
    action: LogCreateActionId,
    icon: LogTypeIcon,
  ) => {
    if (!isLogCreateEligible({
      action,
      targetPath: href,
      isStudent: true,
      config,
      demoMode,
      academicLogbook,
      academics,
      clinicalWorkCategoriesCount,
    })) {
      return;
    }
    if (seenIds.has(id)) return;
    seenIds.add(id);
    items.push({
      id,
      label,
      href,
      action,
      icon,
      createHref: logTypeCreateHref(href, action),
      source: action === "academic" ? "academic" : "core",
      fieldSchema: voiceLogFieldSchemaFor(action),
    });
  };

  const addForRoute = (href: string, title: string, icon: LogTypeIcon) => {
    if (SKIPPED_ROUTES.has(href)) return;
    if (Object.prototype.hasOwnProperty.call(LOG_TYPE_ROUTE_ACTIONS, href)) {
      const action = LOG_TYPE_ROUTE_ACTIONS[href];
      tryPush(action, title, href, action, icon);
      return;
    }
    if (href === "/academics" || href.startsWith("/academics/")) {
      tryPush(href, title, href, "academic", icon);
      return;
    }
    if (href === "/milestones") {
      tryPush("milestone-thesis", `${title} — Thesis`, href, "milestone-thesis", FileText);
      tryPush("milestone-certification", `${title} — Certification`, href, "milestone-certification", Award);
    }
  };

  for (const item of navigation) {
    addForRoute(item.href, item.title, item.icon);
    if (item.href.startsWith("/academics/") && academicLogbook) {
      const categoryId = item.href.slice("/academics/".length);
      const category = academicLogbook.navigationCategories?.find((c) => c.id === categoryId);
      for (const related of category?.relatedPages ?? []) {
        addForRoute(related.href, related.title, item.icon);
      }
    }
  }

  return items;
}
