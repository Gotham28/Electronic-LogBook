import assert from "node:assert/strict";
import test from "node:test";
import { canopySplashPlan, claimCanopySplash } from "../src/lib/canopy-splash.ts";

test("claims the splash once", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  assert.equal(claimCanopySplash(() => storage), true);
  assert.equal(claimCanopySplash(() => storage), false);
});

test("skips when storage access throws", () => {
  assert.equal(claimCanopySplash(() => { throw new Error("blocked"); }), false);
});

test("skips when reading storage throws", () => {
  assert.equal(claimCanopySplash(() => ({
    getItem: () => { throw new Error("blocked"); },
    setItem: () => undefined,
  })), false);
});

test("skips when writing storage throws", () => {
  assert.equal(claimCanopySplash(() => ({
    getItem: () => null,
    setItem: () => { throw new Error("blocked"); },
  })), false);
});

test("uses a short fade for reduced motion and the full sequence otherwise", () => {
  assert.deepEqual(canopySplashPlan(true), { variant: "fade", durationMs: 600 });
  assert.deepEqual(canopySplashPlan(false), { variant: "full", durationMs: 2200 });
});
