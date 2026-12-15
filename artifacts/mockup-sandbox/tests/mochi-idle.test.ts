import assert from "node:assert/strict";
import test from "node:test";
import { nextIdleDelayMs, pickIdleAction } from "../src/lib/mochi-idle.ts";

test("idle delays stay in range and are deterministic", () => {
  assert.equal(nextIdleDelayMs(() => 0), 6000);
  assert.equal(nextIdleDelayMs(() => 0.5), 10000);
  assert.equal(nextIdleDelayMs(() => 1), 14000);
});

test("idle action is selected from the injected random value", () => {
  assert.equal(pickIdleAction(() => 0.2), "blink");
  assert.equal(pickIdleAction(() => 0.8), "yawn");
});
