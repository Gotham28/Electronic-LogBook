import assert from "node:assert/strict";
import test from "node:test";
import {
  Award,
  CalendarDays,
  ClipboardCheck,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Presentation,
  Stethoscope,
} from "lucide-react";
import { physiologyLogbook } from "../../../lib/api-zod/src/logbook-profiles/physiology.ts";
import { voiceLogFieldSchemaFor } from "../../../lib/api-zod/src/voice-log-field-schemas.ts";
import type { DepartmentConfig } from "../src/lib/department-context.tsx";
import { profileNavigation } from "../src/lib/academic-navigation.ts";
import {
  LOG_TYPE_ROUTE_ACTIONS,
  studentLogTypes,
  type LogTypeIcon,
  type LogTypeNavigationEntry,
} from "../src/lib/log-types.ts";

function makeConfig(enabledFeatures: Record<string, boolean> = {}): DepartmentConfig {
  return {
    requiredCases: null,
    requiredProcedures: null,
    requiredAcademic: null,
    enabledFeatures,
  };
}

test("default config yields expected log types in nav order with milestone expansion", () => {
  const navigation: LogTypeNavigationEntry[] = [
    { title: "Dashboard", href: "/", icon: LayoutDashboard },
    { title: "Postings & Rotations", href: "/postings", icon: CalendarDays },
    { title: "Case Logs", href: "/cases", icon: FileText },
    { title: "Procedure Logs", href: "/procedures", icon: Stethoscope },
    { title: "Academic Activities", href: "/academics", icon: GraduationCap },
    { title: "Assessments", href: "/assessments", icon: ClipboardCheck },
    { title: "Thesis & Certifications", href: "/milestones", icon: Award },
  ];

  const items = studentLogTypes({
    config: makeConfig({}),
    navigation,
    academics: [{ value: "Seminar" }],
  });

  assert.deepEqual(
    items.map((item) => item.id),
    ["posting", "case", "procedure", "/academics", "milestone-thesis", "milestone-certification"],
  );
  assert.equal(items[4].label, "Thesis & Certifications — Thesis");
  assert.equal(items[5].label, "Thesis & Certifications — Certification");
  assert.equal(items[0].icon, CalendarDays);
  assert.equal(items[1].icon, FileText);
  assert.equal(items[2].icon, Stethoscope);
  assert.equal(items[3].icon, GraduationCap);
  assert.equal(items[4].icon, FileText);
  assert.equal(items[5].icon, Award);
  assert.equal(items[1].createHref, "/cases?create=case");

  assert.deepEqual(
    items.map((item) => [item.id, item.fieldSchema?.fields.map((field) => field.key)]),
    [
      ["posting", ["ward", "startDate", "endDate"]],
      ["case", [
        "date", "patientUhid", "age", "gender", "category", "sampleProcessing",
        "medicalSummary", "chiefComplaints", "history", "examination", "investigations",
        "diagnosis", "differentialDiagnosis", "management", "outcome", "learningPoints",
      ]],
      ["procedure", [
        "date", "group", "procedureName", "patientUhid", "diagnosis", "sex", "age",
        "setting", "experience",
      ]],
      ["/academics", ["date", "type", "presentationType", "topic", "description"]],
      ["milestone-thesis", [
        "thesisTitle", "protocolSubmissionDate", "iecClearanceDate",
        "dataCollectionStartDate", "dataCollectionEndDate", "submissionDate",
      ]],
      ["milestone-certification", ["title", "provider", "issueDate", "expiryDate"]],
    ],
  );
  for (const item of items.filter((entry) => entry.source === "core")) {
    assert.ok(item.fieldSchema, `${item.id} has no field schema`);
    assert.deepEqual(item.fieldSchema, voiceLogFieldSchemaFor(item.id));
  }
  assert.deepEqual(
    items.map((item) => [item.id, item.source]),
    [
      ["posting", "core"],
      ["case", "core"],
      ["procedure", "core"],
      ["/academics", "academic"],
      ["milestone-thesis", "core"],
      ["milestone-certification", "core"],
    ],
  );
  assert.ok(Object.isFrozen(LOG_TYPE_ROUTE_ACTIONS));
});

test("hidden cases and procedures with split thesis and certifications omit cases, procedures, and milestones", () => {
  const navigation: LogTypeNavigationEntry[] = [
    { title: "Dashboard", href: "/", icon: LayoutDashboard },
    { title: "Postings & Rotations", href: "/postings", icon: CalendarDays },
    { title: "Academic Activities", href: "/academics", icon: GraduationCap },
    { title: "Assessments", href: "/assessments", icon: ClipboardCheck },
    { title: "Thesis", href: "/thesis", icon: FileText },
    { title: "Certifications", href: "/certifications", icon: Award },
  ];

  const items = studentLogTypes({
    config: makeConfig({
      hideCaseLogs: true,
      hideProcedureLogs: true,
      splitThesisAndCertifications: true,
    }),
    navigation,
    academics: [{ value: "Seminar" }],
  });

  assert.equal(items.some((item) => item.id === "case" || item.id === "procedure"), false);
  assert.equal(items.some((item) => item.id.startsWith("milestone-")), false);
  assert.deepEqual(items.map((item) => item.id), ["posting", "/academics", "thesis", "certification"]);
  assert.equal(items[2].createHref, "/thesis?create=thesis");
  assert.equal(items[2].icon, FileText);
  assert.equal(items[3].createHref, "/certifications?create=certification");
  assert.equal(items[3].icon, Award);
});

test("split flag off drops /thesis even when present in navigation", () => {
  const navigation: LogTypeNavigationEntry[] = [
    { title: "Dashboard", href: "/", icon: LayoutDashboard },
    { title: "Thesis", href: "/thesis", icon: FileText },
  ];

  const items = studentLogTypes({
    config: makeConfig({}),
    navigation,
  });

  assert.equal(items.some((item) => item.id === "thesis" || item.href === "/thesis"), false);
  assert.deepEqual(items, []);
});

test("academic profile resolves category routes and related pages without case logs", () => {
  const profileNav = profileNavigation(physiologyLogbook);
  assert.ok(profileNav);

  const iconMap: Record<string, LogTypeIcon> = {
    dashboard: LayoutDashboard,
    teaching: GraduationCap,
    practicals: Stethoscope,
    research: Presentation,
    assessments: ClipboardCheck,
    daily: CalendarDays,
    certifications: Award,
  };
  const navigation: LogTypeNavigationEntry[] = profileNav.map((entry) => ({
    href: entry.href,
    title: entry.title,
    icon: iconMap[entry.icon] ?? FileText,
  }));

  const items = studentLogTypes({
    config: makeConfig({}),
    navigation,
    academicLogbook: physiologyLogbook,
  });

  const categoryHrefs = new Set(
    (physiologyLogbook.navigationCategories ?? []).map((category) => `/academics/${category.id}`),
  );
  const relatedHrefs = new Set(
    (physiologyLogbook.navigationCategories ?? []).flatMap((category) =>
      (category.relatedPages ?? []).map((page) => page.href),
    ),
  );

  assert.ok(items.length > 0);
  for (const item of items) {
    assert.ok(
      item.href === "/certifications" || categoryHrefs.has(item.href) || relatedHrefs.has(item.href),
      `Unexpected href in academic profile log types: ${item.href}`,
    );
    assert.equal(item.source, item.href.startsWith("/academics/") ? "academic" : "core");
  }
  assert.equal(items.some((item) => item.href === "/cases" || item.id === "case"), false);
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);

  const postingItem = items.find((item) => item.href === "/postings");
  assert.ok(postingItem);
  assert.equal(postingItem.icon, Stethoscope);

  const thesisItem = items.find((item) => item.href === "/thesis");
  assert.ok(thesisItem);
  assert.equal(thesisItem.icon, Presentation);
});

test("missing config returns an empty array", () => {
  const navigation: LogTypeNavigationEntry[] = [
    { title: "Case Logs", href: "/cases", icon: FileText },
  ];

  assert.deepEqual(studentLogTypes({ config: null, navigation }), []);
  assert.deepEqual(studentLogTypes({ config: undefined, navigation }), []);
});

test("duplicate navigation routes are deduplicated keeping the first occurrence", () => {
  const navigation: LogTypeNavigationEntry[] = [
    { title: "Case Logs", href: "/cases", icon: FileText },
    { title: "Duplicate Case Logs", href: "/cases", icon: Stethoscope },
  ];

  const items = studentLogTypes({
    config: makeConfig({}),
    navigation,
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].id, "case");
  assert.equal(items[0].label, "Case Logs");
  assert.equal(items[0].icon, FileText);
});

test("studentLogTypes is pure and does not mutate input arrays or config", () => {
  const enabledFeatures = Object.freeze({});
  const config = Object.freeze(makeConfig(enabledFeatures));
  const navigation = Object.freeze([
    Object.freeze({ title: "Case Logs", href: "/cases", icon: FileText }),
    Object.freeze({ title: "Academic Activities", href: "/academics", icon: GraduationCap }),
  ]);
  const academics = Object.freeze([Object.freeze({ value: "Seminar" })]);

  const navSnapshot = navigation.map((entry) => ({ ...entry }));
  const academicsSnapshot = academics.map((entry) => ({ ...entry }));

  const first = studentLogTypes({ config, navigation, academics });
  const second = studentLogTypes({ config, navigation, academics });

  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.deepEqual(navigation, navSnapshot);
  assert.deepEqual(academics, academicsSnapshot);
});
