import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { LogCreateScope } from "../src/lib/log-create-navigation.ts";
import {
  buildRelogDraft,
  clearRelog,
  queueRelog,
  recentRelogItems,
  takeRelog,
  type RelogCatalog,
  type RelogType,
} from "../src/lib/quick-relog.ts";

const catalog: RelogCatalog = {
  config: { enabledFeatures: {} },
  caseCategories: [{ value: "resp", name: "Respiratory" }],
  procedures: [{ group: "Airway", name: "Intubation" }, { group: "Vascular", name: "Cannulation" }],
  competencyLevels: [{ value: "PI", name: "Performed independently" }],
  clinicalWorkCategories: [{ value: "usg", name: "Ultrasound" }, { value: "ct", name: "CT" }],
  clinicalWorkSubtypes: [{ value: "abdomen", name: "Abdomen", parentValue: "usg" }],
  academics: [{ value: "seminar", name: "Seminar" }],
  conferenceLevels: [{ value: "state", name: "State" }],
  facultyIds: [7],
};

const SECRET = "SECRET-PATIENT-TEXT";
// Every stored field that must never be copied, carrying a marker that would show up if it were.
const sensitive = {
  patientUhid: SECRET, caseNumber: SECRET, patientAge: SECRET, age: SECRET, patientGender: SECRET, sex: SECRET, patientSex: SECRET,
  diagnosis: SECRET, diagnosisProvisional: SECRET, diagnosisFinal: SECRET, differentialDiagnosis: SECRET, chiefComplaints: SECRET,
  history: SECRET, examination: SECRET, investigations: SECRET, management: SECRET, managementPlan: SECRET, outcome: SECRET,
  learningPoints: SECRET, clinicalFindings: SECRET, organSystem: SECRET, topic: SECRET, description: SECRET, setting: SECRET,
  recordValues: { note: SECRET }, customFields: { note: SECRET }, conferenceName: SECRET, location: SECRET,
  certificateUrl: SECRET, photoFileName: SECRET, photoFileType: SECRET, date: "2020-01-01",
};

const rows: Record<RelogType, Record<string, unknown>> = {
  case: { ...sensitive, category: "resp", supervisorId: 7 },
  procedure: { ...sensitive, procedureGroup: "Airway", procedureName: "Intubation", competencyLevel: "PI", supervisorId: 7 },
  "clinical-work": { ...sensitive, category: "usg", subType: "abdomen", competency: "PI", supervisorId: 7 },
  academic: { ...sensitive, activityType: "seminar", presentationType: "Presented", supervisorId: 7 },
  conference: { ...sensitive, conferenceType: "cme", role: "presented", level: "state", category: SECRET, supervisorId: 7 },
};

test("a draft holds only configured choices, fixed options and a current faculty id", () => {
  const expected: Record<RelogType, Record<string, string>> = {
    case: { category: "resp", supervisorId: "7" },
    procedure: { group: "Airway", procedureName: "Intubation", experience: "PI", supervisorId: "7" },
    "clinical-work": { category: "usg", subType: "abdomen", competency: "PI", supervisorId: "7" },
    academic: { type: "seminar", presentationType: "Presented", supervisorId: "7" },
    conference: { conferenceType: "cme", role: "presented", level: "state", supervisorId: "7" },
  };
  for (const type of Object.keys(rows) as RelogType[]) {
    const draft = buildRelogDraft(type, rows[type], catalog);
    assert.deepEqual(draft?.values, expected[type], type);
    assert.doesNotMatch(JSON.stringify(draft), /SECRET|2020-01-01/, type);
  }
});

test("unconfigured values and unknown faculty are dropped", () => {
  assert.equal(buildRelogDraft("case", { category: SECRET, supervisorId: 7 }, catalog), null);
  assert.deepEqual(buildRelogDraft("case", { category: "resp", supervisorId: 99 }, catalog)?.values, { category: "resp" });
  assert.deepEqual(
    buildRelogDraft("procedure", { procedureGroup: "Airway", procedureName: SECRET, competencyLevel: SECRET }, catalog)?.values,
    { group: "Airway" },
  );
  // A configured name stored under a group that is no longer configured is not carried over.
  assert.equal(buildRelogDraft("procedure", { procedureGroup: SECRET, procedureName: "Intubation" }, catalog), null);
  assert.deepEqual(buildRelogDraft("clinical-work", { category: "ct", subType: "abdomen" }, catalog)?.values, { category: "ct" });
  assert.deepEqual(buildRelogDraft("academic", { activityType: "seminar", presentationType: SECRET }, catalog)?.values, { type: "seminar" });
  assert.equal(buildRelogDraft("academic", { activityType: SECRET }, catalog), null);
  assert.deepEqual(buildRelogDraft("conference", { conferenceType: SECRET, role: "attended", level: SECRET }, catalog)?.values, { role: "attended" });
});

const options = (["case", "procedure", "clinical-work", "academic", "conference"] as const).map((action) => ({
  action,
  href: action === "academic" ? "/academics" : `/${action}`,
}));

test("recent items are newest first, distinct, limited and follow the department's hidden pages", () => {
  const at = (id: number, row: Record<string, unknown>) => ({ ...row, id, createdAt: `2026-01-0${id}T00:00:00Z` });
  const logs = {
    caseLogs: [at(1, rows.case), at(4, rows.case)],
    procedureLogs: [at(3, rows.procedure)],
    clinicalWorkLogs: [at(2, rows["clinical-work"])],
    academicLogs: [at(5, rows.academic)],
    conferenceLogs: [],
  };
  const keys = (features: Record<string, unknown>, offered = options) =>
    recentRelogItems(logs, { ...catalog, config: { enabledFeatures: features } }, offered).map((item) => item.key);

  assert.deepEqual(keys({}), ["academic-5", "case-4", "procedure-3"]);
  assert.deepEqual(keys({ hideCaseLogs: true }), ["academic-5", "procedure-3", "clinical-work-2"]);
  assert.deepEqual(keys({ psychiatryWorkspace: true, hideProcedureLogs: true }), ["academic-5", "clinical-work-2"]);
  assert.deepEqual(keys({}, options.filter((option) => option.action !== "academic")), ["case-4", "procedure-3", "clinical-work-2"]);
  assert.doesNotMatch(JSON.stringify(recentRelogItems(logs, catalog, options)), /SECRET/);
});

const scope: LogCreateScope = { userId: 1, studentProfileId: 2, role: "student", departmentId: 3, demoMode: false };

test("a queued draft is taken once, by the same student and form type, within a minute", () => {
  queueRelog("case", { category: "resp" }, scope, 0);
  assert.deepEqual(takeRelog("case", scope, 60_000), { category: "resp" });
  assert.equal(takeRelog("case", scope, 60_000), null);

  queueRelog("case", { category: "resp" }, scope, 0);
  assert.equal(takeRelog("case", scope, 60_001), null);

  for (const other of [{ userId: 9 }, { studentProfileId: 9 }, { role: "hod" }, { departmentId: 9 }, { demoMode: true }]) {
    queueRelog("case", { category: "resp" }, scope, 0);
    assert.equal(takeRelog("case", { ...scope, ...other }, 1), null, JSON.stringify(other));
    assert.equal(takeRelog("case", scope, 1), null);
  }

  queueRelog("case", { category: "resp" }, scope, 0);
  assert.equal(takeRelog("procedure", scope, 1), null);
  queueRelog("case", { category: "resp" }, scope, 0);
  clearRelog();
  assert.equal(takeRelog("case", scope, 1), null);
});

test("quick re-log keeps nothing outside memory and logs nothing", () => {
  for (const path of ["../src/lib/quick-relog.ts", "../src/components/RecentRelogList.tsx"]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|history\.(push|replace)State|console\./, path);
  }
});
