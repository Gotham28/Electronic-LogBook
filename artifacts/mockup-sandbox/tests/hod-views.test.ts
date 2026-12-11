import assert from "node:assert/strict";
import test from "node:test";
import { hodViewForPath, residentsNeedingAttention } from "../src/lib/hod-views.ts";
import { mobileTabRoute } from "../src/lib/mobile-nav-routes.ts";
import { navigationTabsForRole } from "../src/lib/navigation-contract.ts";

test("every HOD route maps to its view and segment", () => {
  const expected: [string, string, string | null][] = [
    ["/", "home", null],
    ["/roster", "home", null],
    ["/review-queue", "review", "entries"],
    ["/assessments", "review", "assessments"],
    ["/daily-attendance", "review", "attendance"],
    ["/attendance", "review", "attendance"],
    ["/mentees", "members", "residents"],
    ["/professors", "members", "faculty"],
    ["/student-access", "members", "pending"],
    ["/requirements", "department", null],
    ["/settings", "department", null],
    ["/procedures", "department", null],
    ["/anything-else", "department", null],
  ];
  for (const [path, tab, segment] of expected) {
    assert.deepEqual(hodViewForPath(path), { tab, segment }, path);
  }
});

test("residents needing attention keeps behind then at risk, using only the server's status", () => {
  const mentees = [
    { id: 1, shortfallStatus: "at_risk", overallCompletion: 50 },
    { id: 2, shortfallStatus: "on_track", overallCompletion: 5 },
    { id: 3, shortfallStatus: "behind", overallCompletion: 90 },
    { id: 4, shortfallStatus: "not_tracked", overallCompletion: null },
    { id: 5, shortfallStatus: "at_risk", overallCompletion: 41 },
    { id: 6, shortfallStatus: "behind", overallCompletion: 10 },
    { id: 7, overallCompletion: 0 },
  ];
  assert.deepEqual(residentsNeedingAttention(mentees).map((mentee) => mentee.id), [3, 6, 1, 5]);
  assert.deepEqual(residentsNeedingAttention([]), []);
});

test("every HOD bottom-bar route opens the matching view", () => {
  // Profile and Psychiatry reviews have their own routes outside the HOD portal.
  const elsewhere = new Set(["/profile", "/psychiatry/reviews"]);
  for (const tab of navigationTabsForRole("HOD")) {
    const route = mobileTabRoute("HOD", tab.id);
    assert.ok(route, `HOD ${tab.id} needs a route`);
    for (const path of [route.href, ...route.activePaths]) {
      if (elsewhere.has(path)) continue;
      assert.equal(hodViewForPath(path).tab, tab.id, `${path} should open ${tab.id}`);
    }
  }
});
