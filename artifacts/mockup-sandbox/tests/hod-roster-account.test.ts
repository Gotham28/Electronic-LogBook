import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import type { DemoConfiguration } from "../../../lib/api-zod/src/demo-configuration.ts";
import { handleDemoRequest } from "../src/lib/demoData.ts";
import { clearDemoWorkspace, initializeDemoDepartments } from "../src/lib/demoDepartments.ts";
import type { DepartmentRoster } from "../src/lib/hod-views.ts";

const hodMembersPath = path.resolve(import.meta.dirname, "../src/components/hod/HodMembers.tsx");

type HodRosterHelpers = {
  isValidRosterStudentAccount: (row: unknown, students: readonly unknown[]) => boolean;
  resolveRosterStudentForMentee: (
    roster: DepartmentRoster | null | undefined,
    mentee: { id?: unknown; studentProfileId?: unknown; userId?: unknown } | null | undefined,
  ) => any;
};

function loadHodRosterHelpers(): { helpers: HodRosterHelpers; sourceText: string } {
  const sourceText = readFileSync(hodMembersPath, "utf8");
  const sourceFile = ts.createSourceFile(hodMembersPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const printer = ts.createPrinter();
  const wanted = new Set(["isPositiveSafeId", "isValidRosterStudentAccount", "resolveRosterStudentForMentee"]);
  const extracted = sourceFile.statements
    .filter((stmt) => ts.isFunctionDeclaration(stmt) && stmt.name && wanted.has(stmt.name.text))
    .map((stmt) => printer.printNode(ts.EmitHint.Unspecified, stmt, sourceFile))
    .join("\n\n");

  assert.ok(extracted.includes("isValidRosterStudentAccount"), "Expected isValidRosterStudentAccount in HodMembers.tsx");
  assert.ok(extracted.includes("resolveRosterStudentForMentee"), "Expected resolveRosterStudentForMentee in HodMembers.tsx");

  const transpiled = ts.transpileModule(extracted, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const moduleExports: Record<string, unknown> = {};
  const fn = new Function("exports", transpiled);
  fn(moduleExports);
  return { helpers: moduleExports as HodRosterHelpers, sourceText };
}

function createSyntheticDemoConfiguration(): DemoConfiguration {
  return {
    sourceCollege: { name: "Synthetic Demo College", code: "kannur-medical-college" },
    fetchedAt: "2026-12-14T00:00:00.000Z",
    departments: [
      {
        department: { id: 101, name: "Synthetic Specialty", code: "SYN-SPEC" },
        config: {
          requiredCases: 10,
          requiredProcedures: 5,
          requiredAcademic: 5,
          enabledFeatures: { procedureExperience: true },
          procedureLogFields: null,
          caseLogFields: null,
          academicLogbookProfile: null,
        },
        procedures: [{ id: 1, name: "Synthetic Procedure", group: "Core", required: 5, requiredLogFields: [] }],
        catalog: [
          { id: 1, kind: "case_category", name: "Ward", value: "ward", required: 10, period: "total", parentValue: null },
          { id: 2, kind: "academic", name: "Seminar", value: "seminar", required: 5, period: "total", parentValue: null },
          { id: 3, kind: "competency_level", name: "Assisted", value: "assisted", required: 0, period: "total", parentValue: null },
          { id: 4, kind: "posting", name: "Unit A", value: "unit-a", required: 1, period: "month", parentValue: null },
        ],
        postingSchedule: [],
        labels: {},
        academicLogbook: null,
        logbookSections: { categories: [], sections: [] },
      },
    ],
  };
}

test("resolveRosterStudentForMentee matches strictly by explicit studentProfileId across distinct ID domains", () => {
  const { helpers } = loadHodRosterHelpers();
  const roster: DepartmentRoster = {
    students: [
      { id: 1, studentProfileId: 99, fullName: "Colliding User One", registrationNumber: "SYN-99", status: "approved" },
      { id: 1001, studentProfileId: 1, fullName: "Resident One", registrationNumber: "SYN-01", status: "approved" },
      { id: 5, studentProfileId: 5, fullName: "Coincidental Same Number", registrationNumber: "SYN-05", status: "approved" },
    ],
    professors: [],
  };

  // Mentee id 1 (students.id) must resolve to user id 1001, never colliding user id 1.
  const matched = helpers.resolveRosterStudentForMentee(roster, { id: 1 });
  assert.equal(matched?.id, 1001);
  assert.equal(matched?.studentProfileId, 1);

  // Coincidentally equal user/profile ids still work when studentProfileId explicitly links them.
  const coincidental = helpers.resolveRosterStudentForMentee(roster, { id: 5 });
  assert.equal(coincidental?.id, 5);
  assert.equal(coincidental?.studentProfileId, 5);
});

test("resolveRosterStudentForMentee matches regardless of missing or differing registration numbers", () => {
  const { helpers } = loadHodRosterHelpers();
  const roster: DepartmentRoster = {
    students: [
      { id: 1004, studentProfileId: 4, fullName: "No Reg Resident", registrationNumber: null, status: "approved" },
      { id: 1007, studentProfileId: 7, fullName: "Changed Reg Resident", registrationNumber: "NEW-REG-7", status: "approved" },
    ],
    professors: [],
  };

  assert.equal(helpers.resolveRosterStudentForMentee(roster, { id: 4, registrationNumber: null } as any)?.id, 1004);
  assert.equal(helpers.resolveRosterStudentForMentee(roster, { id: 4 } as any)?.id, 1004);
  assert.equal(helpers.resolveRosterStudentForMentee(roster, { id: 7, registrationNumber: "OLD-REG-7" } as any)?.id, 1007);
});

test("resolveRosterStudentForMentee and isValidRosterStudentAccount reject missing, duplicate, invalid, and contradictory links", () => {
  const { helpers } = loadHodRosterHelpers();
  const unlinkedRoster: DepartmentRoster = {
    students: [
      { id: 1, fullName: "Missing Profile Link", registrationNumber: "SYN-01", email: "r1@example.com", status: "approved" },
      { id: 1002, studentProfileId: null, fullName: "Null Profile Link", registrationNumber: "SYN-02", status: "approved" },
      { id: 1003, studentProfileId: "3", fullName: "String Profile Link", registrationNumber: "SYN-03", status: "approved" },
      { id: 0, studentProfileId: 4, fullName: "Zero Account Id", registrationNumber: "SYN-04", status: "approved" },
      { id: -5, studentProfileId: 5, fullName: "Negative Account Id", registrationNumber: "SYN-05", status: "approved" },
      { id: 1006, userId: 2006, studentProfileId: 6, fullName: "Contradictory User Id", registrationNumber: "SYN-06", status: "approved" },
    ],
    professors: [],
  };

  // Never falls back to registrationNumber, name, email, or s.id === mentee.id.
  assert.equal(helpers.resolveRosterStudentForMentee(unlinkedRoster, { id: 1, registrationNumber: "SYN-01", name: "Missing Profile Link" } as any), null);
  assert.equal(helpers.resolveRosterStudentForMentee(unlinkedRoster, { id: 2, registrationNumber: "SYN-02" } as any), null);
  assert.equal(helpers.resolveRosterStudentForMentee(unlinkedRoster, { id: 3, registrationNumber: "SYN-03" } as any), null);
  assert.equal(helpers.resolveRosterStudentForMentee(unlinkedRoster, { id: 4 }), null);
  assert.equal(helpers.resolveRosterStudentForMentee(unlinkedRoster, { id: 5 }), null);
  assert.equal(helpers.resolveRosterStudentForMentee(unlinkedRoster, { id: 6 }), null);

  // Rejects duplicate studentProfileId and duplicate account id.
  const ambiguousRoster: DepartmentRoster = {
    students: [
      { id: 1010, studentProfileId: 10, status: "approved" },
      { id: 1011, studentProfileId: 10, status: "approved" },
      { id: 1012, studentProfileId: 12, status: "rejected" },
      { id: 1012, studentProfileId: 13, status: "rejected" },
    ],
    professors: [],
  };
  assert.equal(helpers.resolveRosterStudentForMentee(ambiguousRoster, { id: 10 }), null);
  assert.equal(helpers.resolveRosterStudentForMentee(ambiguousRoster, { id: 12 }), null);
  assert.equal(helpers.resolveRosterStudentForMentee(ambiguousRoster, { id: 13 }), null);

  // Rejects contradictory mentee metadata or invalid mentee ids.
  const validRoster: DepartmentRoster = {
    students: [{ id: 1020, userId: 1020, studentProfileId: 20, status: "approved" }],
    professors: [],
  };
  assert.equal(helpers.resolveRosterStudentForMentee(validRoster, { id: 20, userId: 9999 }), null);
  assert.equal(helpers.resolveRosterStudentForMentee(validRoster, { id: 20, studentProfileId: 21 }), null);
  assert.equal(helpers.resolveRosterStudentForMentee(validRoster, { id: 0 }), null);
  assert.equal(helpers.resolveRosterStudentForMentee(validRoster, { id: "20" }), null);

  // Deactivated resident validation matches the same contract.
  assert.equal(helpers.isValidRosterStudentAccount({ id: 1030, userId: 1030, studentProfileId: 30, status: "rejected" }, [{ id: 1030, userId: 1030, studentProfileId: 30, status: "rejected" }]), true);
  assert.equal(helpers.isValidRosterStudentAccount(ambiguousRoster.students[2], ambiguousRoster.students), false);
  assert.equal(helpers.isValidRosterStudentAccount(unlinkedRoster.students[0], unlinkedRoster.students), false);
  assert.equal(helpers.isValidRosterStudentAccount(unlinkedRoster.students[5], unlinkedRoster.students), false);
});

test("HodMembers resident account consumers use validated user account IDs with no fallback", () => {
  const { sourceText } = loadHodRosterHelpers();
  assert.match(sourceText, /resolveRosterStudentForMentee\(readyRoster,\s*mentee\)/);
  assert.match(sourceText, /<AccountMenu id=\{match\.id\}/);
  assert.match(sourceText, /deactivatedResidents\.map\([\s\S]*?isValidRosterStudentAccount\(s,\s*readyRoster\?\.students \?\? \[\]\)/);
  assert.match(sourceText, /validAccount && \(\s*<AccountMenu id=\{s\.id\}/);
  assert.doesNotMatch(sourceText, /s\.studentProfileId === undefined/);
  assert.doesNotMatch(sourceText, /s\.registrationNumber === reg/);
});

test("demo /api/admin/roster returns user account IDs and explicit studentProfileIds matching assignedMentees", async () => {
  const { helpers } = loadHodRosterHelpers();
  const originalWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();
  const mockWindow = {
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  (globalThis as { window?: unknown }).window = mockWindow;

  try {
    initializeDemoDepartments(createSyntheticDemoConfiguration());
    store.set("elogbook-user", JSON.stringify({
      id: 3,
      name: "Dr. Priya Sharma",
      role: "hod",
      departmentId: 101,
      departmentName: "Synthetic Specialty",
      studentProfileId: null,
      isDemoMode: true,
    }));

    const roster = await handleDemoRequest("GET", "/api/admin/roster");
    const reviewQueue = await handleDemoRequest("GET", "/api/professors/3/review-queue");
    const appraisalStudents = await handleDemoRequest("GET", "/api/appraisals/students");

    assert.equal(roster.students.length, 3);
    assert.equal(reviewQueue.assignedMentees.length, 3);
    assert.deepEqual(appraisalStudents.map((s: any) => s.id), [1, 4, 7]);

    for (const mentee of reviewQueue.assignedMentees) {
      const matched = helpers.resolveRosterStudentForMentee(roster, mentee);
      assert.ok(matched, `Expected demo roster match for mentee ${mentee.id}`);
      assert.equal(matched.studentProfileId, mentee.id);
      assert.equal(matched.id, 1000 + mentee.id);
      assert.notEqual(matched.id, matched.studentProfileId);
      assert.equal(helpers.isValidRosterStudentAccount(matched, roster.students), true);

      // Missing registration number on mentee still resolves to the user account ID.
      const withoutReg = helpers.resolveRosterStudentForMentee(roster, { ...mentee, registrationNumber: null });
      assert.equal(withoutReg?.id, matched.id);
    }
  } finally {
    clearDemoWorkspace();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});
