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
  logTypeCreateHref,
  studentLogTypes,
  type LogTypeIcon,
  type LogTypeNavigationEntry,
} from "../src/lib/log-types.ts";
import { psychiatryStudentNavigation } from "../src/lib/psychiatry-navigation.ts";

test("training book adds only resident registers and leaves demo unchanged", () => {
  const config = makeConfig({ trainingBook: true });
  const entries = studentLogTypes({ config, navigation: [] });
  assert.equal(entries.length, 21);
  assert.equal(new Set(entries.map(e => e.href)).size, 21);
  assert.ok(entries.every(e => e.createHref.endsWith("/new") && e.fieldSchema));
  assert.ok(entries.some(e => e.href === "/training-book/cases/new"));
  assert.ok(!entries.some(e => /report|marks|attendance|appraisal/.test(e.href)));
  assert.deepEqual(studentLogTypes({ config, demoMode: true, navigation: [] }), []);
  assert.deepEqual(studentLogTypes({ config: makeConfig(), navigation: [] }), []);
});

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

// Short cases first, then the order of `psychiatryNavigation`, with "psy" expanded into its three pages.
const PSYCHIATRY_KEYS = [
  "short-cases", "opd", "ward", "long", "cl", "emer", "psy-intervention", "psy-assessment", "psy-month", "comm", "proc",
  "a_cp", "a_sem", "a_jc", "a_ug", "a_intern", "a_cme", "thesis", "research", "ach", "rem",
];

function psychiatryItems() {
  const navigation: LogTypeNavigationEntry[] = [
    { title: "Dashboard", href: "/", icon: LayoutDashboard },
    { title: "Case Logs", href: "/cases", icon: FileText },
    { title: "Procedure Logs", href: "/procedures", icon: Stethoscope },
    { title: "Academic Activities", href: "/academics", icon: GraduationCap },
  ];
  return studentLogTypes({
    config: makeConfig({ psychiatryWorkspace: true }),
    navigation,
    academics: [{ value: "Seminar" }],
  });
}

test("psychiatry flag replaces core items with the 21 Psychiatry entry types", () => {
  const items = psychiatryItems();

  assert.equal(items.length, 21);
  assert.deepEqual(items.map((item) => item.id), PSYCHIATRY_KEYS.map((key) => `psychiatry:${key}`));
  for (const item of items) {
    assert.equal(item.source, "psychiatry");
    assert.equal(item.action, "psychiatry-entry");
    assert.equal(item.createHref, `${item.href}/new`);
    assert.equal(item.fieldSchema, null);
    assert.equal(`psychiatry:${item.psychiatrySection}`, item.id);
  }
  assert.equal(items.some((item) => item.source === "core" || item.source === "academic"), false);
});

test("psychiatry items keep their routes", () => {
  const byKey = new Map(psychiatryItems().map((item) => [item.psychiatrySection, item]));

  assert.equal(byKey.get("short-cases")?.href, "/psychiatry/short-cases");
  assert.equal(byKey.get("psy-month")?.href, "/psychiatry/psy-month");
  assert.equal(byKey.get("psy-month")?.createHref, "/psychiatry/psy-month/new");
  assert.equal(byKey.get("opd")?.hint, "Add OPD month");
  assert.equal(byKey.get("opd")?.group, "Clinical");
  assert.equal(byKey.get("a_cp")?.group, "Academics");
  assert.equal(byKey.get("rem")?.group, "Research & records");
});

test("flag off or missing yields no psychiatry items", () => {
  const navigation: LogTypeNavigationEntry[] = [
    { title: "Case Logs", href: "/cases", icon: FileText },
  ];

  for (const config of [makeConfig(), makeConfig({ psychiatryWorkspace: false })]) {
    const items = studentLogTypes({ config, navigation });
    assert.deepEqual(items.map((item) => item.id), ["case"]);
    assert.equal(items.some((item) => item.source === "psychiatry"), false);
  }
});

test("psychiatry ids are unique", () => {
  const items = psychiatryItems();
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
});

test("psychiatryStudentNavigation keeps the sidebar short: Dashboard, three groups, assessments and the summary", () => {
  const items = psychiatryStudentNavigation();
  assert.deepEqual(items.map((item) => item.href), ["/", "/psychiatry/group/clinical", "/psychiatry/group/academics", "/psychiatry/group/records", "/assessments", "/psychiatry/summary"]);
  // Every section page still highlights its group.
  const grouped = items.flatMap((item) => item.activePaths ?? []);
  for (const href of ["/psychiatry/short-cases", "/psychiatry/opd", "/psychiatry/a_sem", "/psychiatry/postings", "/psychiatry/thesis"]) {
    assert.ok(grouped.includes(href), `missing ${href}`);
  }
  assert.equal(grouped.includes("/cases/legacy"), false);
});

test("logTypeCreateHref opens /new for Psychiatry and a create intent otherwise", () => {
  assert.equal(logTypeCreateHref("/psychiatry/opd", "psychiatry-entry"), "/psychiatry/opd/new");
  assert.equal(logTypeCreateHref("/cases", "case"), "/cases?create=case");
});
