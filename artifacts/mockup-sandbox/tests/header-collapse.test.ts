import assert from "node:assert/strict";
import test from "node:test";
import { shouldCollapseHeader } from "../src/lib/header-collapse.ts";

test("header collapse has a hysteresis band", () => {
  assert.equal(shouldCollapseHeader(24, false), false);
  assert.equal(shouldCollapseHeader(25, false), true);
  assert.equal(shouldCollapseHeader(8, true), true);
  assert.equal(shouldCollapseHeader(7, true), false);
});
