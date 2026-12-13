import assert from "node:assert/strict";
import test from "node:test";
import { pickNextStep } from "../src/lib/next-step.ts";

test("chooses smallest specific deficit and preserves first tie", () => {
  assert.deepEqual(pickNextStep([
    { label: "Cases", verified: 0, target: 1 },
    { label: "Procedure: LP", verified: 1, target: 3 },
    { label: "Procedure: Ultrasound", verified: 0, target: 2 },
  ]), { action: "procedure", message: "LP: 2 left to reach your minimum. Ready to log it?", button: "Log procedure", label: "Procedure: LP" });
  assert.equal(pickNextStep([{ label: "Procedure: First", verified: 0, target: 2 }, { label: "Academic: Second", verified: 0, target: 2 }])?.message.startsWith("First:"), true);
});

test("uses category wording, singulars, and returns null when complete", () => {
  assert.deepEqual(pickNextStep([{ label: "Cases", verified: 0, target: 1 }]), { action: "case", message: "1 more verified case to reach your minimum. Ready to log one?", button: "Log case", label: "Cases" });
  assert.equal(pickNextStep([{ label: "Procedures", verified: 0, target: 2 }])?.message, "2 more verified procedures to reach your minimum. Ready to log one?");
  assert.equal(pickNextStep([{ label: "Academic activities", verified: 0, target: 2 }])?.message, "2 more verified academic activities to reach your minimum. Ready to log one?");
  assert.equal(pickNextStep([{ label: "Cases", verified: 3, target: 3 }]), null);
});
