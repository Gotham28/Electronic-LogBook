import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { facultyAddActionRoute, mobileTabRoute } from "../src/lib/mobile-nav-routes.ts";
import {
  FACULTY_ADD_ACTIONS,
  navigationTabsForRole,
  type NavigationContractRole,
} from "../src/lib/navigation-contract.ts";

const roles: NavigationContractRole[] = ["Student", "Faculty", "HOD"];

test("every contract tab maps to a route, except the add sheet", () => {
  for (const role of roles) {
    for (const tab of navigationTabsForRole(role)) {
      const route = mobileTabRoute(role, tab.id);
      if (tab.id === "add") {
        assert.equal(route, null, `${role} ${tab.id} should have no route`);
      } else {
        assert.match(route?.href ?? "", /^\//, `${role} ${tab.id} needs a route`);
      }
    }
  }
});

test("the student Mochi tab is its own page", () => {
  assert.deepEqual(mobileTabRoute("Student", "mochi"), { href: "/mochi", activePaths: [] });
});

test("HOD home is the roster and student home stays active on dashboard and progress", () => {
  assert.equal(mobileTabRoute("HOD", "home")?.href, "/roster");
  assert.deepEqual(mobileTabRoute("Student", "home"), { href: "/", activePaths: ["/dashboard", "/progress"] });
});

test("faculty add actions map to existing pages", () => {
  assert.deepEqual(
    FACULTY_ADD_ACTIONS.map((action) => [action.id, facultyAddActionRoute(action.id)]),
    [
      ["add-assessment", "/assessments"],
      ["mark-attendance", "/daily-attendance"],
      ["give-feedback", "/review-queue"],
    ],
  );
});

test("the route map names no department and reads no department identity", () => {
  const source = readFileSync(new URL("../src/lib/mobile-nav-routes.ts", import.meta.url), "utf8")
    // An existing feature route that happens to share a department's name.
    .replaceAll("/psychiatry/reviews", "");
  assert.doesNotMatch(source, /p(a)?ediatric|psychiatry|dermatolog|physiolog|microbiolog|anatomy|medicine|surgery/i);
  assert.doesNotMatch(source, /departmentId|departmentCode|departmentName|department\.(id|code|name)/);
});
