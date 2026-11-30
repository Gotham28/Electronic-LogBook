import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { findIcd11Chapter06Diagnosis, icd11Chapter06Diagnoses, psychiatryActivityLabel, psychiatryPages, psychiatrySessionTitle, searchIcd11Chapter06Diagnoses, SHORT_CASE_CATEGORY, psychiatryNavigation } from "@workspace/api-zod";
import { caseLogsTable, db, departmentConfigsTable, engine, psychiatryAttendeesTable, psychiatryEntriesTable, usersTable } from "./database.js";
import { accounts, departmentIds, request, setup, type Account } from "./support.js";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => {
  runtime = await setup();
  for (const departmentId of departmentIds.slice(0, 2)) {
    await db.update(departmentConfigsTable).set({ enabledFeatures: { psychiatryWorkspace: true } }).where(eq(departmentConfigsTable.departmentId, departmentId));
  }
});
after(async () => {
  if (runtime) await new Promise<void>((resolve) => runtime.server.close(() => resolve()));
  await engine.close();
});

async function evidence(label: string, path: string, caller: Account | undefined, body: unknown, expected: number, method: "PATCH" | "GET" = "PATCH") {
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
  assert.equal(psychiatryNavigation.flatMap(({ links }) => [...links]).length, 23);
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

  // (5) Verified entry is locked (resident PATCH -> 409) and appears in shared department summary
  const [verified] = await db.select().from(psychiatryEntriesTable).where(eq(psychiatryEntriesTable.id, internId));
  assert.equal(verified.status, "verified");

  const lockedPatch = await request(base, `${internPath}/${internId}`, resident, "PATCH", {
    values: { date: "2026-11-28", topic: "Updated after verification" },
    revision: 2,
  });
  assert.equal(lockedPatch.status, 409);

  const deptSummary = await request(base, "/psychiatry/entries?view=department&section=a_intern", accounts.student20);
  assert.equal(deptSummary.status, 200);
  const summaryItem = deptSummary.body.find((entry: { id: number }) => entry.id === internId);
  assert.deepEqual(summaryItem.values, { date: "2026-11-28", topic: "Intern orientation on MSE" });

  const sessionSummary = await request(base, `/psychiatry/sessions/a_intern/${internId}`, accounts.student20);
  assert.equal(sessionSummary.status, 200);
  assert.deepEqual(sessionSummary.body.values, { date: "2026-11-28", topic: "Intern orientation on MSE" });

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
