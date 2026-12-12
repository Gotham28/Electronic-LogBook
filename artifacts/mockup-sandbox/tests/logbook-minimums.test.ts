import assert from "node:assert/strict";
import test from "node:test";
import { gapsFromTargets, rowsFromGaps, rowsFromTargets } from "../src/lib/logbook-minimums.ts";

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
