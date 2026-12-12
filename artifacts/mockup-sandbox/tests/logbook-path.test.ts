import assert from "node:assert/strict";
import test from "node:test";
import { buildLogbookPath } from "../src/lib/logbook-path.ts";

function target(name: string, credited: number, required: number) {
  return { group: "Procedures", name, credited, required, remaining: Math.max(0, required - credited) };
}

test("marks met targets and picks the smallest positive shortfall in source order", () => {
  const targets = [
    target("First", 9, 12),
    target("Second", 4, 3),
    target("Third", 2, 3),
    target("Fourth", 7, 8),
  ];
  assert.deepEqual(buildLogbookPath(targets), targets.map((item, index) => ({
    ...item, state: ["pending", "done", "current", "pending"][index],
  })));
});

test("marks every target done when all minimums are met", () => {
  assert.deepEqual(buildLogbookPath([target("First", 2, 2), target("Second", 5, 3)])
    .map(({ state }) => state), ["done", "done"]);
});

test("returns an empty path when there are no targets", () => {
  assert.deepEqual(buildLogbookPath([]), []);
});
