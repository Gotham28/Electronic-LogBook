import assert from "node:assert/strict";
import test from "node:test";
import { facultyAddActionTargets } from "../src/lib/faculty-add-actions.ts";
import { FACULTY_ADD_ACTIONS } from "../src/lib/navigation-contract.ts";

const available = (enabledFeatures: Record<string, boolean>) =>
  Object.fromEntries(facultyAddActionTargets({ enabledFeatures }).map((target) => [target.id, target.available]));

test("every contract action is mapped exactly once, with its contract label and fixed href", () => {
  const targets = facultyAddActionTargets({ enabledFeatures: {} });
  assert.deepEqual(
    targets.map(({ id, label }) => ({ id, label })),
    FACULTY_ADD_ACTIONS.map(({ id, label }) => ({ id, label })),
  );
  assert.equal(new Set(targets.map((target) => target.id)).size, targets.length);
  assert.deepEqual(Object.fromEntries(targets.map((target) => [target.id, target.href])), {
    "add-assessment": "/assessments?intent=add-assessment",
    "mark-attendance": "/daily-attendance",
    "give-feedback": "/assessments?intent=give-feedback",
  });
});

test("add assessment is always available", () => {
  assert.equal(available({})["add-assessment"], true);
  assert.equal(available({ hideQuarterlyAppraisal: true })["add-assessment"], true);
  assert.equal(facultyAddActionTargets(undefined).find((target) => target.id === "add-assessment")?.available, true);
});

test("mark attendance follows either attendance flag", () => {
  for (const dailyAttendance of [false, true]) {
    for (const yearlyAttendance of [false, true]) {
      assert.equal(
        available({ dailyAttendance, yearlyAttendance })["mark-attendance"],
        dailyAttendance || yearlyAttendance,
        `daily=${dailyAttendance} yearly=${yearlyAttendance}`,
      );
    }
  }
  assert.equal(available({})["mark-attendance"], false);
});

test("give feedback needs the monthly assessment or a visible quarterly appraisal", () => {
  for (const monthlyAssessment of [false, true]) {
    for (const hideQuarterlyAppraisal of [false, true]) {
      assert.equal(
        available({ monthlyAssessment, hideQuarterlyAppraisal })["give-feedback"],
        monthlyAssessment || !hideQuarterlyAppraisal,
        `monthly=${monthlyAssessment} hideQuarterly=${hideQuarterlyAppraisal}`,
      );
    }
  }
  // The HOD-only hide flag does not apply to faculty.
  assert.equal(available({ hideHodQuarterlyAppraisal: true })["give-feedback"], true);
});

test("the result depends on enabled features only, not on department identity", () => {
  const enabledFeatures = { dailyAttendance: true, monthlyAssessment: true };
  const first = { enabledFeatures, departmentId: 1, name: "Department A", code: "AAA" };
  const second = { enabledFeatures, departmentId: 2, name: "Department B", code: "BBB" };
  assert.deepEqual(facultyAddActionTargets(first), facultyAddActionTargets(second));
});
