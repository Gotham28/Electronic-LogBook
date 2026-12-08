import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import {
  forensicLogbook, physiologyLogbook, readAcademicRecord, writeAcademicRecord,
  academicSectionForRecord, academicSectionName, validateAcademicRecord,
  type AcademicLogbookSection,
} from "@workspace/api-zod";
import { setup, request, accounts, departmentIds } from "./support.js";
import { db, engine, departmentsTable, departmentConfigsTable, academicLogsTable } from "./database.js";
import { academicLogbookForDepartment } from "../src/lib/academic-logbook.js";
import { departmentTemplateSchema } from "../src/lib/department-template.js";

// In-process PGlite database test suite for Forensic Medicine academic logbook profile.
let runtime: Awaited<ReturnType<typeof setup>>;
let editableLogId: number;
const owner = () => accounts.student2;
const path = () => `/students/${owner().studentId}/academic-logs`;

function payload(section: AcademicLogbookSection) {
  const values: Record<string, string> = {};
  for (const field of section.fields) {
    if (!field.required) continue;
    values[field.key] = field.type === "select" ? field.options![0]
      : field.type === "date" ? "2026-10-17"
      : field.type === "number" ? "50" : "Synthetic training activity";
  }
  return {
    activityType: section.value,
    topic: "Synthetic training activity",
    date: "2026-10-10",
    supervisorId: accounts.faculty2.id,
    presentationType: section.participation?.[0] ?? null,
    description: writeAcademicRecord(section.years[0], values, "Synthetic notes"),
  };
}

before(async () => {
  runtime = await setup();
  await db.update(departmentsTable).set({ name: "Forensic Medicine", code: "FOR" }).where(eq(departmentsTable.id, departmentIds[2]));
  // Profile is activated strictly via stored configuration, never by name or code.
  await db.update(departmentConfigsTable).set({ academicLogbookProfile: "forensic" }).where(eq(departmentConfigsTable.departmentId, departmentIds[2]));
  // Mirror test department:
  await db.update(departmentsTable).set({
    name: "Forensic Medicine (Test)",
    code: "TEST-FOR",
    isTest: true,
    configSourceDepartmentId: departmentIds[2],
  }).where(eq(departmentsTable.id, departmentIds[0]));

  const result = await request(runtime.base, path(), owner(), "POST", payload(forensicLogbook.sections[0]));
  assert.equal(result.status, 201);
  editableLogId = result.body.id;
});

after(async () => {
  if (runtime) await new Promise<void>((resolve) => runtime.server.close(() => resolve()));
  await engine.close();
});

test("the stored academic_logbook_profile activates 'forensic'; department name or code does not", () => {
  assert.equal(academicLogbookForDepartment({ academicLogbookProfile: "forensic" }), forensicLogbook);
  assert.equal(academicLogbookForDepartment({ academicLogbookProfile: "physiology" }), physiologyLogbook);
  assert.equal(academicLogbookForDepartment({ academicLogbookProfile: null }), null);
  assert.equal(academicLogbookForDepartment({ academicLogbookProfile: "unknown" }), null);
  assert.equal(academicLogbookForDepartment({ name: "Forensic Medicine", code: "FOR" } as any), null);
});

test("forensic profile contains 2 active sections across years 1-3, no navigationCategories, and 15 legacySections", async () => {
  assert.equal(forensicLogbook.sections.length, 2);
  for (const year of [1, 2, 3]) {
    assert.equal(forensicLogbook.sections.filter((s) => s.years.includes(year)).length, 2);
  }
  assert.deepEqual(forensicLogbook.sections.map((s) => s.value), [
    "Medicolegal Autopsies attended",
    "Scene examination / site autopsy",
  ]);
  assert.equal(forensicLogbook.navigationCategories, undefined);

  const expectedLegacySections = [
    "Experience before PG",
    "Dissertation / Research work",
    "UG teaching",
    "Seminars / symposia",
    "Journal clubs",
    "Autopsy case presentation",
    "Practical examinations",
    "Court duty / appearance",
    "Other medicolegal works",
    "Clinical forensic medicine (living persons)",
    "Laboratory work / experiments",
    "Interdepartmental academic participation",
    "Contribution to department museum",
    "Departmental meetings",
    "Miscellaneous",
  ];
  const legacySections = forensicLogbook.legacySections ?? [];
  assert.equal(legacySections.length, 15);
  assert.deepEqual(legacySections.map((s) => s.value), expectedLegacySections);

  for (const legacySection of legacySections) {
    const legacyDescription = writeAcademicRecord(1, {}, "Historical entry");
    const resolved = academicSectionForRecord(forensicLogbook, legacySection.value, legacyDescription);
    assert.ok(resolved, `Legacy section "${legacySection.value}" resolves via academicSectionForRecord`);
    assert.equal(resolved.value, legacySection.value);
    assert.equal(
      academicSectionName(forensicLogbook, legacySection.value),
      legacySection.name ?? legacySection.value,
    );
    assert.equal(
      validateAcademicRecord(resolved, legacyDescription, "2026-10-10", legacySection.participation?.[0]),
      null,
    );
  }

  const legacyLogPayload = payload(legacySections[0]);
  const [historicalRow] = await db.insert(academicLogsTable).values({
    studentId: owner().studentId!,
    activityType: legacyLogPayload.activityType,
    topic: "Historical PG experience",
    date: "2025-06-15",
    supervisorId: accounts.faculty2.id,
    description: legacyLogPayload.description,
    status: "pending",
  }).returning();

  const patchHistorical = await request(
    runtime.base,
    `${path()}/${historicalRow.id}`,
    owner(),
    "PATCH",
    { topic: "Historical PG experience (updated)" },
  );
  assert.equal(patchHistorical.status, 200);
  assert.equal(patchHistorical.body.topic, "Historical PG experience (updated)");
});

test("forensic department template passes departmentTemplateSchema validation", async () => {
  const fileUrl = new URL("../scripts/department-templates/forensic.json", import.meta.url);
  const raw = await readFile(fileUrl, "utf8");
  const parsed = departmentTemplateSchema.safeParse(JSON.parse(raw));
  assert.ok(parsed.success, `Template errors: ${parsed.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`);
  assert.equal(parsed.data.features.hideCaseLogs, true);
  assert.equal(parsed.data.features.hideProcedureLogs, true);
  assert.equal(parsed.data.features.clinicalWorks, false);
  assert.equal(parsed.data.features.radiologyFields, false);
  assert.equal(parsed.data.features.attendedConferences, true);
  assert.equal(parsed.data.features.conferenceLevels, true);
  assert.equal(parsed.data.features.monthlyAssessment, true);
  assert.equal(parsed.data.features.summaryPage, true);
  assert.ok(parsed.data.catalog.some((c) => c.kind === "posting" && c.name === "Forensic Science Laboratory"));
  assert.ok(parsed.data.catalog.some((c) => c.kind === "posting" && c.name === "Finger Print Bureau"));
  assert.ok(parsed.data.catalog.some((c) => c.kind === "posting" && c.name === "Chemical Examiners Laboratory"));
  assert.ok(parsed.data.catalog.some((c) => c.kind === "posting" && c.name === "Interdepartmental"));
  assert.ok(!parsed.data.catalog.some((c) => c.kind === "clinical_work_category"));
  assert.ok(parsed.data.catalog.some((c) => c.kind === "competency_level" && c.name === "Observed"));
  assert.deepEqual(parsed.data.postingSchedule, []);
});

test("student can create and PATCH a workshop conference log and invalid conferenceType returns 400", async () => {
  const confBase = `/students/${owner().studentId}/conference-logs`;
  const created = await request(runtime.base, confBase, owner(), "POST", {
    supervisorId: accounts.faculty2.id,
    conferenceName: "Forensic Toxicology Workshop",
    conferenceType: "workshop",
    level: "National",
    role: "attended",
    date: "2026-11-12",
    location: "Kannur",
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.conferenceType, "workshop");

  const updated = await request(runtime.base, `${confBase}/${created.body.id}`, owner(), "PATCH", {
    conferenceName: "Forensic Toxicology National Workshop",
    conferenceType: "workshop",
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.conferenceName, "Forensic Toxicology National Workshop");
  assert.equal(updated.body.conferenceType, "workshop");

  const invalidCreate = await request(runtime.base, confBase, owner(), "POST", {
    conferenceName: "Invalid Type Event",
    conferenceType: "invalid-type",
    role: "attended",
    date: "2026-11-12",
  });
  assert.equal(invalidCreate.status, 400);

  const invalidPatch = await request(runtime.base, `${confBase}/${created.body.id}`, owner(), "PATCH", {
    conferenceType: "invalid-type",
  });
  assert.equal(invalidPatch.status, 400);
});

test("Forensic Medicine and its test department inherit identical forms", async () => {
  const real = await request(runtime.base, `/departments/${departmentIds[2]}/catalog`, owner());
  const mirror = await request(runtime.base, `/departments/${departmentIds[0]}/catalog`, accounts.student0);
  assert.equal(real.status, 200);
  assert.equal(mirror.status, 200);
  assert.deepEqual(real.body.academicLogbook, forensicLogbook);
  assert.deepEqual(mirror.body.academicLogbook, real.body.academicLogbook);
});

test("other departments retain their academic options and cannot use Forensic sections", async () => {
  const catalog = await request(runtime.base, `/departments/${departmentIds[1]}/catalog`, accounts.student1);
  assert.equal(catalog.body.academicLogbook, null);

  // Student in department 1 can log generic academic activities:
  const result = await request(runtime.base, `/students/${accounts.student1.studentId}/academic-logs`, accounts.student1, "POST", {
    activityType: "discussion-1",
    topic: "Synthetic discussion",
    date: "2026-10-10",
    supervisorId: accounts.faculty1.id,
    description: "Synthetic description",
  });
  assert.equal(result.status, 201);

  // Student in department 1 cannot use Forensic-specific profile sections:
  const forbidden = await request(runtime.base, `/students/${accounts.student1.studentId}/academic-logs`, accounts.student1, "POST", {
    ...payload(forensicLogbook.sections[0]),
    supervisorId: accounts.faculty1.id,
  });
  assert.equal(forbidden.status, 400, "different department cannot use Forensic profile");
});

test("every forensic section can be saved and read back with typed details", async () => {
  const ids: number[] = [];
  for (const section of forensicLogbook.sections) {
    const body = payload(section);
    const result = await request(runtime.base, path(), owner(), "POST", body);
    assert.equal(result.status, 201, `Failed saving section: ${section.value}`);
    const { sectionSnapshot, ...stored } = readAcademicRecord(result.body.description)!;
    assert.deepEqual(stored, readAcademicRecord(body.description));
    assert.deepEqual(sectionSnapshot, section);
    assert.equal(result.body.status, "pending");
    ids.push(result.body.id);
  }
  const logs = await request(runtime.base, `/students/${owner().studentId}/logs`, owner());
  assert.equal(logs.status, 200);
  assert.ok(ids.every((id) => logs.body.academicLogs.some((log: { id: number }) => log.id === id)));
});

// AGENTS.md §11 evidence standard: 401, 403, 200, 404
test("PATCH academic log - 401 unauthenticated", async () => {
  const result = await request(runtime.base, `${path()}/${editableLogId}`, undefined, "PATCH", { topic: "Updated topic" });
  assert.equal(result.status, 401);
});

test("PATCH academic log - 403 wrong owner", async () => {
  const result = await request(runtime.base, `${path()}/${editableLogId}`, accounts.student1, "PATCH", { topic: "Updated topic" });
  assert.equal(result.status, 403);
});

test("PATCH academic log - 200 correct owner", async () => {
  const result = await request(runtime.base, `${path()}/${editableLogId}`, owner(), "PATCH", { topic: "Updated topic by owner" });
  assert.equal(result.status, 200);
  assert.equal(result.body.topic, "Updated topic by owner");
});

test("PATCH academic log - 404 nonexistent log", async () => {
  const result = await request(runtime.base, `${path()}/99999999`, owner(), "PATCH", { topic: "Updated topic" });
  assert.equal(result.status, 404);
});

test("faculty review queue shows forensic activity and verifies successfully", async () => {
  const queue = await request(runtime.base, `/professors/${accounts.faculty2.id}/review-queue`, accounts.faculty2);
  assert.equal(queue.status, 200);
  const item = queue.body.pendingReviews.find((log: { dbId: number; logType: string }) => log.dbId === editableLogId && log.logType === "academic");
  assert.ok(item, "Pending review item exists");
  assert.equal(item.activityType, forensicLogbook.sections[0].value);

  const review = await request(runtime.base, `/logs/academic/${editableLogId}/review`, accounts.faculty2, "PATCH", { status: "verified" });
  assert.equal(review.status, 200);

  // Verified log cannot be modified by student:
  const editAttempt = await request(runtime.base, `${path()}/${editableLogId}`, owner(), "PATCH", { topic: "Changed after verification" });
  assert.equal(editAttempt.status, 400);
});
