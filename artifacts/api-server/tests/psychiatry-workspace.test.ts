import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { findIcd11Chapter06Diagnosis, icd11Chapter06Diagnoses, psychiatryActivityLabel, psychiatryFieldVisible, psychiatryPages, psychiatryPresentedByMe, psychiatrySessionTitle, searchIcd11Chapter06Diagnoses, SHORT_CASE_CATEGORY, psychiatryNavigation } from "@workspace/api-zod";
import { caseLogsTable, db, departmentConfigsTable, engine, psychiatryAttendeesTable, psychiatryEntriesTable, psychiatryUnitChiefsTable, studentsTable, usersTable } from "./database.js";
import { accounts, departmentIds, request, setup, type Account } from "./support.js";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => {
  runtime = await setup();
  for (const departmentId of departmentIds.slice(0, 2)) {
    await db.update(departmentConfigsTable).set({ enabledFeatures: { psychiatryWorkspace: true } }).where(eq(departmentConfigsTable.departmentId, departmentId));
  }
  await db.insert(psychiatryUnitChiefsTable).values([
    { departmentId: departmentIds[0], unit: "Unit 1", userId: accounts.faculty0.id, updatedBy: accounts.hod0.id },
    { departmentId: departmentIds[0], unit: "Unit 2", userId: accounts.faculty20.id, updatedBy: accounts.hod0.id },
  ]);
});
after(async () => {
  if (runtime) await new Promise<void>((resolve) => runtime.server.close(() => resolve()));
  await engine.close();
});

async function evidence(label: string, path: string, caller: Account | undefined, body: unknown, expected: number, method: "PATCH" | "GET" | "POST" = "PATCH") {
  const result = await request(runtime.base, path, caller, method, body);
  console.log(JSON.stringify({ case: label, request: `${method} /api${path}`, response: { status: result.status, body: result.body } }));
  assert.equal(result.status, expected);
  return result;
}

const row = { diagnosisCode: "6A70", medical: "", count: 3, visit: "Fresh", location: "OPD", tags: ["Adult psychiatry"], department: "Medicine", icu: "" };

test("all 858 Chapter 06 codes retain WHO hierarchy and are searchable", () => {
  assert.equal(icd11Chapter06Diagnoses.length, 858);
  assert.equal(new Set(icd11Chapter06Diagnoses.map(({ code }) => code)).size, 858);
  assert.equal(icd11Chapter06Diagnoses.every(({ uri, parents, title }) => uri && title && Array.isArray(parents)), true);
  assert.equal(searchIcd11Chapter06Diagnoses("6a7").length, 26);
  assert.equal(searchIcd11Chapter06Diagnoses("6A70")[0].title, "Single episode depressive disorder");
  assert.ok(searchIcd11Chapter06Diagnoses("depressive disorder").some(({ code }) => code === "6A70"));
  assert.ok(findIcd11Chapter06Diagnosis("6A01.20")!.parents.some((group) => group.startsWith("6A01.2")));
  assert.equal(findIcd11Chapter06Diagnosis("7B2Y"), undefined);
  assert.equal(psychiatryNavigation.flatMap(({ links }) => [...links]).length, 22);
});

test("monthly log is private, unique, revision-checked and signed by the assigned reviewer", async () => {
  const { base } = runtime;
  const section = "/psychiatry/entries/opd";
  const payload = { values: { month: "2026-11", unit: "Unit 1", reviewerId: String(accounts.faculty0.id) }, rows: [row, { ...row, diagnosisCode: "6A71", visit: "Review" }] };
  const post = await request(base, section, accounts.student0, "POST", payload);
  assert.equal(post.status, 201);
  const id = post.body.id;
  assert.equal((await request(base, section, accounts.student0, "POST", payload)).status, 409);
  assert.equal((await request(base, section, accounts.student2, "POST", payload)).status, 403);
  assert.equal((await request(base, "/psychiatry/entries", accounts.student2, "GET")).status, 403);
  for (const resident of [accounts.student1, accounts.student20]) {
    if (!resident) continue;
    const other = await request(base, "/psychiatry/entries", resident);
    assert.equal(other.status, 200);
    assert.equal(other.body.some((entry: { id: number }) => entry.id === id), false);
  }
  const own = await request(base, "/psychiatry/entries", accounts.student0);
  assert.equal(own.body.find((entry: { id: number }) => entry.id === id).diagnosisRows[0].diagnosis.uri, findIcd11Chapter06Diagnosis("6A70")!.uri);

  const change = { ...payload, revision: 1 };
  await evidence("resident unauthenticated", `${section}/${id}`, undefined, change, 401);
  await evidence("resident wrong owner", `${section}/${id}`, accounts.student20, change, 403);
  await evidence("resident correct owner", `${section}/${id}`, accounts.student0, change, 200);
  await evidence("resident nonexistent", `${section}/999999`, accounts.student0, change, 404);

  const reviewPath = `/psychiatry/reviews/${id}`;
  const review = { status: "verified", revision: 2 };
  await evidence("review unauthenticated", reviewPath, undefined, review, 401);
  await evidence("review unassigned faculty", reviewPath, accounts.faculty20, review, 403);
  await evidence("review assigned faculty", reviewPath, accounts.faculty0, review, 200);
  await evidence("review nonexistent", "/psychiatry/reviews/999999", accounts.faculty0, review, 404);
  assert.equal((await request(base, reviewPath, accounts.hod1, "PATCH", review)).status, 403);
  assert.equal((await request(base, reviewPath, accounts.hod0, "PATCH", review)).status, 409);
  const [saved] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, id));
  assert.equal(saved.status, "verified");
});

test("shared sessions attach only to approved department participants and disclose a limited department summary", async () => {
  const { base } = runtime;
  const path = "/psychiatry/entries/a_cp";
  const payload = { values: { date: "2026-11-24", diagnosis: "6A70", reviewerId: String(accounts.faculty0.id), attendees: [String(accounts.student20.id)], discussion: "Synthetic discussion" } };
  assert.equal((await request(base, path, accounts.student0, "POST", { values: { ...payload.values, attendees: [String(accounts.student1.id)] } })).status, 400);
  const created = await request(base, path, accounts.student0, "POST", payload);
  assert.equal(created.status, 201);
  const id = created.body.id;
  const participant = await request(base, "/psychiatry/entries", accounts.student20);
  const attendance = participant.body.find((entry: { id: number }) => entry.id === id);
  assert.equal(attendance.own, false);
  assert.equal(attendance.values.discussion, undefined);
  assert.equal(attendance.reviewerId, undefined);
  assert.equal((await request(base, `/psychiatry/reviews/${id}`, accounts.faculty0, "PATCH", { status: "verified", revision: 1 })).status, 200);
  const summary = await request(base, `/psychiatry/sessions/a_cp/${id}`, accounts.student20);
  assert.equal(summary.status, 200);
  assert.deepEqual(Object.keys(summary.body.values).sort(), ["date", "topic"]);
  assert.equal((await request(base, `/psychiatry/sessions/a_cp/${id}`, accounts.student1)).status, 404);
});

test("short case saves a canonical Chapter 06 selection in the existing faculty workflow", async () => {
  const { base } = runtime;
  const path = `/students/${accounts.student0.studentId}/case-logs`;
  const payload = { supervisorId: accounts.faculty0.id, date: "2026-11-24", patientAge: "18", patientGender: "other", diagnosisFinal: "ignored", category: SHORT_CASE_CATEGORY,
    psychiatryShortCase: { seenIn: "OPD", diagnosisCode: "6a70", tags: ["Adult psychiatry"], activities: ["History"], referredFrom: "" } };
  const created = await request(base, path, accounts.student0, "POST", payload);
  assert.equal(created.status, 201);
  assert.equal(created.body.diagnosisFinal, "6A70 Single episode depressive disorder");
  assert.equal(created.body.customFields.psychiatryDiagnosisUri, findIcd11Chapter06Diagnosis("6A70")!.uri);
  assert.equal((await request(base, path, accounts.student0, "POST", { ...payload, psychiatryShortCase: { ...payload.psychiatryShortCase, diagnosisCode: "7B2Y" } })).status, 400);
  assert.equal(created.body.patientUhid, null);
  assert.equal((await request(base, path, accounts.student0, "POST", { ...payload, patientUhid: "SYNTHETIC" })).status, 400);
  await db.update(caseLogsTable).set({ patientUhid: "SYNTHETIC" }).where(eq(caseLogsTable.id, created.body.id));
  const edited = await request(base, `${path}/${created.body.id}`, accounts.student0, "PATCH", { ...payload, patientAge: "19" });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.patientAge, "19");
  assert.equal(edited.body.patientUhid, null);
  for (const caller of [accounts.student0, accounts.faculty0, accounts.hod0]) {
    const result = await request(base, `/students/${accounts.student0.studentId}/logs`, caller);
    assert.equal(result.status, 200);
    assert.equal(result.body.caseLogs.find((entry: { id: number }) => entry.id === created.body.id).patientUhid, null);
  }
  const queue = await request(base, `/professors/${accounts.faculty0.id}/review-queue`, accounts.faculty0);
  assert.equal(queue.status, 200);
  assert.equal(queue.body.pendingReviews.find((item: { dbId: number; logType: string }) =>
    item.logType === "case" && item.dbId === created.body.id).patientUhid, null);
  const review = await request(base, `/logs/case/${created.body.id}/review`, accounts.faculty0, "PATCH", { status: "verified" });
  assert.equal(review.status, 200);
  assert.equal(review.body.patientUhid, null);
  const [stored] = await db.select().from(caseLogsTable).where(eq(caseLogsTable.id, created.body.id));
  assert.equal(stored.patientUhid, "SYNTHETIC");
  const legacyPath = `/students/${accounts.student2.studentId}/case-logs`;
  const { psychiatryShortCase: _psychiatryShortCase, ...legacy } = payload;
  const existingCategory = await request(base, legacyPath, accounts.student2, "POST", { ...legacy, supervisorId: accounts.faculty2.id });
  assert.equal(existingCategory.status, 201);
  assert.equal((await request(base, `${legacyPath}/${existingCategory.body.id}`, accounts.student2, "PATCH", { diagnosisFinal: "Synthetic existing entry" })).status, 200);
});

test("long cases save without a patient ID and historical IDs are hidden from residents and reviewers", async () => {
  const { base } = runtime;
  const path = "/psychiatry/entries/long";
  const values = { age: "18", sex: "Other", month: "2026-11",
    diagnosis: "6A70", unit: "Unit 1", reviewerId: String(accounts.faculty0.id) };
  assert.equal((await request(base, path, accounts.student0, "POST", { values: { ...values, recordNumber: "SYNTHETIC" } })).status, 400);
  const created = await request(base, path, accounts.student0, "POST", { values });
  assert.equal(created.status, 201);
  const id = created.body.id;
  const [entry] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, id));
  await db.update(psychiatryEntriesTable).set({ values: { ...entry.values, recordNumber: "SYNTHETIC" } }).where(eq(psychiatryEntriesTable.id, id));
  const edited = await request(base, `${path}/${id}`, accounts.student0, "PATCH", { values: { ...values, age: "19" }, revision: 1 });
  assert.equal(edited.status, 200);
  for (const [route, caller] of [["/psychiatry/entries", accounts.student0], ["/psychiatry/reviews", accounts.faculty0], ["/psychiatry/reviews", accounts.hod0]] as const) {
    const result = await request(base, route, caller);
    assert.equal(result.status, 200);
    const row = result.body.find((item: { id: number }) => item.id === id);
    assert.equal(row.values.age, "19");
    assert.equal(row.values.recordNumber, undefined);
  }
  const [stored] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, id));
  assert.equal(stored.values.recordNumber, "SYNTHETIC");
});

test("production department deletion remains blocked when Psychiatry records exist", async () => {
  const { deleteDepartmentCascade } = await import("../src/routes/superadmin.js");
  await assert.rejects(db.transaction((tx) => deleteDepartmentCascade(tx, departmentIds[0])), (failure: unknown) => {
    const error = failure as { statusOverride?: number; conflictMessage?: string };
    return error.statusOverride === 409 && Boolean(error.conflictMessage?.includes("psychiatry_entries"));
  });
  assert.ok((await db.select({ id: psychiatryEntriesTable.id }).from(psychiatryEntriesTable)
    .where(eq(psychiatryEntriesTable.departmentId, departmentIds[0]))).length > 0);
});

test("uncoded diagnoses round-trip in short, long and monthly cases", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;
  for (const [selection, title, month] of [
    ["other", "Other", "2026-01"],
    ["evaluation", "Needs detailed evaluation", "2026-02"],
    ["text:Synthetic clinician entry", "Synthetic clinician entry", "2026-03"],
  ]) {
    const short = await request(base, `/students/${resident.studentId}/case-logs`, resident, "POST", {
      supervisorId: reviewerId, date: `${month}-01`, patientAge: "18", patientGender: "other",
      diagnosisFinal: title, category: SHORT_CASE_CATEGORY,
      psychiatryShortCase: { seenIn: "OPD", diagnosisCode: selection, tags: [], activities: [], referredFrom: "" },
    });
    assert.equal(short.status, 201);
    assert.equal(short.body.diagnosisFinal, title);
    assert.equal(short.body.customFields.psychiatryDiagnosisCode, selection);
    assert.equal(short.body.customFields.psychiatryDiagnosisUri, "");
    const editedShort = await request(base, `/students/${resident.studentId}/case-logs/${short.body.id}`, resident, "PATCH", {
      patientAge: "19",
      psychiatryShortCase: { seenIn: "OPD", diagnosisCode: selection, tags: [], activities: [], referredFrom: "" },
    });
    assert.equal(editedShort.status, 200);
    assert.equal(editedShort.body.diagnosisFinal, title);
    const queue = await request(base, `/professors/${reviewerId}/review-queue`, accounts.faculty0);
    assert.equal(queue.status, 200);
    assert.equal(queue.body.pendingReviews.find((item: { dbId: number; logType: string }) =>
      item.logType === "case" && item.dbId === short.body.id).diagnosisFinal, title);

    const longValues = { age: "18", sex: "Other", month,
      diagnosis: selection, unit: "Unit 1", reviewerId: String(reviewerId) };
    const long = await request(base, "/psychiatry/entries/long", resident, "POST", { values: longValues });
    assert.equal(long.status, 201);
    const edited = await request(base, `/psychiatry/entries/long/${long.body.id}`, resident, "PATCH",
      { values: { ...longValues, age: "19" }, revision: 1 });
    assert.equal(edited.status, 200);
    const monthly = await request(base, "/psychiatry/entries/opd", resident, "POST", {
      values: { month, unit: "Unit 1", reviewerId: String(reviewerId) }, rows: [{ ...row, diagnosisCode: selection }],
    });
    assert.equal(monthly.status, 201);
    const expected = { code: selection, title, uri: "" };
    for (const [route, caller] of [["/psychiatry/entries", resident], ["/psychiatry/reviews", accounts.faculty0]] as const) {
      const list = await request(base, route, caller);
      assert.equal(list.status, 200);
      assert.deepEqual(list.body.find((entry: { id: number }) => entry.id === long.body.id).values.diagnosis, expected);
      assert.deepEqual(list.body.find((entry: { id: number }) => entry.id === monthly.body.id).diagnosisRows[0].diagnosis, expected);
    }
  }
  const empty = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2026-04", unit: "Unit 1", reviewerId: String(reviewerId) }, rows: [{ ...row, diagnosisCode: "text:  " }],
  });
  assert.equal(empty.status, 400);
});

test("short and long cases preserve additional psychiatric diagnoses and optional medical diagnoses", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewer = accounts.faculty0;
  const details = { seenIn: "OPD", diagnosisCode: "6A70", tags: [], activities: [], referredFrom: "",
    additionalDiagnosisCodes: ["evaluation", "text:Synthetic additional diagnosis"], medicalDiagnosis: "Synthetic medical diagnosis" };
  const caseRoute = `/students/${resident.studentId}/case-logs`;
  const short = await request(base, caseRoute, resident, "POST", {
    supervisorId: reviewer.id, date: "2026-04-01", patientAge: "19", patientGender: "other",
    diagnosisFinal: "6A70", category: SHORT_CASE_CATEGORY, psychiatryShortCase: details,
  });
  assert.equal(short.status, 201);
  assert.equal(short.body.diagnosisFinal, "6A70 Single episode depressive disorder; Needs detailed evaluation; Synthetic additional diagnosis");
  assert.deepEqual(JSON.parse(short.body.customFields.psychiatryAdditionalDiagnosisCodes), details.additionalDiagnosisCodes);
  assert.equal(short.body.customFields.psychiatryMedicalDiagnosis, details.medicalDiagnosis);
  const editedShort = await request(base, `${caseRoute}/${short.body.id}`, resident, "PATCH", {
    psychiatryShortCase: { ...details, additionalDiagnosisCodes: [], medicalDiagnosis: "" },
  });
  assert.equal(editedShort.status, 200);
  assert.equal(editedShort.body.customFields.psychiatryAdditionalDiagnosisCodes, undefined);
  assert.equal(editedShort.body.customFields.psychiatryMedicalDiagnosis, undefined);

  const longValues = { age: "19", sex: "Other", month: "2026-04", diagnosis: "6A70",
    additionalDiagnosis1: "evaluation", additionalDiagnosis2: "text:Synthetic additional diagnosis", medicalDiagnosis: details.medicalDiagnosis,
    unit: "Unit 1", reviewerId: String(reviewer.id) };
  const long = await request(base, "/psychiatry/entries/long", resident, "POST", { values: longValues });
  assert.equal(long.status, 201);
  for (const [route, actor] of [["/psychiatry/entries", resident], ["/psychiatry/reviews", reviewer]] as const) {
    const list = await request(base, route, actor);
    assert.equal(list.status, 200);
    const saved = list.body.find((entry: { id: number }) => entry.id === long.body.id);
    assert.equal(saved.values.additionalDiagnosis1.code, "evaluation");
    assert.equal(saved.values.additionalDiagnosis2.title, "Synthetic additional diagnosis");
    assert.equal(saved.values.medicalDiagnosis, details.medicalDiagnosis);
  }
  const invalid = await request(base, "/psychiatry/entries/long", resident, "POST", {
    values: { ...longValues, additionalDiagnosis1: "INVALID" },
  });
  assert.equal(invalid.status, 400);
});

test("Part 1: Risk activity, extended activities, and typed other: tags/activities round-trip and reject invalid extras", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;
  assert.equal(psychiatryActivityLabel("Risk"), "Risk assessment");
  assert.equal(psychiatryActivityLabel("other:Collateral history"), "Collateral history");

  const shortPath = `/students/${resident.studentId}/case-logs`;
  const shortBase = {
    supervisorId: reviewerId, date: "2025-01-10", patientAge: "24", patientGender: "female",
    diagnosisFinal: "6A70", category: SHORT_CASE_CATEGORY,
  };
  const shortOk = await request(base, shortPath, resident, "POST", {
    ...shortBase,
    psychiatryShortCase: {
      seenIn: "OPD", diagnosisCode: "6A70",
      tags: ["Adult psychiatry", "other:Sleep clinic"],
      activities: ["Risk", "CNS examination", "Verbal de-escalation", "other:Collateral history"],
      referredFrom: "",
    },
  });
  assert.equal(shortOk.status, 201);
  assert.equal(shortOk.body.customFields.psychiatryTags, "Adult psychiatry, other:Sleep clinic");
  assert.equal(shortOk.body.customFields.psychiatryActivities, "Risk, CNS examination, Verbal de-escalation, other:Collateral history");

  const sixExtras = ["other:One", "other:Two", "other:Three", "other:Four", "other:Five", "other:Six"];
  for (const badShort of [
    { tags: ["other:has, comma"], activities: [] },
    { tags: ["Unknown tag"], activities: [] },
    { tags: sixExtras, activities: [] },
    { tags: [], activities: ["other:bad, activity"] },
    { tags: [], activities: ["Unknown activity"] },
    { tags: [], activities: sixExtras },
  ]) {
    const rejected = await request(base, shortPath, resident, "POST", {
      ...shortBase,
      psychiatryShortCase: { seenIn: "OPD", diagnosisCode: "6A70", ...badShort, referredFrom: "" },
    });
    assert.equal(rejected.status, 400);
  }

  const longValues = {
    age: "30", sex: "Male", month: "2025-01",
    diagnosis: "6A70", unit: "Unit 1", reviewerId: String(reviewerId),
    tags: ["Adult psychiatry", "other:Perinatal"],
    activities: ["Risk", "CNS examination", "Chemical restraint", "Physical restraint", "other:Relapse prevention"],
  };
  const longOk = await request(base, "/psychiatry/entries/long", resident, "POST", { values: longValues });
  assert.equal(longOk.status, 201);
  const entries = await request(base, "/psychiatry/entries", resident);
  const savedLong = entries.body.find((entry: { id: number }) => entry.id === longOk.body.id);
  assert.deepEqual(savedLong.values.tags, longValues.tags);
  assert.deepEqual(savedLong.values.activities, longValues.activities);

  assert.equal(psychiatryActivityLabel("Cognitive assessment"), "Cognitive assessment");
  const cognitiveLong = await request(base, "/psychiatry/entries/long", resident, "POST", {
    values: { ...longValues, activities: ["Cognitive assessment"] },
  });
  assert.equal(cognitiveLong.status, 201);
  const [storedCognitiveLong] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, cognitiveLong.body.id));
  assert.deepEqual(storedCognitiveLong.values.activities, ["Cognitive assessment"]);
  const cognitiveShort = await request(base, shortPath, resident, "POST", {
    ...shortBase,
    psychiatryShortCase: { seenIn: "OPD", diagnosisCode: "6A70", tags: [], activities: ["Cognitive assessment"], referredFrom: "" },
  });
  assert.equal(cognitiveShort.status, 201);
  assert.equal(cognitiveShort.body.customFields.psychiatryActivities, "Cognitive assessment");

  const normalizedOtherLong = await request(base, "/psychiatry/entries/long", resident, "POST", {
    values: { ...longValues, tags: ["other:   Foo"], activities: ["other:   Bar"] },
  });
  assert.equal(normalizedOtherLong.status, 201);
  const [storedNormalized] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, normalizedOtherLong.body.id));
  assert.deepEqual(storedNormalized.values.tags, ["other:Foo"]);
  assert.deepEqual(storedNormalized.values.activities, ["other:Bar"]);

  for (const badLong of [
    { tags: ["other:comma, tag"] },
    { tags: ["Unknown tag"] },
    { tags: sixExtras },
    { activities: ["Unknown activity"] },
    { activities: sixExtras },
  ]) {
    const rejected = await request(base, "/psychiatry/entries/long", resident, "POST", { values: { ...longValues, ...badLong } });
    assert.equal(rejected.status, 400);
  }

  const opdOk = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-01", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, tags: ["Adult psychiatry", "other:Geriatric clinic"] }],
  });
  assert.equal(opdOk.status, 201);
  const opdBadComma = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-02", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, tags: ["other:a,b"] }],
  });
  assert.equal(opdBadComma.status, 400);
  const opdBadSix = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-02", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, tags: sixExtras }],
  });
  assert.equal(opdBadSix.status, 400);
});

test("Part 2: monthly diagnosis rows round-trip additional ICD and typed diagnoses and reject invalid codes", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;
  const created = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-02", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, additionalDiagnosisCodes: ["6A71", "text:Synthetic comorbid condition"] }],
  });
  assert.equal(created.status, 201);
  const list = await request(base, "/psychiatry/entries", resident);
  const saved = list.body.find((entry: { id: number }) => entry.id === created.body.id);
  assert.equal(saved.diagnosisRows[0].additionalDiagnoses.length, 2);
  assert.equal(saved.diagnosisRows[0].additionalDiagnoses[0].code, "6A71");
  assert.equal(saved.diagnosisRows[0].additionalDiagnoses[0].uri, findIcd11Chapter06Diagnosis("6A71")!.uri);
  assert.deepEqual(saved.diagnosisRows[0].additionalDiagnoses[1], {
    code: "text:Synthetic comorbid condition",
    title: "Synthetic comorbid condition",
    uri: "",
  });

  const invalid = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-03", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, additionalDiagnosisCodes: ["INVALID_CODE"] }],
  });
  assert.equal(invalid.status, 400);
});

test("Part 3: OPD and ward unit, OPD location, ward tally without visit, and legacy ward row compatibility", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;

  const { visit: _omitVisit, location: _omitLocation, ...wardRow } = row;
  const wardOk = await request(base, "/psychiatry/entries/ward", resident, "POST", {
    values: { month: "2025-04", unit: "Unit 2", reviewerId: String(reviewerId) },
    rows: [wardRow],
  });
  assert.equal(wardOk.status, 201);

  const opdMissingVisit = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-05", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [wardRow],
  });
  assert.equal(opdMissingVisit.status, 400);

  const opdOk = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-05", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [
      { ...row, location: "DRP OPD" },
      { ...row, diagnosisCode: "6A71", location: "other:Rural camp" },
    ],
  });
  assert.equal(opdOk.status, 201);

  const badUnit = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-06", unit: "Unit 3", reviewerId: String(reviewerId) },
    rows: [row],
  });
  assert.equal(badUnit.status, 400);

  const badLocation = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-06", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, location: "Basement" }],
  });
  assert.equal(badLocation.status, 400);

  const [legacyWard] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId,
    section: "ward",
    month: "2024-12",
    reviewerId,
    status: "pending",
    values: { month: "2024-12" },
    diagnosisRows: [
      { diagnosis: { code: "6A70", title: "Single episode depressive disorder", uri: findIcd11Chapter06Diagnosis("6A70")!.uri }, medical: "", count: 2, visit: "Fresh", tags: ["Adult psychiatry"] },
      { diagnosis: { code: "6A70", title: "Single episode depressive disorder", uri: findIcd11Chapter06Diagnosis("6A70")!.uri }, medical: "", count: 3, visit: "Review", tags: ["Adult psychiatry"] },
    ],
  }).returning({ id: psychiatryEntriesTable.id });

  const list = await request(base, "/psychiatry/entries", resident);
  assert.equal(list.status, 200);
  const savedWard = list.body.find((entry: { id: number }) => entry.id === wardOk.body.id);
  assert.equal(savedWard.values.unit, "Unit 2");
  assert.equal(savedWard.diagnosisRows[0].visit, undefined);
  const savedOpd = list.body.find((entry: { id: number }) => entry.id === opdOk.body.id);
  assert.equal(savedOpd.diagnosisRows[0].location, "DRP OPD");
  assert.equal(savedOpd.diagnosisRows[1].location, "other:Rural camp");
  const readLegacyWard = list.body.find((entry: { id: number }) => entry.id === legacyWard.id);
  assert.equal(readLegacyWard.values.unit, undefined);
  assert.equal(readLegacyWard.diagnosisRows.length, 2);
  assert.equal(readLegacyWard.diagnosisRows[0].visit, "Fresh");
  assert.equal(readLegacyWard.diagnosisRows[1].visit, "Review");

  const patchedLegacyWard = await request(base, `/psychiatry/entries/ward/${legacyWard.id}`, resident, "PATCH", {
    values: { month: "2024-12", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [
      { ...wardRow, count: 2, visit: "Fresh", tags: ["Adult psychiatry"] },
      { ...wardRow, count: 3, visit: "Review", tags: ["Adult psychiatry"] },
    ],
    revision: 1,
  });
  assert.equal(patchedLegacyWard.status, 200);
  const [storedLegacyWard] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyWard.id));
  assert.equal(storedLegacyWard.diagnosisRows.length, 2);
  assert.equal(storedLegacyWard.diagnosisRows[0].visit, "Fresh");
  assert.equal(storedLegacyWard.diagnosisRows[0].count, 2);
  assert.equal(storedLegacyWard.diagnosisRows[1].visit, "Review");
  assert.equal(storedLegacyWard.diagnosisRows[1].count, 3);

  const patchedNewWard = await request(base, `/psychiatry/entries/ward/${wardOk.body.id}`, resident, "PATCH", {
    values: { month: "2025-04", unit: "Unit 2", reviewerId: String(reviewerId) },
    rows: [{ ...wardRow, count: 4 }],
    revision: 1,
  });
  assert.equal(patchedNewWard.status, 200);
  const [storedNewWard] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, wardOk.body.id));
  assert.equal(storedNewWard.diagnosisRows[0].visit, undefined);
  assert.equal(storedNewWard.diagnosisRows[0].count, 4);
});

test("Part 6: long case requires month for non-drafts, allows drafts without month, rejects legacy date keys, and preserves legacy dates on PATCH", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;
  const path = "/psychiatry/entries/long";
  const baseValues = {
    age: "28", sex: "Female", diagnosis: "6A70", unit: "Unit 1", reviewerId: String(reviewerId),
  };

  const missingMonth = await request(base, path, resident, "POST", { values: baseValues });
  assert.equal(missingMonth.status, 400);

  const draftWithoutMonth = await request(base, path, resident, "POST", { values: baseValues, draft: true });
  assert.equal(draftWithoutMonth.status, 201);

  for (const legacyField of [
    { admittedAt: "2025-01-10" },
    { dischargedAt: "2025-01-15" },
    { admission: "Specific dates" },
  ]) {
    const rejected = await request(base, path, resident, "POST", {
      values: { ...baseValues, month: "2025-01", ...legacyField },
    });
    assert.equal(rejected.status, 400);
  }

  const [legacyLong] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId,
    section: "long",
    month: null,
    reviewerId,
    status: "pending",
    values: {
      age: "32", sex: "Male", admission: "Specific dates",
      admittedAt: "2024-11-01", dischargedAt: "2024-11-10",
      diagnosis: { code: "6A70", title: "Single episode depressive disorder", uri: findIcd11Chapter06Diagnosis("6A70")!.uri },
      unit: "Unit 1",
    },
    diagnosisRows: [],
  }).returning({ id: psychiatryEntriesTable.id });

  const missingMonthLegacy = await request(base, `${path}/${legacyLong.id}`, resident, "PATCH", {
    values: { ...baseValues, age: "32", sex: "Male" },
    revision: 1,
  });
  assert.equal(missingMonthLegacy.status, 400);
  const [unchangedLegacyLong] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyLong.id));
  assert.equal(unchangedLegacyLong.values.month, undefined);
  assert.equal(unchangedLegacyLong.values.admittedAt, "2024-11-01");
  assert.equal(unchangedLegacyLong.values.dischargedAt, "2024-11-10");
  assert.equal(unchangedLegacyLong.revision, 1);

  const patched = await request(base, `${path}/${legacyLong.id}`, resident, "PATCH", {
    values: { ...baseValues, age: "32", sex: "Male", month: "2024-11" },
    revision: 1,
  });
  assert.equal(patched.status, 200);

  const [stored] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyLong.id));
  assert.equal(stored.values.month, "2024-11");
  assert.equal(stored.values.admission, "Specific dates");
  assert.equal(stored.values.admittedAt, "2024-11-01");
  assert.equal(stored.values.dischargedAt, "2024-11-10");
});

test("Part 3 legacy: OPD rows allow absent or empty location without storing a location key, re-save legacy OPD entries, and reject unknown locations", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;
  const { location: _omitLocation, ...rowWithoutLocation } = row;

  const posted = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-07", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [rowWithoutLocation, { ...rowWithoutLocation, diagnosisCode: "6A71", location: "" }],
  });
  assert.equal(posted.status, 201);

  const [storedPosted] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, posted.body.id));
  assert.equal(storedPosted.diagnosisRows.length, 2);
  assert.equal(Object.hasOwn(storedPosted.diagnosisRows[0], "location"), false);
  assert.equal(Object.hasOwn(storedPosted.diagnosisRows[1], "location"), false);

  const [legacyOpd] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId,
    section: "opd",
    month: "2024-11",
    reviewerId,
    status: "pending",
    values: { month: "2024-11", unit: "Unit 1" },
    diagnosisRows: [
      {
        diagnosis: { code: "6A70", title: "Single episode depressive disorder", uri: findIcd11Chapter06Diagnosis("6A70")!.uri },
        medical: "",
        count: 4,
        visit: "Fresh",
        tags: ["Adult psychiatry"],
      },
    ],
  }).returning({ id: psychiatryEntriesTable.id });

  const patched = await request(base, `/psychiatry/entries/opd/${legacyOpd.id}`, resident, "PATCH", {
    values: { month: "2024-11", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...rowWithoutLocation, count: 5 }],
    revision: 1,
  });
  assert.equal(patched.status, 200);

  const [storedLegacy] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyOpd.id));
  assert.equal(storedLegacy.diagnosisRows[0].count, 5);
  assert.equal(storedLegacy.diagnosisRows[0].visit, "Fresh");
  assert.equal(Object.hasOwn(storedLegacy.diagnosisRows[0], "location"), false);

  for (const invalidLocation of ["Basement", "other:", "other:Clinic, ward"]) {
    const rejected = await request(base, "/psychiatry/entries/opd", resident, "POST", {
      values: { month: "2025-08", unit: "Unit 1", reviewerId: String(reviewerId) },
      rows: [{ ...row, location: invalidLocation }],
    });
    assert.equal(rejected.status, 400);
  }
});

test("Part 5: short case unit stores psychiatryUnit, rejects unknown units, preserves legacy entries, and enforces §11 PATCH ownership", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;
  const shortPath = `/students/${resident.studentId}/case-logs`;
  const baseDetails = {
    seenIn: "OPD" as const,
    diagnosisCode: "6A70",
    tags: ["Adult psychiatry"],
    activities: ["Risk"],
    referredFrom: "" as const,
  };
  const baseBody = {
    supervisorId: reviewerId,
    date: "2026-11-25",
    patientAge: "27",
    patientGender: "female" as const,
    diagnosisFinal: "6A70",
    category: SHORT_CASE_CATEGORY,
  };

  const withUnit = await request(base, shortPath, resident, "POST", {
    ...baseBody,
    learningPoints: "Synthetic outcome note",
    psychiatryShortCase: { ...baseDetails, unit: "Unit 2" },
  });
  assert.equal(withUnit.status, 201);
  assert.equal(withUnit.body.customFields.psychiatryUnit, "Unit 2");
  assert.equal(withUnit.body.learningPoints, "Synthetic outcome note");

  for (const badUnit of ["Unit 3", ""]) {
    const rejectedPost = await request(base, shortPath, resident, "POST", {
      ...baseBody,
      psychiatryShortCase: { ...baseDetails, unit: badUnit },
    });
    assert.equal(rejectedPost.status, 400);

    const rejectedPatch = await request(base, `${shortPath}/${withUnit.body.id}`, resident, "PATCH", {
      psychiatryShortCase: { ...baseDetails, unit: badUnit },
    });
    assert.equal(rejectedPatch.status, 400);
  }

  const legacy = await request(base, shortPath, resident, "POST", {
    ...baseBody,
    managementPlan: "Synthetic earlier management plan",
    learningPoints: "Synthetic initial learning point",
    psychiatryShortCase: baseDetails,
  });
  assert.equal(legacy.status, 201);
  assert.equal(Object.hasOwn(legacy.body.customFields, "psychiatryUnit"), false);

  const legacyPatched = await request(base, `${shortPath}/${legacy.body.id}`, resident, "PATCH", {
    managementPlan: "Synthetic earlier management plan",
    learningPoints: "Synthetic updated outcome",
    psychiatryShortCase: baseDetails,
  });
  assert.equal(legacyPatched.status, 200);
  assert.equal(Object.hasOwn(legacyPatched.body.customFields, "psychiatryUnit"), false);
  assert.equal(legacyPatched.body.managementPlan, "Synthetic earlier management plan");
  assert.equal(legacyPatched.body.learningPoints, "Synthetic updated outcome");

  const patchBody = {
    learningPoints: "Synthetic outcome after unit update",
    psychiatryShortCase: { ...baseDetails, unit: "Unit 1" },
  };
  await evidence("short case unauthenticated", `${shortPath}/${withUnit.body.id}`, undefined, patchBody, 401);
  await evidence("short case wrong owner", `${shortPath}/${withUnit.body.id}`, accounts.student20, patchBody, 403);
  const patched = await evidence("short case correct owner", `${shortPath}/${withUnit.body.id}`, resident, patchBody, 200);
  assert.equal(patched.body.customFields.psychiatryUnit, "Unit 1");
  assert.equal(patched.body.learningPoints, "Synthetic outcome after unit update");
  await evidence("short case nonexistent", `${shortPath}/999999`, resident, patchBody, 404);
});

test("Part 8: session attendee role validation, optional lists, a_cp diagnosis, legacy topic retention, summary title, UG workflow, and §11 evidence", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewer = accounts.faculty0;
  const cpPath = "/psychiatry/entries/a_cp";

  // (1) Role and department checks for facultyAttendees and attendees
  for (const invalidValues of [
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), attendees: [String(accounts.faculty20.id)] },
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), attendees: [String(accounts.hod0.id)] },
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), facultyAttendees: [String(accounts.student20.id)] },
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), facultyAttendees: [String(accounts.faculty1.id)] },
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), attendees: [String(accounts.student1.id)] },
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), attendees: [String(accounts.pending0.id)] },
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), facultyAttendees: [String(accounts.faculty20.id), String(accounts.faculty20.id)] },
    { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id), attendees: [String(accounts.student20.id), String(accounts.student20.id)] },
  ]) {
    const rejected = await request(base, cpPath, resident, "POST", { values: invalidValues });
    assert.equal(rejected.status, 400);
  }

  // (2) Round-trip on a_cp with both facultyAttendees and attendees
  const created = await request(base, cpPath, resident, "POST", {
    values: {
      date: "2026-11-26",
      diagnosis: "6A70",
      additionalDiagnosis1: "text:Synthetic comorbid condition",
      reviewerId: String(reviewer.id),
      facultyAttendees: [String(accounts.faculty20.id), String(accounts.hod0.id)],
      attendees: [String(accounts.student20.id)],
      discussion: "Synthetic case presentation discussion",
    },
  });
  assert.equal(created.status, 201);
  const cpId = created.body.id;

  const [storedCp] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, cpId));
  assert.equal(storedCp.values.facultyAttendees, undefined);
  assert.equal(storedCp.values.attendees, undefined);
  assert.equal(storedCp.values.reviewerId, undefined);
  assert.equal(psychiatrySessionTitle(storedCp.values), "Single episode depressive disorder");

  const ownerEntries = await request(base, "/psychiatry/entries", resident);
  assert.equal(ownerEntries.status, 200);
  const ownerRow = ownerEntries.body.find((entry: { id: number }) => entry.id === cpId);
  assert.deepEqual([...ownerRow.facultyAttendeeIds].sort((a: number, b: number) => a - b), [accounts.faculty20.id, accounts.hod0.id].sort((a, b) => a - b));
  assert.deepEqual(ownerRow.pgAttendeeIds, [accounts.student20.id]);
  assert.deepEqual([...ownerRow.attendeeIds].sort((a: number, b: number) => a - b), [accounts.faculty20.id, accounts.hod0.id, accounts.student20.id].sort((a, b) => a - b));
  assert.deepEqual([...ownerRow.facultyAttendeeNames].sort(), ["Pediatrics Test faculty2", "Pediatrics Test hod"]);
  assert.deepEqual(ownerRow.pgAttendeeNames, ["Pediatrics Test student2"]);
  assert.equal(ownerRow.attendeeNames.length, 3);

  const reviewQueue = await request(base, "/psychiatry/reviews", reviewer);
  assert.equal(reviewQueue.status, 200);
  const reviewRow = reviewQueue.body.find((entry: { id: number }) => entry.id === cpId);
  assert.deepEqual([...reviewRow.facultyAttendeeNames].sort(), ["Pediatrics Test faculty2", "Pediatrics Test hod"]);
  assert.deepEqual(reviewRow.pgAttendeeNames, ["Pediatrics Test student2"]);
  assert.equal(reviewRow.facultyAttendeeIds, undefined);
  assert.equal(reviewRow.pgAttendeeIds, undefined);

  const pendingParticipant = await request(base, "/psychiatry/entries", accounts.student20);
  assert.equal(pendingParticipant.status, 200);
  const pendingAttendance = pendingParticipant.body.find((entry: { id: number }) => entry.id === cpId);
  assert.equal(pendingAttendance.own, false);
  assert.equal(pendingAttendance.values.topic, "Single episode depressive disorder");
  assert.equal(pendingAttendance.values.discussion, undefined);
  assert.equal(pendingAttendance.values.additionalDiagnosis1, undefined);
  assert.equal(pendingAttendance.reviewerName, undefined);
  assert.deepEqual(pendingAttendance.attendeeNames, []);

  assert.equal((await request(base, `/psychiatry/reviews/${cpId}`, reviewer, "PATCH", { status: "verified", revision: 1 })).status, 200);

  // (5) Department summary title for verified a_cp shows diagnosis title and nothing else + §11 GET session cases
  const deptSummary = await request(base, "/psychiatry/entries?view=department&section=a_cp", accounts.student20);
  assert.equal(deptSummary.status, 200);
  const summaryItem = deptSummary.body.find((entry: { id: number }) => entry.id === cpId);
  assert.deepEqual(Object.keys(summaryItem.values).sort(), ["date", "topic"]);
  assert.equal(summaryItem.values.topic, "Single episode depressive disorder");
  assert.equal(summaryItem.facultyAttendeeNames, undefined);
  assert.equal(summaryItem.pgAttendeeNames, undefined);
  assert.equal(summaryItem.attendeeNames, undefined);
  assert.equal(summaryItem.reviewerName, undefined);

  await evidence("session summary unauthenticated", `/psychiatry/sessions/a_cp/${cpId}`, undefined, undefined, 401, "GET");
  await evidence("session summary non-student faculty", `/psychiatry/sessions/a_cp/${cpId}`, reviewer, undefined, 403, "GET");
  const sessionOk = await evidence("session summary resident", `/psychiatry/sessions/a_cp/${cpId}`, accounts.student20, undefined, 200, "GET");
  assert.deepEqual(Object.keys(sessionOk.body.values).sort(), ["date", "topic"]);
  assert.equal(sessionOk.body.values.topic, "Single episode depressive disorder");
  await evidence("session summary nonexistent", "/psychiatry/sessions/a_cp/999999", accounts.student20, undefined, 404, "GET");
  await evidence("session summary other department resident", `/psychiatry/sessions/a_cp/${cpId}`, accounts.student1, undefined, 404, "GET");

  // (3) Both attendee lists optional + §11 PATCH a_cp cases
  const emptyAttendees = await request(base, cpPath, resident, "POST", {
    values: { date: "2026-11-26", diagnosis: "6A70", reviewerId: String(reviewer.id) },
  });
  assert.equal(emptyAttendees.status, 201);
  const emptyCpId = emptyAttendees.body.id;

  const patchCpBody = {
    values: { date: "2026-11-26", diagnosis: "6A71", reviewerId: String(reviewer.id), facultyAttendees: [], attendees: [] },
    revision: 1,
  };
  await evidence("a_cp patch unauthenticated", `${cpPath}/${emptyCpId}`, undefined, patchCpBody, 401);
  await evidence("a_cp patch other student", `${cpPath}/${emptyCpId}`, accounts.student20, patchCpBody, 403);
  await evidence("a_cp patch owner", `${cpPath}/${emptyCpId}`, resident, patchCpBody, 200);
  await evidence("a_cp patch nonexistent", `${cpPath}/999999`, resident, patchCpBody, 404);

  // (4) Topic submitted on a_cp is 400; legacy a_cp row lists with role-split attendees and retains topic after PATCH
  assert.equal((await request(base, cpPath, resident, "POST", {
    values: { date: "2026-11-26", topic: "Legacy topic", reviewerId: String(reviewer.id) },
  })).status, 400);

  const [legacyCp] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId,
    section: "a_cp",
    month: null,
    reviewerId: reviewer.id,
    status: "pending",
    values: { date: "2026-10-15", topic: "Legacy topic" },
    diagnosisRows: [],
  }).returning({ id: psychiatryEntriesTable.id });
  await db.insert(psychiatryAttendeesTable).values([
    { entryId: legacyCp.id, userId: accounts.faculty20.id },
    { entryId: legacyCp.id, userId: accounts.student20.id },
  ]);

  const legacyList = await request(base, "/psychiatry/entries", resident);
  assert.equal(legacyList.status, 200);
  const readLegacyCp = legacyList.body.find((entry: { id: number }) => entry.id === legacyCp.id);
  assert.equal(readLegacyCp.values.topic, "Legacy topic");
  assert.equal(psychiatrySessionTitle(readLegacyCp.values), "Legacy topic");
  assert.deepEqual(readLegacyCp.facultyAttendeeNames, ["Pediatrics Test faculty2"]);
  assert.deepEqual(readLegacyCp.pgAttendeeNames, ["Pediatrics Test student2"]);

  const patchedLegacy = await request(base, `${cpPath}/${legacyCp.id}`, resident, "PATCH", {
    values: { date: "2026-10-15", diagnosis: "6A71", reviewerId: String(reviewer.id) },
    revision: 1,
  });
  assert.equal(patchedLegacy.status, 200);
  const [storedLegacyCp] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyCp.id));
  assert.equal(storedLegacyCp.values.topic, "Legacy topic");
  assert.equal((storedLegacyCp.values.diagnosis as { code: string }).code, "6A71");

  // (6) a_ug with chair + PG attendees, pending for reviewer, shared in department view once verified
  const ugPath = "/psychiatry/entries/a_ug";
  assert.equal((await request(base, ugPath, resident, "POST", {
    values: { date: "2026-11-27", topic: "UG mood disorders class" },
  })).status, 400);

  const ugCreated = await request(base, ugPath, resident, "POST", {
    values: {
      date: "2026-11-27",
      topic: "UG mood disorders class",
      reviewerId: String(reviewer.id),
      attendees: [String(accounts.student20.id)],
      discussion: "Synthetic UG comments",
    },
  });
  assert.equal(ugCreated.status, 201);
  const ugId = ugCreated.body.id;

  const reviewerQueue = await request(base, "/psychiatry/reviews", reviewer);
  assert.equal(reviewerQueue.status, 200);
  const pendingUg = reviewerQueue.body.find((entry: { id: number }) => entry.id === ugId);
  assert.equal(pendingUg.status, "pending");
  assert.deepEqual(pendingUg.pgAttendeeNames, ["Pediatrics Test student2"]);
  assert.equal(pendingUg.values.discussion, "Synthetic UG comments");

  const otherFacultyQueue = await request(base, "/psychiatry/reviews", accounts.faculty20);
  assert.equal(otherFacultyQueue.status, 200);
  assert.equal(otherFacultyQueue.body.some((entry: { id: number }) => entry.id === ugId), false);

  const unverifiedUgDept = await request(base, "/psychiatry/entries?view=department&section=a_ug", accounts.student20);
  assert.equal(unverifiedUgDept.status, 200);
  assert.equal(unverifiedUgDept.body.some((entry: { id: number }) => entry.id === ugId), false);

  assert.equal((await request(base, `/psychiatry/reviews/${ugId}`, reviewer, "PATCH", { status: "verified", revision: 1 })).status, 200);

  const verifiedUgDept = await request(base, "/psychiatry/entries?view=department&section=a_ug", accounts.student20);
  assert.equal(verifiedUgDept.status, 200);
  const ugDeptRow = verifiedUgDept.body.find((entry: { id: number }) => entry.id === ugId);
  assert.deepEqual(ugDeptRow.values, { date: "2026-11-27", topic: "UG mood disorders class" });

  const ugSession = await request(base, `/psychiatry/sessions/a_ug/${ugId}`, accounts.student20);
  assert.equal(ugSession.status, 200);
  assert.deepEqual(ugSession.body.values, { date: "2026-11-27", topic: "UG mood disorders class" });
});

test("Part 9: intern training is assigned to the department HOD, rejects client reviewerId, handles missing HOD with 409, and enforces §11 review rules", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const internPath = "/psychiatry/entries/a_intern";

  assert.equal(psychiatryPages.a_intern.reviewer, "hod");
  assert.equal(psychiatryPages.a_intern.fields.some((field) => field.key === "reviewerId"), false);
  assert.equal(psychiatryPages.a_intern.columns.find(([key]) => key === "reviewerName")?.[1], "Reviewer");

  // (1) Intern entry saved by resident is pending with reviewerId equal to department HOD
  const created = await request(base, internPath, resident, "POST", {
    values: {
      date: "2026-11-28",
      topic: "Intern orientation on MSE",
      facultyAttendees: [String(accounts.faculty20.id)],
      attendees: [String(accounts.student20.id)],
    },
  });
  assert.equal(created.status, 201);
  const internId = created.body.id;

  const [stored] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, internId));
  assert.equal(stored.status, "pending");
  assert.equal(stored.reviewerId, accounts.hod0.id);
  assert.equal(stored.values.reviewerId, undefined);

  const ownerEntries = await request(base, "/psychiatry/entries", resident);
  assert.equal(ownerEntries.status, 200);
  const ownerRow = ownerEntries.body.find((entry: { id: number }) => entry.id === internId);
  assert.equal(ownerRow.reviewerName, "Pediatrics Test hod");
  assert.deepEqual(ownerRow.facultyAttendeeNames, ["Pediatrics Test faculty2"]);
  assert.deepEqual(ownerRow.pgAttendeeNames, ["Pediatrics Test student2"]);

  const hodQueue = await request(base, "/psychiatry/reviews", accounts.hod0);
  assert.equal(hodQueue.status, 200);
  assert.equal(hodQueue.body.some((entry: { id: number }) => entry.id === internId), true);

  const profQueue = await request(base, "/psychiatry/reviews", accounts.faculty0);
  assert.equal(profQueue.status, 200);
  assert.equal(profQueue.body.some((entry: { id: number }) => entry.id === internId), false);

  // (2) Client-supplied reviewerId (even the HOD's) is rejected with 400
  for (const suppliedReviewer of [accounts.hod0.id, accounts.faculty0.id]) {
    const rejected = await request(base, internPath, resident, "POST", {
      values: { date: "2026-11-28", topic: "Client reviewer rejected", reviewerId: String(suppliedReviewer) },
    });
    assert.equal(rejected.status, 400);
  }

  // (3) Department with no approved HOD responds 409 and writes no row
  const beforeCount = (await db.select({ id: psychiatryEntriesTable.id }).from(psychiatryEntriesTable)
    .where(and(eq(psychiatryEntriesTable.departmentId, departmentIds[1]), eq(psychiatryEntriesTable.section, "a_intern")))).length;
  await db.update(usersTable).set({ status: "rejected" }).where(eq(usersTable.id, accounts.hod1.id));
  try {
    const noHod = await request(base, internPath, accounts.student1, "POST", {
      values: { date: "2026-11-28", topic: "Intern session without HOD" },
    });
    assert.equal(noHod.status, 409);
    assert.equal(noHod.body.message, "No approved HOD for your department");
  } finally {
    await db.update(usersTable).set({ status: "approved" }).where(eq(usersTable.id, accounts.hod1.id));
  }
  const afterCount = (await db.select({ id: psychiatryEntriesTable.id }).from(psychiatryEntriesTable)
    .where(and(eq(psychiatryEntriesTable.departmentId, departmentIds[1]), eq(psychiatryEntriesTable.section, "a_intern")))).length;
  assert.equal(afterCount, beforeCount);

  // (4) §11 four cases for PATCH /api/psychiatry/reviews/:id on the intern entry
  const reviewBody = { status: "verified", revision: 1 };
  await evidence("intern review unauthenticated", `/psychiatry/reviews/${internId}`, undefined, reviewBody, 401);
  await evidence("intern review non-reviewer professor", `/psychiatry/reviews/${internId}`, accounts.faculty0, reviewBody, 403);
  await evidence("intern review HOD verifies", `/psychiatry/reviews/${internId}`, accounts.hod0, reviewBody, 200);
  await evidence("intern review nonexistent", "/psychiatry/reviews/999999", accounts.hod0, reviewBody, 404);

  // (5) Verified entry appears in shared department summary, rejects stale revision (409), and returns to pending when edited
  const [verified] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, internId));
  assert.equal(verified.status, "verified");

  const deptSummary = await request(base, "/psychiatry/entries?view=department&section=a_intern", accounts.student20);
  assert.equal(deptSummary.status, 200);
  const summaryItem = deptSummary.body.find((entry: { id: number }) => entry.id === internId);
  assert.deepEqual(summaryItem.values, { date: "2026-11-28", topic: "Intern orientation on MSE" });

  const sessionSummary = await request(base, `/psychiatry/sessions/a_intern/${internId}`, accounts.student20);
  assert.equal(sessionSummary.status, 200);
  assert.deepEqual(sessionSummary.body.values, { date: "2026-11-28", topic: "Intern orientation on MSE" });

  const stalePatch = await request(base, `${internPath}/${internId}`, resident, "PATCH", {
    values: { date: "2026-11-28", topic: "Stale revision edit" },
    revision: 1,
  });
  assert.equal(stalePatch.status, 409);

  const verifiedPatch = await request(base, `${internPath}/${internId}`, resident, "PATCH", {
    values: { date: "2026-11-28", topic: "Updated after verification" },
    revision: 2,
  });
  assert.equal(verifiedPatch.status, 200);
  const [revertedIntern] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, internId));
  assert.equal(revertedIntern.status, "pending");
  assert.equal(revertedIntern.previousVerifiedBy, accounts.hod0.id);
  assert.ok(revertedIntern.previousVerifiedAt);

  // (6) Legacy a_intern row with professor reviewerId re-saves under HOD rule without losing other fields
  const [legacyIntern] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId,
    section: "a_intern",
    month: null,
    reviewerId: accounts.faculty0.id,
    status: "pending",
    values: { date: "2026-10-18", topic: "Legacy intern session" },
    diagnosisRows: [],
  }).returning({ id: psychiatryEntriesTable.id });
  await db.insert(psychiatryAttendeesTable).values({ entryId: legacyIntern.id, userId: accounts.student20.id });

  const beforeLegacyIntern = await request(base, "/psychiatry/entries", resident);
  assert.equal(beforeLegacyIntern.status, 200);
  const legacyInternRow = beforeLegacyIntern.body.find((entry: { id: number }) => entry.id === legacyIntern.id);
  assert.equal(legacyInternRow.reviewerName, "Pediatrics Test faculty");
  assert.equal(legacyInternRow.reviewerRole, "professor");

  const patchedLegacyIntern = await request(base, `${internPath}/${legacyIntern.id}`, resident, "PATCH", {
    values: {
      date: "2026-10-18",
      topic: "Legacy intern session",
      facultyAttendees: [String(accounts.faculty20.id)],
      attendees: [String(accounts.student20.id)],
    },
    revision: 1,
  });
  assert.equal(patchedLegacyIntern.status, 200);
  const [storedLegacyIntern] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyIntern.id));
  assert.equal(storedLegacyIntern.reviewerId, accounts.hod0.id);
  assert.equal(storedLegacyIntern.status, "pending");
  assert.equal(storedLegacyIntern.revision, 2);
  assert.deepEqual(storedLegacyIntern.values, { date: "2026-10-18", topic: "Legacy intern session" });

  const afterLegacyIntern = await request(base, "/psychiatry/entries", resident);
  assert.equal(afterLegacyIntern.status, 200);
  const updatedLegacyInternRow = afterLegacyIntern.body.find((entry: { id: number }) => entry.id === legacyIntern.id);
  assert.equal(updatedLegacyInternRow.reviewerName, "Pediatrics Test hod");
  assert.equal(updatedLegacyInternRow.reviewerRole, "hod");
  assert.deepEqual(updatedLegacyInternRow.facultyAttendeeNames, ["Pediatrics Test faculty2"]);
  assert.deepEqual(updatedLegacyInternRow.pgAttendeeNames, ["Pediatrics Test student2"]);
});

test("Part 4: emergency and C-L rows round-trip tags, activities, and outcome, reject invalid/disallowed row details, preserve legacy emer rows, and accept C-L/Emergency short cases", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;

  assert.equal(psychiatryPages.cl.rowDetails, true);
  assert.equal(psychiatryPages.emer.rowDetails, true);
  assert.equal(psychiatryPages.opd.rowDetails, undefined);
  assert.equal(psychiatryPages.ward.rowDetails, undefined);

  const emerCreated = await request(base, "/psychiatry/entries/emer", resident, "POST", {
    values: { month: "2025-09", reviewerId: String(reviewerId) },
    rows: [{
      diagnosisCode: "6A70",
      medical: "",
      count: 2,
      tags: ["Adult psychiatry", "other:   Night duty"],
      activities: ["Verbal de-escalation", "Physical restraint", "other:   Security backup"],
      outcome: "  Stabilised and admitted to ward.  ",
      department: "Medicine",
      icu: "",
    }],
  });
  assert.equal(emerCreated.status, 201);

  const clCreated = await request(base, "/psychiatry/entries/cl", resident, "POST", {
    values: { month: "2025-09", reviewerId: String(reviewerId) },
    rows: [{
      diagnosisCode: "6A71",
      medical: "Hypertension",
      count: 1,
      tags: ["Geriatric psychiatry"],
      activities: ["Risk", "Chemical restraint", "other:Family counselling"],
      outcome: "Reviewed with ICU team.",
      department: "ICU",
      icu: "MICU",
    }],
  });
  assert.equal(clCreated.status, 201);

  const list = await request(base, "/psychiatry/entries", resident);
  assert.equal(list.status, 200);
  const savedEmer = list.body.find((entry: { id: number }) => entry.id === emerCreated.body.id);
  assert.deepEqual(savedEmer.diagnosisRows[0].tags, ["Adult psychiatry", "other:Night duty"]);
  assert.deepEqual(savedEmer.diagnosisRows[0].activities, ["Verbal de-escalation", "Physical restraint", "other:Security backup"]);
  assert.equal(savedEmer.diagnosisRows[0].outcome, "Stabilised and admitted to ward.");
  assert.equal(savedEmer.diagnosisRows[0].department, "Medicine");

  const savedCl = list.body.find((entry: { id: number }) => entry.id === clCreated.body.id);
  assert.deepEqual(savedCl.diagnosisRows[0].tags, ["Geriatric psychiatry"]);
  assert.deepEqual(savedCl.diagnosisRows[0].activities, ["Risk", "Chemical restraint", "other:Family counselling"]);
  assert.equal(savedCl.diagnosisRows[0].outcome, "Reviewed with ICU team.");
  assert.equal(savedCl.diagnosisRows[0].department, "ICU");
  assert.equal(savedCl.diagnosisRows[0].icu, "MICU");

  // outcome > 1000 -> 400
  assert.equal((await request(base, "/psychiatry/entries/emer", resident, "POST", {
    values: { month: "2025-10", reviewerId: String(reviewerId) },
    rows: [{ diagnosisCode: "6A70", medical: "", count: 1, tags: [], activities: [], outcome: "x".repeat(1001), department: "Medicine", icu: "" }],
  })).status, 400);

  // unknown activity -> 400
  assert.equal((await request(base, "/psychiatry/entries/cl", resident, "POST", {
    values: { month: "2025-10", reviewerId: String(reviewerId) },
    rows: [{ diagnosisCode: "6A70", medical: "", count: 1, tags: [], activities: ["Unknown activity"], department: "Medicine", icu: "" }],
  })).status, 400);

  // activities / outcome non-empty on opd -> 400
  assert.equal((await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-10", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, activities: ["MSE"] }],
  })).status, 400);
  assert.equal((await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-10", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, outcome: "Should fail" }],
  })).status, 400);

  // empty activities / outcome on opd is ignored and not stored
  const opdEmptyDetails = await request(base, "/psychiatry/entries/opd", resident, "POST", {
    values: { month: "2025-10", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: [{ ...row, activities: [], outcome: "   " }],
  });
  assert.equal(opdEmptyDetails.status, 201);
  const [storedOpdEmpty] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, opdEmptyDetails.body.id));
  assert.equal(Object.hasOwn(storedOpdEmpty.diagnosisRows[0], "activities"), false);
  assert.equal(Object.hasOwn(storedOpdEmpty.diagnosisRows[0], "outcome"), false);

  // legacy emer entry (rows have only department) re-saves via PATCH unchanged
  const [legacyEmer] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId!,
    section: "emer",
    month: "2024-10",
    reviewerId,
    status: "pending",
    values: { month: "2024-10" },
    diagnosisRows: [{
      diagnosis: { code: "6A70", title: "Single episode depressive disorder", uri: findIcd11Chapter06Diagnosis("6A70")!.uri },
      medical: "",
      count: 2,
      department: "Medicine",
    }],
  }).returning({ id: psychiatryEntriesTable.id });

  const patchedLegacyEmer = await request(base, `/psychiatry/entries/emer/${legacyEmer.id}`, resident, "PATCH", {
    values: { month: "2024-10", reviewerId: String(reviewerId) },
    rows: [{ diagnosisCode: "6A70", medical: "", count: 2, tags: [], department: "Medicine", icu: "" }],
    revision: 1,
  });
  assert.equal(patchedLegacyEmer.status, 200);
  const [storedLegacyEmer] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyEmer.id));
  assert.equal(storedLegacyEmer.diagnosisRows[0].department, "Medicine");
  assert.equal(storedLegacyEmer.diagnosisRows[0].count, 2);
  assert.equal(Object.hasOwn(storedLegacyEmer.diagnosisRows[0], "tags"), false);
  assert.equal(Object.hasOwn(storedLegacyEmer.diagnosisRows[0], "activities"), false);
  assert.equal(Object.hasOwn(storedLegacyEmer.diagnosisRows[0], "outcome"), false);
  assert.equal(Object.hasOwn(storedLegacyEmer.diagnosisRows[0], "icu"), false);

  // short cases accept C-L and Emergency in seenIn
  const shortPath = `/students/${resident.studentId}/case-logs`;
  for (const seenIn of ["C-L", "Emergency"] as const) {
    const createdShort = await request(base, shortPath, resident, "POST", {
      supervisorId: reviewerId,
      date: "2026-11-29",
      patientAge: "34",
      patientGender: "male",
      diagnosisFinal: "6A70",
      category: SHORT_CASE_CATEGORY,
      psychiatryShortCase: {
        seenIn,
        diagnosisCode: "6A70",
        tags: ["Adult psychiatry"],
        activities: ["Risk"],
        referredFrom: "",
      },
    });
    assert.equal(createdShort.status, 201);
    assert.equal(createdShort.body.customFields.psychiatrySeenIn, seenIn);
  }
});

test("Part 7: psychology entries use month without review and preserve legacy date; procedures require 4-choice role on POST and preserve legacy rows without role", async () => {
  const { base } = runtime;
  const resident = accounts.student0;

  for (const section of ["psy-intervention", "psy-assessment"] as const) {
    assert.equal(psychiatryPages[section].review, undefined);
    assert.equal(psychiatryPages[section].fields.some((field) => field.key === "reviewerId"), false);
    assert.deepEqual(psychiatryPages[section].columns[0], ["period", "Month"]);

    const label = section === "psy-intervention" ? "CBT session" : "Rorschach";
    const created = await request(base, `/psychiatry/entries/${section}`, resident, "POST", {
      values: { month: "2026-11", name: label, role: "Performed" },
    });
    assert.equal(created.status, 201);
    const [stored] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, created.body.id));
    assert.equal(stored.status, "recorded");
    assert.equal(stored.reviewerId, null);
    assert.equal(stored.month, null);
    assert.equal(stored.values.month, "2026-11");
    assert.equal(Object.hasOwn(stored.values, "date"), false);

    // POST with date -> 400
    assert.equal((await request(base, `/psychiatry/entries/${section}`, resident, "POST", {
      values: { date: "2026-11-15", name: label, role: "Observed" },
    })).status, 400);
    assert.equal((await request(base, `/psychiatry/entries/${section}`, resident, "POST", {
      values: { month: "2026-11", date: "2026-11-15", name: label, role: "Observed" },
    })).status, 400);

    // Legacy psychology row inserted directly with date (no month)
    const [legacyPsy] = await db.insert(psychiatryEntriesTable).values({
      departmentId: departmentIds[0],
      studentId: resident.studentId!,
      section,
      month: null,
      reviewerId: null,
      status: "recorded",
      values: { date: "2026-09-12", name: `Legacy ${label}`, role: "Observed" },
      diagnosisRows: [],
    }).returning({ id: psychiatryEntriesTable.id });

    // PATCH without month as non-draft -> 400
    const missingMonthPatch = await request(base, `/psychiatry/entries/${section}/${legacyPsy.id}`, resident, "PATCH", {
      values: { name: `Legacy ${label}`, role: "Observed" },
      revision: 1,
    });
    assert.equal(missingMonthPatch.status, 400);

    // PATCH with month keeps stored date and gains month
    const withMonthPatch = await request(base, `/psychiatry/entries/${section}/${legacyPsy.id}`, resident, "PATCH", {
      values: { month: "2026-09", name: `Legacy ${label}`, role: "Performed" },
      revision: 1,
    });
    assert.equal(withMonthPatch.status, 200);
    const [storedLegacyPsy] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyPsy.id));
    assert.equal(storedLegacyPsy.values.date, "2026-09-12");
    assert.equal(storedLegacyPsy.values.month, "2026-09");
    assert.equal(storedLegacyPsy.values.role, "Performed");
  }

  // proc: 4-choice role radio and column
  const expectedProcRoles = ["Observed", "Assisted", "Performed under supervision", "Performed independently"];
  assert.deepEqual(psychiatryPages.proc.fields.find((field) => field.key === "role")?.choices, expectedProcRoles);
  assert.deepEqual(psychiatryPages.proc.columns.find(([key]) => key === "role"), ["role", "Role"]);

  let latestProcId = 0;
  for (const role of expectedProcRoles) {
    const procOk = await request(base, "/psychiatry/entries/proc", resident, "POST", {
      values: { name: `ECT (${role})`, month: "2026-11", role },
    });
    assert.equal(procOk.status, 201);
    latestProcId = procOk.body.id;
    const [storedProc] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, procOk.body.id));
    assert.equal(storedProc.values.role, role);
  }

  // missing role -> 400; empty role -> 400; unknown role ("Performed") -> 400
  assert.equal((await request(base, "/psychiatry/entries/proc", resident, "POST", {
    values: { name: "ECT", month: "2026-11" },
  })).status, 400);
  assert.equal((await request(base, "/psychiatry/entries/proc", resident, "POST", {
    values: { name: "ECT", month: "2026-11", role: "" },
  })).status, 400);
  assert.equal((await request(base, "/psychiatry/entries/proc", resident, "POST", {
    values: { name: "ECT", month: "2026-11", role: "Performed" },
  })).status, 400);

  // non-legacy proc row omitting role on PATCH -> 400
  assert.equal((await request(base, `/psychiatry/entries/proc/${latestProcId}`, resident, "PATCH", {
    values: { name: "ECT updated", month: "2026-11" },
    revision: 1,
  })).status, 400);

  // legacy proc row without role re-saves via PATCH -> 200 and still has no role
  const [legacyProc] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId!,
    section: "proc",
    month: null,
    reviewerId: null,
    status: "recorded",
    values: { name: "Legacy ECT", month: "2026-08" },
    diagnosisRows: [],
  }).returning({ id: psychiatryEntriesTable.id });

  // ownership preserved even when omitting role
  assert.equal((await request(base, `/psychiatry/entries/proc/${legacyProc.id}`, accounts.student20, "PATCH", {
    values: { name: "Legacy ECT", month: "2026-08" },
    revision: 1,
  })).status, 403);

  // unknown role on legacy PATCH -> 400
  assert.equal((await request(base, `/psychiatry/entries/proc/${legacyProc.id}`, resident, "PATCH", {
    values: { name: "Legacy ECT", month: "2026-08", role: "Performed" },
    revision: 1,
  })).status, 400);

  const patchedLegacyProc = await request(base, `/psychiatry/entries/proc/${legacyProc.id}`, resident, "PATCH", {
    values: { name: "Legacy ECT modified", month: "2026-08" },
    revision: 1,
  });
  assert.equal(patchedLegacyProc.status, 200);
  const [storedLegacyProc] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyProc.id));
  assert.equal(storedLegacyProc.values.name, "Legacy ECT modified");
  assert.equal(Object.hasOwn(storedLegacyProc.values, "role"), false);
});

test("G2 legacy PATCH compatibility: a_ug mentor->chair, cl department-only rows, and OPD/ward unit required on revision", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewerId = accounts.faculty0.id;
  const depression = findIcd11Chapter06Diagnosis("6A70")!;
  const diagnosis = { code: depression.code, title: depression.title, uri: depression.uri };

  // (a) Legacy a_ug saved with mentor as reviewer and no chair field
  const [legacyUg] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId!,
    section: "a_ug",
    month: null,
    reviewerId: accounts.faculty0.id,
    status: "pending",
    values: {
      date: "2026-10-12",
      topic: "Legacy UG schizophrenia lecture",
      discussion: "Legacy UG discussion points",
    },
    diagnosisRows: [],
  }).returning({ id: psychiatryEntriesTable.id });
  await db.insert(psychiatryAttendeesTable).values({ entryId: legacyUg.id, userId: accounts.student20.id });

  const ugWithoutChair = await request(base, `/psychiatry/entries/a_ug/${legacyUg.id}`, resident, "PATCH", {
    values: {
      date: "2026-10-12",
      topic: "Legacy UG schizophrenia lecture",
      discussion: "Legacy UG discussion points",
      attendees: [String(accounts.student20.id)],
    },
    revision: 1,
  });
  assert.equal(ugWithoutChair.status, 400);

  const ugWithChair = await request(base, `/psychiatry/entries/a_ug/${legacyUg.id}`, resident, "PATCH", {
    values: {
      date: "2026-10-12",
      topic: "Legacy UG schizophrenia lecture",
      reviewerId: String(accounts.faculty20.id),
      attendees: [String(accounts.student20.id)],
      discussion: "Legacy UG discussion points",
    },
    revision: 1,
  });
  assert.equal(ugWithChair.status, 200);

  const [storedLegacyUg] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyUg.id));
  assert.equal(storedLegacyUg.reviewerId, accounts.faculty20.id);
  assert.equal(storedLegacyUg.status, "pending");
  assert.equal(storedLegacyUg.revision, 2);
  assert.deepEqual(storedLegacyUg.values, {
    date: "2026-10-12",
    topic: "Legacy UG schizophrenia lecture",
    discussion: "Legacy UG discussion points",
  });

  const ugEntries = await request(base, "/psychiatry/entries", resident);
  assert.equal(ugEntries.status, 200);
  const savedLegacyUg = ugEntries.body.find((entry: { id: number }) => entry.id === legacyUg.id);
  assert.equal(savedLegacyUg.reviewerName, "Pediatrics Test faculty2");
  assert.deepEqual(savedLegacyUg.pgAttendeeNames, ["Pediatrics Test student2"]);

  // (b) Legacy cl entry (rows with only department) re-saves unchanged
  const [legacyCl] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId!,
    section: "cl",
    month: "2024-05",
    reviewerId,
    status: "pending",
    values: { month: "2024-05" },
    diagnosisRows: [{
      diagnosis,
      medical: "",
      count: 2,
      department: "Surgery",
    }],
  }).returning({ id: psychiatryEntriesTable.id });

  const patchedLegacyCl = await request(base, `/psychiatry/entries/cl/${legacyCl.id}`, resident, "PATCH", {
    values: { month: "2024-05", reviewerId: String(reviewerId) },
    rows: [{ diagnosisCode: "6A70", medical: "", count: 2, tags: [], department: "Surgery", icu: "" }],
    revision: 1,
  });
  assert.equal(patchedLegacyCl.status, 200);
  const [storedLegacyCl] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyCl.id));
  assert.equal(storedLegacyCl.revision, 2);
  assert.equal(storedLegacyCl.diagnosisRows.length, 1);
  assert.equal(storedLegacyCl.diagnosisRows[0].diagnosis.code, "6A70");
  assert.equal(storedLegacyCl.diagnosisRows[0].department, "Surgery");
  assert.equal(storedLegacyCl.diagnosisRows[0].count, 2);
  assert.equal(Object.hasOwn(storedLegacyCl.diagnosisRows[0], "tags"), false);
  assert.equal(Object.hasOwn(storedLegacyCl.diagnosisRows[0], "activities"), false);
  assert.equal(Object.hasOwn(storedLegacyCl.diagnosisRows[0], "outcome"), false);
  assert.equal(Object.hasOwn(storedLegacyCl.diagnosisRows[0], "icu"), false);

  // (c) Legacy OPD and ward months with no unit: 400 without unit, 200 with unit keeping rows
  const [legacyOpdNoUnit] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId!,
    section: "opd",
    month: "2024-07",
    reviewerId,
    status: "pending",
    values: { month: "2024-07" },
    diagnosisRows: [{
      diagnosis,
      medical: "",
      count: 3,
      visit: "Fresh",
      tags: ["Adult psychiatry"],
    }],
  }).returning({ id: psychiatryEntriesTable.id });

  const opdPatchRows = [{ diagnosisCode: "6A70", medical: "", count: 3, visit: "Fresh", tags: ["Adult psychiatry"], department: "Medicine", icu: "" }];
  const opdWithoutUnit = await request(base, `/psychiatry/entries/opd/${legacyOpdNoUnit.id}`, resident, "PATCH", {
    values: { month: "2024-07", reviewerId: String(reviewerId) },
    rows: opdPatchRows,
    revision: 1,
  });
  assert.equal(opdWithoutUnit.status, 400);

  const opdWithUnit = await request(base, `/psychiatry/entries/opd/${legacyOpdNoUnit.id}`, resident, "PATCH", {
    values: { month: "2024-07", unit: "Unit 1", reviewerId: String(reviewerId) },
    rows: opdPatchRows,
    revision: 1,
  });
  assert.equal(opdWithUnit.status, 200);
  const [storedLegacyOpdNoUnit] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyOpdNoUnit.id));
  assert.equal(storedLegacyOpdNoUnit.values.unit, "Unit 1");
  assert.equal(storedLegacyOpdNoUnit.revision, 2);
  assert.equal(storedLegacyOpdNoUnit.diagnosisRows.length, 1);
  assert.equal(storedLegacyOpdNoUnit.diagnosisRows[0].diagnosis.code, "6A70");
  assert.equal(storedLegacyOpdNoUnit.diagnosisRows[0].count, 3);
  assert.equal(storedLegacyOpdNoUnit.diagnosisRows[0].visit, "Fresh");
  assert.deepEqual(storedLegacyOpdNoUnit.diagnosisRows[0].tags, ["Adult psychiatry"]);

  const [legacyWardNoUnit] = await db.insert(psychiatryEntriesTable).values({
    departmentId: departmentIds[0],
    studentId: resident.studentId!,
    section: "ward",
    month: "2024-06",
    reviewerId,
    status: "pending",
    values: { month: "2024-06" },
    diagnosisRows: [
      {
        diagnosis,
        medical: "",
        count: 2,
        visit: "Fresh",
        tags: ["Adult psychiatry"],
      },
      {
        diagnosis,
        medical: "",
        count: 4,
        visit: "Review",
        tags: ["Adult psychiatry"],
      },
    ],
  }).returning({ id: psychiatryEntriesTable.id });

  const wardPatchRows = [
    { diagnosisCode: "6A70", medical: "", count: 2, visit: "Fresh", tags: ["Adult psychiatry"], department: "Medicine", icu: "" },
    { diagnosisCode: "6A70", medical: "", count: 4, visit: "Review", tags: ["Adult psychiatry"], department: "Medicine", icu: "" },
  ];
  const wardWithoutUnit = await request(base, `/psychiatry/entries/ward/${legacyWardNoUnit.id}`, resident, "PATCH", {
    values: { month: "2024-06", reviewerId: String(reviewerId) },
    rows: wardPatchRows,
    revision: 1,
  });
  assert.equal(wardWithoutUnit.status, 400);

  const wardWithUnit = await request(base, `/psychiatry/entries/ward/${legacyWardNoUnit.id}`, resident, "PATCH", {
    values: { month: "2024-06", unit: "Unit 2", reviewerId: String(reviewerId) },
    rows: wardPatchRows,
    revision: 1,
  });
  assert.equal(wardWithUnit.status, 200);
  const [storedLegacyWardNoUnit] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, legacyWardNoUnit.id));
  assert.equal(storedLegacyWardNoUnit.values.unit, "Unit 2");
  assert.equal(storedLegacyWardNoUnit.revision, 2);
  assert.equal(storedLegacyWardNoUnit.diagnosisRows.length, 2);
  assert.equal(storedLegacyWardNoUnit.diagnosisRows[0].visit, "Fresh");
  assert.equal(storedLegacyWardNoUnit.diagnosisRows[0].count, 2);
  assert.equal(storedLegacyWardNoUnit.diagnosisRows[1].visit, "Review");
  assert.equal(storedLegacyWardNoUnit.diagnosisRows[1].count, 4);
});

test("G3: wrong-owner PATCH on an intern entry in a department with no approved HOD returns 403", async () => {
  const { base } = runtime;
  const created = await request(base, "/psychiatry/entries/a_intern", accounts.student1, "POST", {
    values: { date: "2026-11-28", topic: "Dept 1 intern session" },
  });
  assert.equal(created.status, 201);

  await db.update(usersTable).set({ status: "rejected" }).where(eq(usersTable.id, accounts.hod1.id));
  try {
    const wrongOwner = await request(base, `/psychiatry/entries/a_intern/${created.body.id}`, accounts.student21, "PATCH", {
      values: { date: "2026-11-28", topic: "Wrong-owner edit" },
      revision: 1,
    });
    assert.equal(wrongOwner.status, 403);
  } finally {
    await db.update(usersTable).set({ status: "approved" }).where(eq(usersTable.id, accounts.hod1.id));
  }
});

test("Task 3: unit-chief config routes enforce HOD and department scope with §11 evidence", async () => {
  const { base } = runtime;

  // GET /psychiatry/unit-chiefs (no row :id, so 404 is N/A)
  await evidence("unit-chiefs get unauthenticated", "/psychiatry/unit-chiefs", undefined, undefined, 401, "GET");
  await evidence("unit-chiefs get non-psychiatry dept", "/psychiatry/unit-chiefs", accounts.student2, undefined, 403, "GET");
  const getChiefsResident = await evidence("unit-chiefs get resident", "/psychiatry/unit-chiefs", accounts.student0, undefined, 200, "GET");
  assert.deepEqual(getChiefsResident.body, [
    { unit: "Unit 1", userId: accounts.faculty0.id, name: "Pediatrics Test faculty" },
    { unit: "Unit 2", userId: accounts.faculty20.id, name: "Pediatrics Test faculty2" },
  ]);
  assert.equal((await evidence("unit-chiefs get professor", "/psychiatry/unit-chiefs", accounts.faculty0, undefined, 200, "GET")).body.length, 2);
  assert.equal((await evidence("unit-chiefs get hod", "/psychiatry/unit-chiefs", accounts.hod0, undefined, 200, "GET")).body.length, 2);
  const dept1Chiefs = await request(base, "/psychiatry/unit-chiefs", accounts.hod1, "GET");
  assert.equal(dept1Chiefs.status, 200);
  assert.deepEqual(dept1Chiefs.body, []);
  console.log(JSON.stringify({ case: "unit-chiefs get 404", note: "N/A: route has no row id parameter" }));

  // GET /psychiatry/faculty (HOD only, no row :id so 404 is N/A)
  await evidence("faculty get unauthenticated", "/psychiatry/faculty", undefined, undefined, 401, "GET");
  await evidence("faculty get professor 403", "/psychiatry/faculty", accounts.faculty0, undefined, 403, "GET");
  await evidence("faculty get student 403", "/psychiatry/faculty", accounts.student0, undefined, 403, "GET");
  await evidence("faculty get non-psychiatry hod 403", "/psychiatry/faculty", accounts.hod2, undefined, 403, "GET");
  const getFaculty = await evidence("faculty get hod 200", "/psychiatry/faculty", accounts.hod0, undefined, 200, "GET");
  assert.deepEqual(
    getFaculty.body.map((row: { id: number }) => row.id).sort((a: number, b: number) => a - b),
    [accounts.faculty0.id, accounts.faculty20.id, accounts.hod0.id].sort((a, b) => a - b),
  );
  const dept1Faculty = await evidence("faculty get other-dept hod excludes dept0", "/psychiatry/faculty", accounts.hod1, undefined, 200, "GET");
  const dept0FacultyIds = new Set([accounts.faculty0.id, accounts.faculty20.id, accounts.hod0.id]);
  assert.equal(dept1Faculty.body.some((row: { id: number }) => dept0FacultyIds.has(row.id)), false);
  console.log(JSON.stringify({ case: "faculty get 404", note: "N/A: route has no row id parameter" }));

  // PATCH /psychiatry/unit-chiefs (HOD only, no row :id so 404 is N/A; unknown userId returns 400)
  const patchBody = { unit: "Unit 1", userId: accounts.faculty20.id };
  await evidence("unit-chiefs patch unauthenticated", "/psychiatry/unit-chiefs", undefined, patchBody, 401, "PATCH");
  await evidence("unit-chiefs patch professor 403", "/psychiatry/unit-chiefs", accounts.faculty0, patchBody, 403, "PATCH");
  await evidence("unit-chiefs patch other non-psychiatry hod 403", "/psychiatry/unit-chiefs", accounts.hod2, patchBody, 403, "PATCH");
  await evidence("unit-chiefs patch other-dept hod targeting dept0 faculty 400", "/psychiatry/unit-chiefs", accounts.hod1, { unit: "Unit 1", userId: accounts.faculty0.id }, 400, "PATCH");
  await evidence("unit-chiefs patch unknown userId 400 (404 N/A)", "/psychiatry/unit-chiefs", accounts.hod0, { unit: "Unit 1", userId: 999999 }, 400, "PATCH");
  assert.equal((await request(base, "/psychiatry/unit-chiefs", accounts.hod0, "PATCH", { unit: "Unit 1", userId: accounts.student0.id })).status, 400);
  assert.equal((await request(base, "/psychiatry/unit-chiefs", accounts.hod0, "PATCH", { unit: "Unit 1", userId: accounts.pending0.id })).status, 400);
  assert.equal((await request(base, "/psychiatry/unit-chiefs", accounts.hod1, "PATCH", { departmentId: departmentIds[0], unit: "Unit 1", userId: accounts.faculty1.id })).status, 400);

  const patchOk = await evidence("unit-chiefs patch hod 200", "/psychiatry/unit-chiefs", accounts.hod0, patchBody, 200, "PATCH");
  assert.deepEqual(patchOk.body, { unit: "Unit 1", userId: accounts.faculty20.id, name: "Pediatrics Test faculty2" });
  const [storedChief] = await db.select().from(psychiatryUnitChiefsTable)
    .where(and(eq(psychiatryUnitChiefsTable.departmentId, departmentIds[0]), eq(psychiatryUnitChiefsTable.unit, "Unit 1")));
  assert.equal(storedChief.userId, accounts.faculty20.id);
  assert.equal(storedChief.updatedBy, accounts.hod0.id);

  // Restore Unit 1 chief to faculty0 for subsequent tests
  assert.equal((await request(base, "/psychiatry/unit-chiefs", accounts.hod0, "PATCH", { unit: "Unit 1", userId: accounts.faculty0.id })).status, 200);
});

test("Task 3: unit-chief routing, edit-after-verification, and previous-verification audit on psychiatry entries", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const longPath = "/psychiatry/entries/long";
  const longValues = {
    age: "31",
    sex: "Female",
    month: "2026-10",
    diagnosis: "6A70",
    unit: "Unit 1",
    reviewerId: String(accounts.faculty20.id),
  };

  // POST /entries/long §11 (collection route: 404 N/A) + 409 missing chief + draft skip
  await evidence("long post unauthenticated", longPath, undefined, { values: longValues }, 401, "POST");
  await evidence("long post wrong role/dept", longPath, accounts.student2, { values: longValues }, 403, "POST");
  const missingChief = await evidence("long post missing chief 409", longPath, accounts.student1, {
    values: { ...longValues, reviewerId: String(accounts.faculty1.id) },
  }, 409, "POST");
  assert.equal(missingChief.body.message, "No unit chief is set for Unit 1. Ask your HOD to set one.");

  const draftNoChief = await request(base, longPath, accounts.student1, "POST", {
    values: { ...longValues, reviewerId: String(accounts.faculty1.id) },
    draft: true,
  });
  assert.equal(draftNoChief.status, 201);
  const [storedDraft] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, draftNoChief.body.id));
  assert.equal(storedDraft.reviewerId, null);
  assert.equal(storedDraft.consultantId, accounts.faculty1.id);

  const missingChiefEditLong = await request(base, `${longPath}/${draftNoChief.body.id}`, accounts.student1, "PATCH", {
    values: { ...longValues, reviewerId: String(accounts.faculty1.id) },
    revision: 1,
  });
  assert.equal(missingChiefEditLong.status, 409);
  assert.equal(missingChiefEditLong.body.message, "No unit chief is set for Unit 1. Ask your HOD to set one.");

  const createdLong = await evidence("long post with chief 201", longPath, resident, { values: longValues }, 201, "POST");
  const longId = createdLong.body.id;
  console.log(JSON.stringify({ case: "long post 404", note: "N/A: collection POST has no row id" }));

  const [storedLong] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, longId));
  assert.equal(storedLong.reviewerId, accounts.faculty0.id);
  assert.equal(storedLong.consultantId, accounts.faculty20.id);

  await evidence("reviews get unauthenticated", "/psychiatry/reviews", undefined, undefined, 401, "GET");
  const namedConsultantQueue = await evidence("reviews get non-chief professor excludes entry", "/psychiatry/reviews", accounts.faculty20, undefined, 200, "GET");
  assert.equal(namedConsultantQueue.body.some((entry: { id: number }) => entry.id === longId), false);
  const chiefQueue = await evidence("reviews get assigned chief sees consultantName", "/psychiatry/reviews", accounts.faculty0, undefined, 200, "GET");
  const queuedLong = chiefQueue.body.find((entry: { id: number }) => entry.id === longId);
  assert.equal(queuedLong.reviewerName, "Pediatrics Test faculty");
  assert.equal(queuedLong.consultantName, "Pediatrics Test faculty2");
  console.log(JSON.stringify({ case: "reviews get 404", note: "N/A: collection GET has no row id" }));

  // Entries without a unit (C-L) keep named consultant as reviewerId and consultantId null
  const clCreated = await request(base, "/psychiatry/entries/cl", resident, "POST", {
    values: { month: "2026-10", reviewerId: String(accounts.faculty20.id) },
    rows: [{ diagnosisCode: "6A70", medical: "", count: 1, tags: [], department: "Medicine", icu: "" }],
  });
  assert.equal(clCreated.status, 201);
  const [storedCl] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, clCreated.body.id));
  assert.equal(storedCl.reviewerId, accounts.faculty20.id);
  assert.equal(storedCl.consultantId, null);

  // Verify the long case as the Unit 1 chief
  assert.equal((await request(base, `/psychiatry/reviews/${longId}`, accounts.faculty0, "PATCH", {
    status: "verified",
    comment: "Verified by unit 1 chief",
    revision: 1,
  })).status, 200);

  // Verified entry cannot be saved as a draft (A6 -> 400) or edited with stale revision (409)
  assert.equal((await request(base, `${longPath}/${longId}`, resident, "PATCH", {
    values: { ...longValues, age: "32" },
    draft: true,
    revision: 2,
  })).status, 400);
  assert.equal((await request(base, `${longPath}/${longId}`, resident, "PATCH", {
    values: { ...longValues, age: "32" },
    revision: 1,
  })).status, 409);

  // PATCH /entries/long/:id on verified entry §11 (changes unit to Unit 2, consultant to faculty0)
  const editVerifiedBody = {
    values: { ...longValues, age: "32", unit: "Unit 2", reviewerId: String(accounts.faculty0.id) },
    revision: 2,
  };
  await evidence("verified long patch unauthenticated", `${longPath}/${longId}`, undefined, editVerifiedBody, 401);
  await evidence("verified long patch other resident", `${longPath}/${longId}`, accounts.student20, editVerifiedBody, 403);
  await evidence("verified long patch owner", `${longPath}/${longId}`, resident, editVerifiedBody, 200);
  await evidence("verified long patch nonexistent", `${longPath}/999999`, resident, editVerifiedBody, 404);

  const [afterEdit] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, longId));
  assert.equal(afterEdit.status, "pending");
  assert.equal(afterEdit.reviewerId, accounts.faculty20.id);
  assert.equal(afterEdit.consultantId, accounts.faculty0.id);
  assert.equal(afterEdit.previousVerifiedBy, accounts.faculty0.id);
  assert.ok(afterEdit.previousVerifiedAt);
  assert.equal(afterEdit.reviewedBy, null);
  assert.equal(afterEdit.reviewedAt, null);
  assert.equal(afterEdit.reviewNote, null);
  assert.equal(afterEdit.revision, 3);

  const ownerList = await request(base, "/psychiatry/entries", resident);
  const ownerEdited = ownerList.body.find((entry: { id: number }) => entry.id === longId);
  assert.equal(ownerEdited.reviewerName, "Pediatrics Test faculty2");
  assert.equal(ownerEdited.consultantName, "Pediatrics Test faculty");
  assert.equal(ownerEdited.previousVerifiedByName, "Pediatrics Test faculty");
  assert.ok(ownerEdited.previousVerifiedAt);

  const unit2Queue = await request(base, "/psychiatry/reviews", accounts.faculty20);
  const unit2Item = unit2Queue.body.find((entry: { id: number }) => entry.id === longId);
  assert.equal(unit2Item.consultantName, "Pediatrics Test faculty");
  assert.equal(unit2Item.previousVerifiedByName, "Pediatrics Test faculty");
  assert.ok(unit2Item.previousVerifiedAt);

  // Subsequent edit while pending preserves previousVerifiedBy and previousVerifiedAt
  assert.equal((await request(base, `${longPath}/${longId}`, resident, "PATCH", {
    values: { ...editVerifiedBody.values, age: "33" },
    revision: 3,
  })).status, 200);
  const [afterSecondEdit] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, longId));
  assert.equal(afterSecondEdit.previousVerifiedBy, accounts.faculty0.id);
  assert.equal(afterSecondEdit.previousVerifiedAt?.toISOString(), afterEdit.previousVerifiedAt?.toISOString());

  // Non-own shared session view must not expose consultant/previous-verification fields
  const sharedCp = await request(base, "/psychiatry/entries/a_cp", resident, "POST", {
    values: { date: "2026-10-20", diagnosis: "6A70", reviewerId: String(accounts.faculty0.id), attendees: [String(accounts.student20.id)] },
  });
  assert.equal(sharedCp.status, 201);
  assert.equal((await request(base, `/psychiatry/reviews/${sharedCp.body.id}`, accounts.faculty0, "PATCH", { status: "verified", revision: 1 })).status, 200);
  const peerList = await request(base, "/psychiatry/entries", accounts.student20);
  const peerCp = peerList.body.find((entry: { id: number }) => entry.id === sharedCp.body.id);
  assert.equal(Object.hasOwn(peerCp, "consultantName"), false);
  assert.equal(Object.hasOwn(peerCp, "previousVerifiedByName"), false);
  assert.equal(Object.hasOwn(peerCp, "previousVerifiedAt"), false);
});

test("Task 3: clinical psychology monthly sign-off, review with optional remark, and automatic re-verification on edits", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const monthPath = "/psychiatry/entries/psy-month";
  const signoffBody = { values: { month: "2026-07", reviewerId: String(accounts.faculty0.id) } };

  assert.equal(psychiatryPages["psy-month"].monthly, "signoff");
  // Monthly sign-offs now take a remark like every other verification screen.
  assert.equal(psychiatryPages["psy-month"].noComment, undefined);

  // Cannot submit psy-month with no intervention/assessment in that month or with diagnosis rows
  const missingPsy = await request(base, monthPath, resident, "POST", {
    values: { month: "2026-08", reviewerId: String(accounts.faculty0.id) },
  });
  assert.equal(missingPsy.status, 400);
  assert.equal(missingPsy.body.message, "Add an intervention or assessment for this month first");

  const intervention = await request(base, "/psychiatry/entries/psy-intervention", resident, "POST", {
    values: { month: "2026-07", name: "Motivational interviewing", role: "Performed" },
  });
  assert.equal(intervention.status, 201);

  assert.equal((await request(base, monthPath, resident, "POST", {
    ...signoffBody,
    rows: [row],
  })).status, 400);

  // POST /entries/psy-month §11 (collection route: 404 N/A)
  await evidence("psy-month post unauthenticated", monthPath, undefined, signoffBody, 401, "POST");
  await evidence("psy-month post forbidden faculty", monthPath, accounts.faculty0, signoffBody, 403, "POST");
  const createdSignoff = await evidence("psy-month post resident 201", monthPath, resident, signoffBody, 201, "POST");
  const signoffId = createdSignoff.body.id;
  console.log(JSON.stringify({ case: "psy-month post 404", note: "N/A: collection POST has no row id" }));

  // Unique index blocks duplicate sign-off for same month
  assert.equal((await request(base, monthPath, resident, "POST", signoffBody)).status, 409);

  // PATCH /reviews/:id on psy-month §11. A sign-off takes no rating.
  const ratedSignoff = await request(base, `/psychiatry/reviews/${signoffId}`, accounts.faculty0, "PATCH", {
    status: "verified",
    reviewRating: "met",
    revision: 1,
  });
  assert.equal(ratedSignoff.status, 400);
  assert.equal(ratedSignoff.body.message, "This entry does not take a rating.");

  await evidence("psy-month review unauthenticated", `/psychiatry/reviews/${signoffId}`, undefined, { status: "verified", revision: 1 }, 401);
  await evidence("psy-month review unassigned faculty", `/psychiatry/reviews/${signoffId}`, accounts.faculty20, { status: "verified", revision: 1 }, 403);
  await evidence("psy-month review assigned faculty no comment", `/psychiatry/reviews/${signoffId}`, accounts.faculty0, { status: "verified", revision: 1 }, 200);
  await evidence("psy-month review nonexistent", "/psychiatry/reviews/999999", accounts.faculty0, { status: "verified", revision: 1 }, 404);

  const [verifiedSignoff] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, signoffId));
  assert.equal(verifiedSignoff.status, "verified");
  assert.equal(verifiedSignoff.reviewNote, null);

  // Adding a psy-assessment in verified 2026-07 resets sign-off to pending (A3)
  const assessment = await request(base, "/psychiatry/entries/psy-assessment", resident, "POST", {
    values: { month: "2026-07", name: "MMSE", role: "Performed" },
  });
  assert.equal(assessment.status, 201);

  const [resetAfterPost] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, signoffId));
  assert.equal(resetAfterPost.status, "pending");
  assert.equal(resetAfterPost.previousVerifiedBy, accounts.faculty0.id);
  assert.ok(resetAfterPost.previousVerifiedAt);
  assert.equal(resetAfterPost.reviewedBy, null);
  assert.equal(resetAfterPost.reviewedAt, null);
  assert.equal(resetAfterPost.revision, 3);

  // Re-verify sign-off, then edit the psy-assessment -> resets again
  assert.equal((await request(base, `/psychiatry/reviews/${signoffId}`, accounts.faculty0, "PATCH", {
    status: "verified",
    comment: "",
    revision: 3,
  })).status, 200);

  assert.equal((await request(base, `/psychiatry/entries/psy-assessment/${assessment.body.id}`, resident, "PATCH", {
    values: { month: "2026-07", name: "MoCA", role: "Performed" },
    revision: 1,
  })).status, 200);

  const [resetAfterPatch] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, signoffId));
  assert.equal(resetAfterPatch.status, "pending");
  assert.equal(resetAfterPatch.previousVerifiedBy, accounts.faculty0.id);
  assert.equal(resetAfterPatch.revision, 5);

  // Re-verify 2026-07 sign-off (revision 5 -> 6), then POST /entries/psy-intervention §11 + month-reset assertion
  assert.equal((await request(base, `/psychiatry/reviews/${signoffId}`, accounts.faculty0, "PATCH", {
    status: "verified",
    revision: 5,
  })).status, 200);

  const interventionPostBody = { values: { month: "2026-07", name: "Family therapy", role: "Observed" } };
  await evidence("psy-intervention post unauthenticated", "/psychiatry/entries/psy-intervention", undefined, interventionPostBody, 401, "POST");
  await evidence("psy-intervention post forbidden role (wrong-owner N/A: studentId from req.user)", "/psychiatry/entries/psy-intervention", accounts.faculty0, interventionPostBody, 403, "POST");
  const postedIntervention = await evidence("psy-intervention post resident resets verified month", "/psychiatry/entries/psy-intervention", resident, interventionPostBody, 201, "POST");
  console.log(JSON.stringify({ case: "psy-intervention post 404", note: "N/A: collection POST has no row id" }));

  const [resetAfterIntPost] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, signoffId));
  assert.equal(resetAfterIntPost.status, "pending");
  assert.equal(resetAfterIntPost.previousVerifiedBy, accounts.faculty0.id);
  assert.ok(resetAfterIntPost.previousVerifiedAt);
  assert.equal(resetAfterIntPost.reviewedBy, null);
  assert.equal(resetAfterIntPost.reviewedAt, null);
  assert.equal(resetAfterIntPost.revision, 7);

  // Re-verify 2026-07 sign-off (revision 7 -> 8), then PATCH /entries/psy-intervention/:id §11 + month-reset assertion
  assert.equal((await request(base, `/psychiatry/reviews/${signoffId}`, accounts.faculty0, "PATCH", {
    status: "verified",
    revision: 7,
  })).status, 200);

  const intPatchPath = `/psychiatry/entries/psy-intervention/${postedIntervention.body.id}`;
  const intPatchBody = { values: { month: "2026-07", name: "Family therapy updated", role: "Performed" }, revision: 1 };
  await evidence("psy-intervention patch unauthenticated", intPatchPath, undefined, intPatchBody, 401);
  await evidence("psy-intervention patch wrong resident", intPatchPath, accounts.student20, intPatchBody, 403);
  await evidence("psy-intervention patch owner resets verified month", intPatchPath, resident, intPatchBody, 200);
  await evidence("psy-intervention patch nonexistent", "/psychiatry/entries/psy-intervention/999999", resident, intPatchBody, 404);

  const [resetAfterIntPatch] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, signoffId));
  assert.equal(resetAfterIntPatch.status, "pending");
  assert.equal(resetAfterIntPatch.previousVerifiedBy, accounts.faculty0.id);
  assert.ok(resetAfterIntPatch.previousVerifiedAt);
  assert.equal(resetAfterIntPatch.reviewedBy, null);
  assert.equal(resetAfterIntPatch.reviewedAt, null);
  assert.equal(resetAfterIntPatch.revision, 9);

  // Rejected sign-off without comment succeeds and is NOT reset when adding an intervention in that month (A3)
  assert.equal((await request(base, "/psychiatry/entries/psy-intervention", resident, "POST", {
    values: { month: "2026-06", name: "Supportive therapy", role: "Observed" },
  })).status, 201);
  const juneSignoff = await request(base, monthPath, resident, "POST", {
    values: { month: "2026-06", reviewerId: String(accounts.faculty0.id) },
  });
  assert.equal(juneSignoff.status, 201);
  assert.equal((await request(base, `/psychiatry/reviews/${juneSignoff.body.id}`, accounts.faculty0, "PATCH", {
    status: "rejected",
    revision: 1,
  })).status, 200);
  assert.equal((await request(base, "/psychiatry/entries/psy-assessment", resident, "POST", {
    values: { month: "2026-06", name: "BPRS", role: "Observed" },
  })).status, 201);
  const [juneAfterPsyAdd] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, juneSignoff.body.id));
  assert.equal(juneAfterPsyAdd.status, "rejected");

  // PATCH psy-month to a month with no psychology activity fails with 400
  assert.equal((await request(base, `${monthPath}/${juneSignoff.body.id}`, resident, "PATCH", {
    values: { month: "2026-05", reviewerId: String(accounts.faculty0.id) },
    revision: 2,
  })).status, 400);

  // PATCH /entries/psy-month/:id §11
  const junePatchPath = `${monthPath}/${juneSignoff.body.id}`;
  const junePatchBody = { values: { month: "2026-06", reviewerId: String(accounts.faculty20.id) }, revision: 2 };
  await evidence("psy-month patch unauthenticated", junePatchPath, undefined, junePatchBody, 401);
  await evidence("psy-month patch wrong resident", junePatchPath, accounts.student20, junePatchBody, 403);
  await evidence("psy-month patch owner", junePatchPath, resident, junePatchBody, 200);
  await evidence("psy-month patch nonexistent", `${monthPath}/999999`, resident, junePatchBody, 404);

  const [juneAfterPatch] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, juneSignoff.body.id));
  assert.equal(juneAfterPatch.status, "pending");
  assert.equal(juneAfterPatch.reviewerId, accounts.faculty20.id);
  assert.equal(juneAfterPatch.revision, 3);
});

test("Task 3: short case unit-chief routing, verified edit re-verification, and non-short-case lock", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const shortPath = `/students/${resident.studentId}/case-logs`;
  const shortDetails = {
    seenIn: "OPD" as const,
    diagnosisCode: "6A70",
    tags: ["Adult psychiatry"],
    activities: ["History"],
    referredFrom: "" as const,
    unit: "Unit 1" as const,
  };
  const postBody = {
    supervisorId: accounts.faculty20.id,
    date: "2026-10-22",
    patientAge: "29",
    patientGender: "female" as const,
    diagnosisFinal: "6A70",
    category: SHORT_CASE_CATEGORY,
    customFields: {
      psychiatryConsultantId: "999",
      psychiatryConsultantName: "Spoofed",
      psychiatryPreviousVerifiedBy: "999",
      psychiatryPreviousVerifiedAt: "2020-01-01T00:00:00.000Z",
    },
    psychiatryShortCase: shortDetails,
  };

  // POST short case §11 + missing chief 409
  await evidence("short case post unauthenticated", shortPath, undefined, postBody, 401, "POST");
  await evidence("short case post wrong student", shortPath, accounts.student20, postBody, 403, "POST");
  const missingChiefShort = await evidence("short case post missing chief 409", `/students/${accounts.student1.studentId}/case-logs`, accounts.student1, {
    ...postBody,
    supervisorId: accounts.faculty1.id,
  }, 409, "POST");
  assert.equal(missingChiefShort.body.message, "No unit chief is set for Unit 1. Ask your HOD to set one.");

  const createdShort = await evidence("short case post with unit chief 201", shortPath, resident, postBody, 201, "POST");
  const shortId = createdShort.body.id;
  console.log(JSON.stringify({ case: "short case post 404", note: "N/A: collection POST has no row id" }));

  // Routed to Unit 1 chief (faculty0), named consultant snapshot saved (faculty20), client customFields ignored
  assert.equal(createdShort.body.supervisorId, accounts.faculty0.id);
  assert.equal(createdShort.body.customFields.psychiatryConsultantId, String(accounts.faculty20.id));
  assert.equal(createdShort.body.customFields.psychiatryConsultantName, "Pediatrics Test faculty2");
  assert.equal(createdShort.body.customFields.psychiatryPreviousVerifiedBy, undefined);
  assert.equal(createdShort.body.customFields.psychiatryPreviousVerifiedAt, undefined);

  // Unit 1 chief verifies the short case
  const verifiedShort = await request(base, `/logs/case/${shortId}/review`, accounts.faculty0, "PATCH", {
    status: "verified",
    comments: "Short case approved",
  });
  assert.equal(verifiedShort.status, 200);
  assert.equal(verifiedShort.body.status, "verified");

  // PATCH verified short case §11 (switches to Unit 2, preserves consultant faculty20 when supervisorId omitted)
  const patchVerifiedShortBody = {
    patientAge: "30",
    customFields: {
      psychiatryPreviousVerifiedBy: "999",
      psychiatryPreviousVerifiedAt: "2020-01-01T00:00:00.000Z",
    },
    psychiatryShortCase: { ...shortDetails, unit: "Unit 2" as const },
  };
  await evidence("verified short case patch unauthenticated", `${shortPath}/${shortId}`, undefined, patchVerifiedShortBody, 401);
  await evidence("verified short case patch wrong student", `${shortPath}/${shortId}`, accounts.student20, patchVerifiedShortBody, 403);
  const patchedShort = await evidence("verified short case patch owner", `${shortPath}/${shortId}`, resident, patchVerifiedShortBody, 200);
  await evidence("verified short case patch nonexistent", `${shortPath}/999999`, resident, patchVerifiedShortBody, 404);

  assert.equal(patchedShort.body.status, "pending");
  assert.equal(patchedShort.body.supervisorId, accounts.faculty20.id);
  assert.equal(patchedShort.body.reviewedBy, null);
  assert.equal(patchedShort.body.reviewedAt, null);
  assert.equal(patchedShort.body.facultyRemarks, null);
  assert.equal(patchedShort.body.customFields.psychiatryConsultantId, String(accounts.faculty20.id));
  assert.equal(patchedShort.body.customFields.psychiatryConsultantName, "Pediatrics Test faculty2");
  assert.equal(patchedShort.body.customFields.psychiatryPreviousVerifiedBy, String(accounts.faculty0.id));
  assert.equal(typeof verifiedShort.body.reviewedAt, "string");
  assert.equal(patchedShort.body.customFields.psychiatryPreviousVerifiedAt, verifiedShort.body.reviewedAt);

  // Non-short-case verified case log remains uneditable (400)
  const regularCase = await request(base, `/students/${accounts.student2.studentId}/case-logs`, accounts.student2, "POST", {
    supervisorId: accounts.faculty2.id,
    date: "2026-10-22",
    patientAge: "40",
    patientGender: "male",
    diagnosisFinal: "Synthetic non-short case",
  });
  assert.equal(regularCase.status, 201);
  assert.equal((await request(base, `/logs/case/${regularCase.body.id}/review`, accounts.faculty2, "PATCH", { status: "verified" })).status, 200);
  const regularEdit = await request(base, `/students/${accounts.student2.studentId}/case-logs/${regularCase.body.id}`, accounts.student2, "PATCH", {
    diagnosisFinal: "Should not edit verified non-short case",
  });
  assert.equal(regularEdit.status, 400);
  assert.equal(regularEdit.body.message, "Only pending or rejected logs can be edited");

  // M6: returned (rejected) short case keeps reviewedBy and reviewedAt after the resident revises it
  const { customFields: _spoofedCustomFields, ...cleanPostBody } = postBody;
  const returnedShort = await request(base, shortPath, resident, "POST", cleanPostBody);
  assert.equal(returnedShort.status, 201);
  const rejectedShort = await request(base, `/logs/case/${returnedShort.body.id}/review`, accounts.faculty0, "PATCH", {
    status: "rejected",
    comments: "Add MSE detail",
  });
  assert.equal(rejectedShort.status, 200);
  assert.equal(rejectedShort.body.reviewedBy, accounts.faculty0.id);
  assert.equal(typeof rejectedShort.body.reviewedAt, "string");

  const revisedRejectedShort = await request(base, `${shortPath}/${returnedShort.body.id}`, resident, "PATCH", {
    patientAge: "30",
    psychiatryShortCase: shortDetails,
  });
  assert.equal(revisedRejectedShort.status, 200);
  assert.equal(revisedRejectedShort.body.status, "pending");
  assert.equal(revisedRejectedShort.body.facultyRemarks, null);
  assert.equal(revisedRejectedShort.body.reviewedBy, accounts.faculty0.id);
  assert.equal(revisedRejectedShort.body.reviewedAt, rejectedShort.body.reviewedAt);
  assert.equal(revisedRejectedShort.body.customFields.psychiatryPreviousVerifiedBy, undefined);
  assert.equal(revisedRejectedShort.body.customFields.psychiatryPreviousVerifiedAt, undefined);

  // m4: short-case PATCH without unit sets supervisorId to the named consultant and drops the chief
  const noUnitPatch = await request(base, `${shortPath}/${returnedShort.body.id}`, resident, "PATCH", {
    patientAge: "31",
    psychiatryShortCase: {
      seenIn: "OPD",
      diagnosisCode: "6A70",
      tags: ["Adult psychiatry"],
      activities: ["History"],
      referredFrom: "",
    },
  });
  assert.equal(noUnitPatch.status, 200);
  assert.equal(noUnitPatch.body.supervisorId, accounts.faculty20.id);
  assert.equal(noUnitPatch.body.customFields.psychiatryUnit, undefined);
  assert.equal(noUnitPatch.body.customFields.psychiatryConsultantId, undefined);
  assert.equal(noUnitPatch.body.customFields.psychiatryConsultantName, undefined);

  // m1: short-case PATCH adding a unit without a chief returns 409
  const dept1ShortPath = `/students/${accounts.student1.studentId}/case-logs`;
  const dept1Short = await request(base, dept1ShortPath, accounts.student1, "POST", {
    supervisorId: accounts.faculty1.id,
    date: "2026-10-22",
    patientAge: "29",
    patientGender: "female",
    diagnosisFinal: "6A70",
    category: SHORT_CASE_CATEGORY,
    psychiatryShortCase: {
      seenIn: "OPD",
      diagnosisCode: "6A70",
      tags: ["Adult psychiatry"],
      activities: ["History"],
      referredFrom: "",
    },
  });
  assert.equal(dept1Short.status, 201);
  const missingChiefShortPatch = await request(base, `${dept1ShortPath}/${dept1Short.body.id}`, accounts.student1, "PATCH", {
    psychiatryShortCase: shortDetails,
  });
  assert.equal(missingChiefShortPatch.status, 409);
  assert.equal(missingChiefShortPatch.body.message, "No unit chief is set for Unit 1. Ask your HOD to set one.");
});

test("short-case PATCH without unit when stored consultant is deactivated returns 400", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const shortPath = `/students/${resident.studentId}/case-logs`;
  const [tempConsultant] = await db.insert(usersTable).values({
    fullName: "Temp Short Case Consultant",
    email: "temp-short-case-consultant@example.test",
    role: "professor",
    status: "approved",
    departmentId: departmentIds[0],
    passwordHash: "unused",
  }).returning();

  const created = await request(base, shortPath, resident, "POST", {
    supervisorId: tempConsultant.id,
    date: "2026-10-22",
    patientAge: "29",
    patientGender: "female",
    diagnosisFinal: "6A70",
    category: SHORT_CASE_CATEGORY,
    psychiatryShortCase: {
      seenIn: "OPD",
      diagnosisCode: "6A70",
      tags: ["Adult psychiatry"],
      activities: ["History"],
      referredFrom: "",
      unit: "Unit 1",
    },
  });
  assert.equal(created.status, 201);

  await db.update(usersTable).set({ status: "rejected" }).where(eq(usersTable.id, tempConsultant.id));

  const patched = await request(base, `${shortPath}/${created.body.id}`, resident, "PATCH", {
    patientAge: "30",
    psychiatryShortCase: {
      seenIn: "OPD",
      diagnosisCode: "6A70",
      tags: ["Adult psychiatry"],
      activities: ["History"],
      referredFrom: "",
    },
  });
  assert.equal(patched.status, 400);
  assert.equal(patched.body.message, "The recorded consultant is no longer active. Choose a consultant.");
});

test("Part 1: Lectures section is removed and Seminars is renamed Lecture / Seminar", async () => {
  const navLinks: ReadonlyArray<readonly string[]> = psychiatryNavigation.flatMap(({ links }) => [...links]);
  assert.equal(navLinks.some(([key]) => key === "a_lecture"), false);
  assert.equal(psychiatryPages.a_lecture, undefined);
  assert.equal(psychiatryPages.a_sem.title, "Lecture / Seminar");
  assert.equal(navLinks.find(([key]) => key === "a_sem")?.[1], "Lecture / Seminar");
  const rejectedLecture = await evidence(
    "removed a_lecture section rejected",
    "/psychiatry/entries/a_lecture",
    accounts.student0,
    { values: { date: "2026-12-01", topic: "Synthetic topic", reviewerId: String(accounts.faculty0.id) } },
    400,
    "POST",
  );
  assert.equal(rejectedLecture.body.message, "Invalid Psychiatry entry");
});

test("Part 2: co-presenter validation, persistence, visibility, psychiatryPresentedByMe, and §11 evidence", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const reviewer = accounts.faculty0;

  // Unit cases for psychiatryPresentedByMe and visibleWhen
  assert.equal(psychiatryPresentedByMe({ section: "a_sem", own: true, values: { date: "2026-12-02", topic: "Seminar" } }), true);
  assert.equal(psychiatryPresentedByMe({ section: "a_sem", own: false, coPresenter: false, values: { date: "2026-12-02", topic: "Seminar" } }), false);
  assert.equal(psychiatryPresentedByMe({ section: "a_ug", own: false, coPresenter: true, values: { date: "2026-12-02", topic: "UG class" } }), true);
  assert.equal(psychiatryPresentedByMe({ section: "a_cme", own: true, values: { date: "2026-12-02", role: "Attended", topic: "CME" } }), false);
  assert.equal(psychiatryPresentedByMe({ section: "a_intern", own: true, values: { date: "2026-12-02", topic: "Intern training" } }), false);

  for (const section of ["a_cp", "a_sem", "a_jc", "a_ug", "a_cme"] as const) {
    assert.ok(psychiatryPages[section].fields.some((field) => field.key === "coPresenters"));
    assert.ok(psychiatryPages[section].fields.some((field) => field.key === "facultyCoPresenters"));
  }
  for (const section of ["a_intern", "comm"] as const) {
    assert.equal(psychiatryPages[section].fields.some((field) => field.key === "coPresenters" || field.key === "facultyCoPresenters"), false);
  }
  const cmeCoField = psychiatryPages.a_cme.fields.find((field) => field.key === "coPresenters")!;
  assert.equal(psychiatryFieldVisible(cmeCoField, { role: "Attended" }), false);
  assert.equal(psychiatryFieldVisible(cmeCoField, { role: "Paper presented" }), true);
  assert.equal(psychiatryFieldVisible(cmeCoField, { role: "Poster presented" }), true);

  // Create a third department-0 resident so attendee and co-presenter can be tested on the same session
  const [attendeeUser] = await db.insert(usersTable).values({
    fullName: "Pediatrics Test student3",
    email: "student3-copresenter@example.test",
    role: "student",
    status: "approved",
    departmentId: departmentIds[0],
    passwordHash: "unused",
  }).returning();
  const [attendeeStudent] = await db.insert(studentsTable).values({
    userId: attendeeUser.id,
    batch: "2026",
    registrationNumber: "TEST-" + attendeeUser.id,
    kuhsId: "UNIV-" + attendeeUser.id,
    specialty: "Pediatrics",
    dateOfJoining: "2026-01-01",
  }).returning();
  const attendeeResident: Account = {
    id: attendeeUser.id,
    email: attendeeUser.email,
    role: "student",
    departmentId: departmentIds[0],
    studentId: attendeeStudent.id,
    token: jwt.sign({ id: attendeeUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
  };

  // Validation cases (all -> 400)
  const semPath = "/psychiatry/entries/a_sem";
  const semBase = { date: "2026-12-02", topic: "Synthetic seminar", reviewerId: String(reviewer.id) };

  const validationCases: Array<[string, string, Record<string, unknown>, string?]> = [
    ["cross-department PG co-presenter", semPath, { ...semBase, coPresenters: [String(accounts.student1.id)] }, "Select active participants from your department"],
    ["cross-department faculty co-presenter", semPath, { ...semBase, facultyCoPresenters: [String(accounts.faculty1.id)] }, "Select active participants from your department"],
    ["faculty id in coPresenters", semPath, { ...semBase, coPresenters: [String(accounts.faculty20.id)] }, "Select active participants from your department"],
    ["student id in facultyCoPresenters", semPath, { ...semBase, facultyCoPresenters: [String(accounts.student20.id)] }, "Select active participants from your department"],
    ["unapproved user in coPresenters", semPath, { ...semBase, coPresenters: [String(accounts.pending0.id)] }, "Select active participants from your department"],
    ["duplicate id in coPresenters", semPath, { ...semBase, coPresenters: [String(accounts.student20.id), String(accounts.student20.id)] }, "Check co-presented with (pgs)."],
    ["duplicate id in facultyCoPresenters", semPath, { ...semBase, facultyCoPresenters: [String(accounts.faculty20.id), String(accounts.faculty20.id)] }, "Check co-presented with (faculty)."],
    ["self in coPresenters", semPath, { ...semBase, coPresenters: [String(resident.id)] }, "You cannot list yourself as a co-presenter."],
    ["PG user as both co-presenter and attendee", semPath, { ...semBase, coPresenters: [String(accounts.student20.id)], attendees: [String(accounts.student20.id)] }, "A person cannot be both a co-presenter and an attendee."],
    ["faculty user as both co-presenter and attendee", semPath, { ...semBase, facultyCoPresenters: [String(accounts.faculty20.id)], facultyAttendees: [String(accounts.faculty20.id)] }, "A person cannot be both a co-presenter and an attendee."],
    ["reviewer listed in facultyCoPresenters", semPath, { ...semBase, facultyCoPresenters: [String(reviewer.id)] }, "The verifying faculty member cannot be a co-presenter."],
    ["a_cme Attended with PG co-presenter", "/psychiatry/entries/a_cme", { date: "2026-12-02", role: "Attended", topic: "Annual Conference", coPresenters: [String(accounts.student20.id)] }, "Co-presenters apply only to paper or poster presentations."],
    ["a_cme Attended with faculty co-presenter", "/psychiatry/entries/a_cme", { date: "2026-12-02", role: "Attended", topic: "Annual Conference", facultyCoPresenters: [String(accounts.faculty20.id)] }, "Co-presenters apply only to paper or poster presentations."],
    ["a_intern rejects coPresenters", "/psychiatry/entries/a_intern", { date: "2026-12-02", topic: "Intern session", coPresenters: [String(accounts.student20.id)] }],
    ["a_intern rejects facultyCoPresenters", "/psychiatry/entries/a_intern", { date: "2026-12-02", topic: "Intern session", facultyCoPresenters: [String(accounts.faculty20.id)] }],
  ];

  for (const [label, path, values, expectedMessage] of validationCases) {
    const res = await request(base, path, resident, "POST", { values });
    assert.equal(res.status, 400, label);
    if (expectedMessage) assert.equal(res.body.message, expectedMessage, label);
  }

  // Happy path: create a_sem with PG and faculty co-presenters plus PG and faculty attendees
  const semValues = {
    ...semBase,
    coPresenters: [String(accounts.student20.id)],
    facultyCoPresenters: [String(accounts.faculty20.id)],
    attendees: [String(attendeeResident.id)],
    facultyAttendees: [String(accounts.hod0.id)],
    discussion: "Synthetic seminar discussion points",
  };
  const createdSem = await request(base, semPath, resident, "POST", { values: semValues });
  assert.equal(createdSem.status, 201);
  const semId = createdSem.body.id;

  const [storedSem] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, semId));
  assert.equal(Object.hasOwn(storedSem.values, "coPresenters"), false);
  assert.equal(Object.hasOwn(storedSem.values, "facultyCoPresenters"), false);

  const memberRows = await db.select().from(psychiatryAttendeesTable).where(eq(psychiatryAttendeesTable.entryId, semId));
  assert.deepEqual(
    memberRows.map(({ userId, role }) => ({ userId, role })).sort((a, b) => a.userId - b.userId),
    [
      { userId: accounts.hod0.id, role: "attendee" as const },
      { userId: accounts.faculty20.id, role: "co_presenter" as const },
      { userId: accounts.student20.id, role: "co_presenter" as const },
      { userId: attendeeResident.id, role: "attendee" as const },
    ].sort((a, b) => a.userId - b.userId),
  );

  // Owner GET
  const ownerEntries = await request(base, "/psychiatry/entries", resident);
  assert.equal(ownerEntries.status, 200);
  const ownerSem = ownerEntries.body.find((entry: { id: number }) => entry.id === semId);
  assert.deepEqual(ownerSem.coPresenterNames, ["Pediatrics Test student2"]);
  assert.deepEqual(ownerSem.facultyCoPresenterNames, ["Pediatrics Test faculty2"]);
  assert.deepEqual(ownerSem.coPresenterIds, [accounts.student20.id]);
  assert.deepEqual(ownerSem.facultyCoPresenterIds, [accounts.faculty20.id]);
  assert.deepEqual(ownerSem.pgAttendeeNames, ["Pediatrics Test student3"]);
  assert.deepEqual(ownerSem.facultyAttendeeNames, ["Pediatrics Test hod"]);
  assert.deepEqual([...ownerSem.attendeeNames].sort(), ["Pediatrics Test hod", "Pediatrics Test student3"]);
  assert.equal(ownerSem.residentName, undefined);

  // Reviewer queue GET shows co-presenter names without IDs
  const reviewQueue = await request(base, "/psychiatry/reviews", reviewer);
  assert.equal(reviewQueue.status, 200);
  const queuedSem = reviewQueue.body.find((entry: { id: number }) => entry.id === semId);
  assert.deepEqual(queuedSem.coPresenterNames, ["Pediatrics Test student2"]);
  assert.deepEqual(queuedSem.facultyCoPresenterNames, ["Pediatrics Test faculty2"]);
  assert.equal(queuedSem.coPresenterIds, undefined);
  assert.equal(queuedSem.facultyCoPresenterIds, undefined);

  // Co-presenter GET while pending
  const coPresenterPending = await request(base, "/psychiatry/entries", accounts.student20);
  assert.equal(coPresenterPending.status, 200);
  const coSemPending = coPresenterPending.body.find((entry: { id: number }) => entry.id === semId);
  assert.equal(coSemPending.own, false);
  assert.equal(coSemPending.coPresenter, true);
  assert.equal(coSemPending.status, "pending");
  assert.deepEqual(coSemPending.coPresenterNames, ["Pediatrics Test student2"]);
  assert.equal(coSemPending.values.discussion, undefined);
  assert.equal(Object.hasOwn(coSemPending, "reviewerId"), false);
  assert.equal(coSemPending.facultyCoPresenterNames, undefined);
  assert.equal(coSemPending.coPresenterIds, undefined);
  assert.deepEqual(Object.keys(coSemPending).sort(), [
    "attendeeNames",
    "coPresenter",
    "coPresenterNames",
    "id",
    "own",
    "residentName",
    "section",
    "status",
    "values",
  ]);
  assert.deepEqual(Object.keys(coSemPending.values).sort(), ["date", "topic"]);
  assert.equal(coSemPending.residentName, "Pediatrics Test student");

  // Attendee on the same entry sees coPresenter: false and no coPresenterNames key
  const attendeeEntries = await request(base, "/psychiatry/entries", attendeeResident);
  assert.equal(attendeeEntries.status, 200);
  const attSem = attendeeEntries.body.find((entry: { id: number }) => entry.id === semId);
  assert.equal(attSem.own, false);
  assert.equal(attSem.coPresenter, false);
  assert.equal(Object.hasOwn(attSem, "coPresenterNames"), false);
  assert.equal(Object.hasOwn(attSem, "residentName"), false);

  // §11 evidence
  await evidence("co-presenter entries unauthenticated", "/psychiatry/entries", undefined, undefined, 401, "GET");
  await evidence(
    "co-presenter patch owner entry forbidden",
    `${semPath}/${semId}`,
    accounts.student20,
    { values: semValues, revision: 1 },
    403,
    "PATCH",
  );
  const coGetEvidence = await evidence("co-presenter entries get", "/psychiatry/entries", accounts.student20, undefined, 200, "GET");
  const coGetRow = coGetEvidence.body.find((entry: { id: number }) => entry.id === semId);
  assert.ok(coGetRow);
  assert.equal(coGetRow.coPresenter, true);
  assert.equal(coGetRow.residentName, "Pediatrics Test student");
  assert.equal(coGetRow.values.discussion, undefined);
  assert.equal(coGetRow.values.points, undefined);
  assert.equal(coGetRow.values.role, undefined);
  assert.equal(coGetRow.role, undefined);
  assert.equal(coGetRow.studentId, undefined);
  assert.equal(coGetRow.reviewerId, undefined);
  assert.equal(coGetRow.coPresenterIds, undefined);
  assert.equal(coGetRow.facultyCoPresenterIds, undefined);
  await evidence(
    "owner patch nonexistent entry",
    `${semPath}/999999`,
    resident,
    { values: semValues, revision: 1 },
    404,
    "PATCH",
  );

  // Owner edit with invalid co-presenter (self) still enforces 400 after 404/403
  const ownerBadPatch = await request(base, `${semPath}/${semId}`, resident, "PATCH", {
    values: { ...semValues, coPresenters: [String(resident.id)] },
    revision: 1,
  });
  assert.equal(ownerBadPatch.status, 400);
  assert.equal(ownerBadPatch.body.message, "You cannot list yourself as a co-presenter.");

  // PATCH-path 400 validation cases while semId is pending at revision 1
  const patchValidationCases: Array<[string, Record<string, unknown>, string]> = [
    ["PATCH cross-department PG co-presenter", { ...semBase, coPresenters: [String(accounts.student1.id)] }, "Select active participants from your department"],
    ["PATCH cross-department faculty co-presenter", { ...semBase, facultyCoPresenters: [String(accounts.faculty1.id)] }, "Select active participants from your department"],
    ["PATCH faculty id in coPresenters", { ...semBase, coPresenters: [String(accounts.faculty20.id)] }, "Select active participants from your department"],
    ["PATCH student id in facultyCoPresenters", { ...semBase, facultyCoPresenters: [String(accounts.student20.id)] }, "Select active participants from your department"],
    ["PATCH duplicate id in coPresenters", { ...semBase, coPresenters: [String(accounts.student20.id), String(accounts.student20.id)] }, "Check co-presented with (pgs)."],
    ["PATCH duplicate id in facultyCoPresenters", { ...semBase, facultyCoPresenters: [String(accounts.faculty20.id), String(accounts.faculty20.id)] }, "Check co-presented with (faculty)."],
    ["PATCH PG user as both co-presenter and attendee", { ...semBase, coPresenters: [String(accounts.student20.id)], attendees: [String(accounts.student20.id)] }, "A person cannot be both a co-presenter and an attendee."],
    ["PATCH faculty user as both co-presenter and attendee", { ...semBase, facultyCoPresenters: [String(accounts.faculty20.id)], facultyAttendees: [String(accounts.faculty20.id)] }, "A person cannot be both a co-presenter and an attendee."],
    ["PATCH reviewer listed in facultyCoPresenters", { ...semBase, facultyCoPresenters: [String(reviewer.id)] }, "The verifying faculty member cannot be a co-presenter."],
  ];
  for (const [label, values, expectedMessage] of patchValidationCases) {
    const res = await request(base, `${semPath}/${semId}`, resident, "PATCH", { values, revision: 1 });
    assert.equal(res.status, 400, label);
    assert.equal(res.body.message, expectedMessage, label);
  }

  const cmeAttendedValues = { date: "2026-12-02", role: "Attended", topic: "Annual Conference" };
  const createdCmeAttended = await request(base, "/psychiatry/entries/a_cme", resident, "POST", { values: cmeAttendedValues });
  assert.equal(createdCmeAttended.status, 201);
  const cmeAttendedPath = `/psychiatry/entries/a_cme/${createdCmeAttended.body.id}`;
  for (const [label, extra] of [
    ["PATCH a_cme Attended with PG co-presenter", { coPresenters: [String(accounts.student20.id)] }],
    ["PATCH a_cme Attended with faculty co-presenter", { facultyCoPresenters: [String(accounts.faculty20.id)] }],
  ] as const) {
    const badCmePatch = await request(base, cmeAttendedPath, resident, "PATCH", {
      values: { ...cmeAttendedValues, ...extra },
      revision: 1,
    });
    assert.equal(badCmePatch.status, 400, label);
    assert.equal(badCmePatch.body.message, "Co-presenters apply only to paper or poster presentations.", label);
  }

  const [semAfterBadPatches] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, semId));
  assert.equal(semAfterBadPatches.revision, 1);

  // One verification by the chair shows as verified for the co-presenter
  assert.equal((await request(base, `/psychiatry/reviews/${semId}`, reviewer, "PATCH", { status: "verified", revision: 1 })).status, 200);
  const coPresenterVerified = await request(base, "/psychiatry/entries", accounts.student20);
  assert.equal(coPresenterVerified.status, 200);
  const coSemVerified = coPresenterVerified.body.find((entry: { id: number }) => entry.id === semId);
  assert.equal(coSemVerified.status, "verified");
  assert.equal(coSemVerified.coPresenter, true);
  assert.equal(coSemVerified.reviewerName, "Pediatrics Test faculty");
  assert.equal(coSemVerified.residentName, "Pediatrics Test student");

  // Owner removes the co-presenter by PATCH (current revision is 2): student20 no longer sees the row
  const removeCoPresenter = await request(base, `${semPath}/${semId}`, resident, "PATCH", {
    values: {
      ...semBase,
      coPresenters: [],
      facultyCoPresenters: [],
      attendees: [String(attendeeResident.id)],
      facultyAttendees: [String(accounts.hod0.id)],
      discussion: "Synthetic seminar discussion points",
    },
    revision: 2,
  });
  assert.equal(removeCoPresenter.status, 200);

  const coPresenterAfterRemove = await request(base, "/psychiatry/entries", accounts.student20);
  assert.equal(coPresenterAfterRemove.status, 200);
  assert.equal(coPresenterAfterRemove.body.some((entry: { id: number }) => entry.id === semId), false);

  // Owner re-adds the co-presenters by PATCH (current revision is 3)
  const restoreCoPresenter = await request(base, `${semPath}/${semId}`, resident, "PATCH", {
    values: semValues,
    revision: 3,
  });
  assert.equal(restoreCoPresenter.status, 200);

  const [storedSemAfterRestore] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, semId));
  assert.equal(Object.hasOwn(storedSemAfterRestore.values, "coPresenters"), false);
  assert.equal(Object.hasOwn(storedSemAfterRestore.values, "facultyCoPresenters"), false);

  const restoredMembers = await db.select().from(psychiatryAttendeesTable).where(eq(psychiatryAttendeesTable.entryId, semId));
  assert.equal(restoredMembers.find(({ userId }) => userId === accounts.student20.id)?.role, "co_presenter");
  assert.equal(restoredMembers.find(({ userId }) => userId === accounts.faculty20.id)?.role, "co_presenter");

  const coPresenterAfterRestore = await request(base, "/psychiatry/entries", accounts.student20);
  assert.equal(coPresenterAfterRestore.status, 200);
  const restoredCoSem = coPresenterAfterRestore.body.find((entry: { id: number }) => entry.id === semId);
  assert.ok(restoredCoSem);
  assert.equal(restoredCoSem.coPresenter, true);
  assert.equal(restoredCoSem.residentName, "Pediatrics Test student");

  // a_cme Poster presented with co-presenter: co-presenter sees row with coPresenter: true and psychiatryPresentedByMe returns true
  const createdCme = await request(base, "/psychiatry/entries/a_cme", resident, "POST", {
    values: {
      date: "2026-12-03",
      role: "Poster presented",
      topic: "State Psychiatry Conference",
      coPresenters: [String(accounts.student20.id)],
    },
  });
  assert.equal(createdCme.status, 201);
  const cmeId = createdCme.body.id;

  const coCmeList = await request(base, "/psychiatry/entries", accounts.student20);
  assert.equal(coCmeList.status, 200);
  const coCmeRow = coCmeList.body.find((entry: { id: number }) => entry.id === cmeId);
  assert.equal(coCmeRow.own, false);
  assert.equal(coCmeRow.coPresenter, true);
  assert.equal(coCmeRow.status, "recorded");
  assert.deepEqual(coCmeRow.coPresenterNames, ["Pediatrics Test student2"]);
  assert.equal(coCmeRow.residentName, "Pediatrics Test student");
  assert.equal(coCmeRow.values.role, undefined);
  assert.equal(psychiatryPresentedByMe(coCmeRow), true);
});

test("Review rating: rated sections default to met, below needs a remark, lectures take none, and edits clear the rating", async () => {
  const { base } = runtime;
  const resident = accounts.student0;
  const longValues = { age: "40", sex: "Male", month: "2026-09", diagnosis: "6A70", unit: "Unit 1", reviewerId: String(accounts.faculty0.id) };
  const created = async () => {
    const result = await request(base, "/psychiatry/entries/long", resident, "POST", { values: longValues });
    assert.equal(result.status, 201);
    return result.body.id as number;
  };
  const stored = async (id: number) => (await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, id)))[0];

  // Below expectations without a remark is refused with the exact wording, and nothing changes.
  const belowId = await created();
  const belowNoRemark = await evidence("rating below without remark", `/psychiatry/reviews/${belowId}`, accounts.faculty0,
    { status: "verified", reviewRating: "below", comment: "   ", revision: 1 }, 400);
  assert.equal(belowNoRemark.body.message, "Please add a remark so the resident knows what to improve.");
  assert.equal((await stored(belowId)).status, "pending");
  await evidence("rating below with remark", `/psychiatry/reviews/${belowId}`, accounts.faculty0,
    { status: "verified", reviewRating: "below", comment: "Add the MSE findings next time", revision: 1 }, 200);
  assert.equal((await stored(belowId)).reviewRating, "below");
  assert.equal((await stored(belowId)).reviewNote, "Add the MSE findings next time");

  // A rating outside the three choices is refused.
  const otherId = await created();
  await evidence("rating unknown value", `/psychiatry/reviews/${otherId}`, accounts.faculty0, { status: "verified", reviewRating: "good", revision: 1 }, 400);
  // A verify without a rating (an older app) stores the default, met.
  await evidence("rating omitted defaults to met", `/psychiatry/reviews/${otherId}`, accounts.faculty0, { status: "verified", revision: 1 }, 200);
  assert.equal((await stored(otherId)).reviewRating, "met");

  // A return takes no rating and stores none.
  const returnedId = await created();
  await evidence("return with rating refused", `/psychiatry/reviews/${returnedId}`, accounts.faculty0, { status: "rejected", reviewRating: "met", revision: 1 }, 400);
  await evidence("return with remark", `/psychiatry/reviews/${returnedId}`, accounts.faculty0, { status: "rejected", comment: "Add the scales used", revision: 1 }, 200);
  assert.equal((await stored(returnedId)).reviewRating, null);

  // Editing a verified entry sends it back for review and clears its rating.
  const editedId = await created();
  await evidence("rating exceeds", `/psychiatry/reviews/${editedId}`, accounts.faculty0, { status: "verified", reviewRating: "exceeds", revision: 1 }, 200);
  assert.equal((await stored(editedId)).reviewRating, "exceeds");
  assert.equal((await request(base, `/psychiatry/entries/long/${editedId}`, resident, "PATCH", { values: { ...longValues, age: "41" }, revision: 2 })).status, 200);
  const edited = await stored(editedId);
  assert.equal(edited.status, "pending");
  assert.equal(edited.reviewRating, null);

  // Lecture vs seminar: a lecture takes a remark but no rating; an old session without a type is a seminar.
  const session = (sessionType?: string) => ({ values: { date: "2026-09-10", ...(sessionType ? { sessionType } : {}), topic: "Synthetic topic", reviewerId: String(accounts.faculty0.id) } });
  const lecture = await request(base, "/psychiatry/entries/a_sem", resident, "POST", session("Lecture"));
  assert.equal(lecture.status, 201);
  await evidence("lecture with rating refused", `/psychiatry/reviews/${lecture.body.id}`, accounts.faculty0, { status: "verified", reviewRating: "met", revision: 1 }, 400);
  await evidence("lecture with remark", `/psychiatry/reviews/${lecture.body.id}`, accounts.faculty0, { status: "verified", comment: "Clear slides", revision: 1 }, 200);
  assert.equal((await stored(lecture.body.id)).reviewRating, null);
  assert.equal((await request(base, "/psychiatry/entries/a_sem", resident, "POST", session("Workshop"))).status, 400);
  const legacySeminar = await request(base, "/psychiatry/entries/a_sem", resident, "POST", session());
  assert.equal(legacySeminar.status, 201);
  await evidence("untyped session is a rated seminar", `/psychiatry/reviews/${legacySeminar.body.id}`, accounts.faculty0, { status: "verified", reviewRating: "exceeds", revision: 1 }, 200);
  assert.equal((await stored(legacySeminar.body.id)).reviewRating, "exceeds");

  // The HOD verifies with the same screen and the same rules.
  const hodId = await created();
  const hodBelow = await evidence("HOD below without remark", `/psychiatry/reviews/${hodId}`, accounts.hod0, { status: "verified", reviewRating: "below", revision: 1 }, 400);
  assert.equal(hodBelow.body.message, "Please add a remark so the resident knows what to improve.");
  await evidence("HOD rating met", `/psychiatry/reviews/${hodId}`, accounts.hod0, { status: "verified", reviewRating: "met", revision: 1 }, 200);
  assert.equal((await stored(hodId)).reviewRating, "met");
});

test("OPD and ward pages no longer show a medical diagnosis; C-L and emergencies keep it", () => {
  const keys = (section: string) => psychiatryPages[section].columns.map(([key]) => key);
  assert.equal(keys("opd").includes("medical"), false);
  assert.equal(keys("ward").includes("medical"), false);
  assert.equal(keys("cl").includes("medical"), true);
  assert.equal(keys("emer").includes("medical"), true);
});
