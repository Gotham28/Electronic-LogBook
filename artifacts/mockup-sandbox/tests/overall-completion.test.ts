import assert from "node:assert/strict";
import test from "node:test";
import { overallCompletion, visibleCompletionCategories } from "../src/lib/overall-completion.ts";

const cats = (logs: any = {}, config: any = { requiredCases: 4, requiredProcedures: 2, requiredAcademic: 1, enabledFeatures: {} }) => visibleCompletionCategories(logs, config, []);

test("calculates the mean of configured visible category progress", () => {
  const categories = cats({ caseLogs: [{ status: "verified" }, { status: "pending" }], procedureLogs: [{ status: "verified" }] });
  assert.equal(categories.length, 3);
  assert.equal(overallCompletion(categories, false, true), 25);
});

test("uses enrolled procedure credit and returns null when enrolled but unconfigured", () => {
  const categories = cats({ completion: { enrolled: true, configured: true, summary: { logged: 3, requiredTotal: 4, creditedTowardTotal: 2 } } });
  assert.equal(categories[1].label, "Procedure target credit");
  assert.equal(categories[1].verified, 2);
  assert.equal(overallCompletion(categories, true, true), 17);
  assert.equal(overallCompletion(categories, true, false), null);
});

test("returns null with no configured positive targets", () => {
  assert.equal(overallCompletion(cats({}, { enabledFeatures: {} }), false, true), null);
});

test("filters hidden log features before calculating progress", () => {
  const categories = cats({}, { requiredCases: 4, requiredProcedures: 3, requiredAcademic: 2, enabledFeatures: { hideCaseLogs: true, hideProcedureLogs: true, clinicalWorks: false } });
  assert.deepEqual(categories.map(({ key }) => key), ["academics"]);
  assert.equal(overallCompletion(categories, false, true), 0);
});
