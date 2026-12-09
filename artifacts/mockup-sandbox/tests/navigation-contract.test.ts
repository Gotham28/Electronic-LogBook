import assert from "node:assert/strict";
import test from "node:test";
import {
  FACULTY_ADD_ACTIONS,
  NAVIGATION_CONTRACT,
  navigationTabsForRole,
  type NavigationContractRole,
} from "../src/lib/navigation-contract.ts";

test("role navigation snapshots match the fixed mobile bottom-bar contract", () => {
  assert.deepEqual(
    navigationTabsForRole("Student").map((tab) => [tab.id, tab.label, tab.kind]),
    [
      ["home", "Home", "page"],
      ["logbook", "Logbook", "page"],
      ["add", "Add", "add-sheet"],
      ["mochi", "Mochi", "page"],
      ["profile", "Profile", "page"],
    ],
  );

  assert.deepEqual(
    navigationTabsForRole("Faculty").map((tab) => [tab.id, tab.label, tab.kind]),
    [
      ["home", "Home", "page"],
      ["review", "Review", "page"],
      ["add", "Add", "add-sheet"],
      ["residents", "Residents", "page"],
      ["profile", "Profile", "page"],
    ],
  );

  assert.deepEqual(
    navigationTabsForRole("HOD").map((tab) => [tab.id, tab.label, tab.kind]),
    [
      ["home", "Home", "page"],
      ["review", "Review", "page"],
      ["members", "Members", "page"],
      ["department", "Department", "page"],
      ["profile", "Profile", "page"],
    ],
  );

  assert.deepEqual(
    FACULTY_ADD_ACTIONS.map((action) => [action.id, action.label]),
    [
      ["add-assessment", "Add assessment"],
      ["mark-attendance", "Mark attendance"],
      ["give-feedback", "Give feedback"],
    ],
  );
});

test("tab count and add-sheet placement invariants hold for all roles", () => {
  const roles: readonly NavigationContractRole[] = ["Student", "Faculty", "HOD"];
  for (const role of roles) {
    assert.equal(navigationTabsForRole(role).length, 5);
  }

  assert.equal(
    navigationTabsForRole("HOD").filter((tab) => tab.kind === "add-sheet").length,
    0,
  );

  for (const role of ["Student", "Faculty"] as const) {
    const tabs = navigationTabsForRole(role);
    const addSheetTabs = tabs.filter((tab) => tab.kind === "add-sheet");
    assert.equal(addSheetTabs.length, 1);
    assert.equal(tabs[2].kind, "add-sheet");
    assert.equal(tabs[2].id, "add");
  }
});

test("navigation contract objects and arrays are deeply frozen", () => {
  assert.ok(Object.isFrozen(NAVIGATION_CONTRACT));
  for (const role of ["Student", "Faculty", "HOD"] as const) {
    assert.ok(Object.isFrozen(NAVIGATION_CONTRACT[role]));
    for (const tab of NAVIGATION_CONTRACT[role]) {
      assert.ok(Object.isFrozen(tab));
    }
  }

  assert.ok(Object.isFrozen(FACULTY_ADD_ACTIONS));
  for (const action of FACULTY_ADD_ACTIONS) {
    assert.ok(Object.isFrozen(action));
  }
});

test("navigationTabsForRole accepts only the role parameter", () => {
  assert.equal(navigationTabsForRole.length, 1);
});
