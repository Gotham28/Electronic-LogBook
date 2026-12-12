import assert from "node:assert/strict";
import test from "node:test";
import { gapsFromTargets, readLogbookCompletion, rowsFromGaps, rowsFromTargets } from "../src/lib/logbook-minimums.ts";

test("maps target shortfalls to labeled gaps and ignores completed targets", () => {
  assert.deepEqual(gapsFromTargets([
    { group: "Procedure", name: "LP", credited: 2, required: 4, remaining: 2 },
    { group: "Procedure", name: "Done", credited: 4, required: 4, remaining: 0 },
  ]), [{ label: "Procedure: LP", verified: 2, target: 4 }]);
});

test("builds component rows from targets and validated gaps", () => {
  assert.deepEqual(rowsFromTargets([{ group: "Procedure", name: "LP", credited: 2, required: 4, remaining: 2 }]), [{ label: "Procedure: LP", value: "2 / 4", progress: 50 }]);
  assert.deepEqual(rowsFromGaps({ gaps: [{ label: "Cases", verified: 3, target: 5 }] }), [{ label: "Cases", value: "3 / 5", progress: 60 }]);
});

test("rejects missing arrays and malformed required target fields", () => {
  assert.deepEqual(gapsFromTargets([]), []);
  assert.throws(() => gapsFromTargets(undefined));
  assert.throws(() => gapsFromTargets([{ group: null, name: "LP", credited: 0, required: 1, remaining: 1 }]));
  assert.throws(() => gapsFromTargets([{ group: "P", name: 1, credited: 0, required: 1, remaining: 1 }]));
  assert.throws(() => gapsFromTargets([{ group: "P", name: "LP", credited: 0, required: Infinity, remaining: 1 }]));
  assert.throws(() => gapsFromTargets([{ group: "P", name: "LP", credited: 0, required: 1, remaining: null }]));
  assert.throws(() => gapsFromTargets([{ group: "P", name: "LP", credited: 0, required: 1, remaining: NaN }]));
  assert.throws(() => rowsFromGaps({}));
  assert.throws(() => rowsFromGaps({ gaps: [{ label: "P", verified: "0", target: 1 }] }));
});

test("distinguishes an unconfigured policy from missing completion data", () => {
  assert.deepEqual(readLogbookCompletion({ enrolled: false }), { enrolled: false });
  assert.deepEqual(readLogbookCompletion({ enrolled: true, configured: false }), { enrolled: true, configured: false });
  assert.throws(() => readLogbookCompletion({ enrolled: true }));
  assert.throws(() => readLogbookCompletion({ enrolled: true, configured: true, targets: [] }));
});

test("preserves met targets and rejects incomplete or inconsistent verified counts", () => {
  const targets = [{ procedureTypeId: 41, group: "Procedure", name: "Done", credited: 5, required: 4, remaining: 0 }];
  const summary = { logged: 5, creditedTowardTotal: 4, requiredTotal: 4 };
  const response = { enrolled: true, configured: true, targets, summary };
  assert.deepEqual(readLogbookCompletion(response), response);
  assert.throws(() => readLogbookCompletion({ ...response, summary: { logged: 5, requiredTotal: 4 } }));
  assert.throws(() => readLogbookCompletion({ ...response, summary: { ...summary, creditedTowardTotal: 0 } }));
  assert.throws(() => readLogbookCompletion({ ...response, targets: [{ ...targets[0], credited: undefined }] }));
});
