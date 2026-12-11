import assert from "node:assert/strict";
import test from "node:test";
import { batchVerifyBody, routineBatch, summarizeBatchResponse } from "../src/lib/batch-verify.ts";

const entry = (logType: string, dbId: number, extra: Record<string, unknown> = {}) =>
  ({ id: `${logType}-${dbId}`, dbId, logType, ...extra });

test("caps the batch at 50 items", () => {
  const items = Array.from({ length: 60 }, (_, i) => entry("case", i + 1));
  assert.equal(routineBatch(items).length, 50);
});

test("excludes non-pending and already evaluated items", () => {
  const items = [entry("case", 1, { status: "verified" }), entry("case", 2, { status: "pending" }), entry("case", 3)];
  const result = routineBatch(items, { evaluatedIds: new Set(["case-3"]) });
  assert.deepEqual(result, [{ logType: "case", logId: 2 }]);
});

test("procedures need a loaded, non-enrolled policy", () => {
  const items = [entry("procedure", 1), entry("case", 2)];
  assert.deepEqual(routineBatch(items), [{ logType: "case", logId: 2 }]);
  assert.deepEqual(routineBatch(items, { policy: { enrolled: true } }), [{ logType: "case", logId: 2 }]);
  assert.equal(routineBatch(items, { policy: { enrolled: false } }).length, 2);
});

test("skips unknown types and bad ids", () => {
  const items = [entry("clinical-work", 1), entry("case", 0), entry("case", Number.NaN), entry("conference", 4)];
  assert.deepEqual(routineBatch(items), [{ logType: "conference", logId: 4 }]);
});

test("body holds only logType and logId", () => {
  const picked = routineBatch([entry("case", 1, { patientUhid: "X1", detail: "text", studentName: "A" })]);
  const body = batchVerifyBody(picked);
  assert.deepEqual(body, { items: [{ logType: "case", logId: 1 }] });
  assert.deepEqual(Object.keys(body.items[0]).sort(), ["logId", "logType"]);
});

test("summarises the server response and rejects malformed ones", () => {
  assert.deepEqual(
    summarizeBatchResponse({ verifiedCount: 2, results: [{ outcome: "verified" }, { outcome: "needs_individual_review" }] }),
    { verified: 2, needIndividual: 1 },
  );
  assert.equal(summarizeBatchResponse({}), null);
  assert.equal(summarizeBatchResponse(null), null);
});
