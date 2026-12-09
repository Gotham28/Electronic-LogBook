/**
 * Fixed per-role mobile bottom-bar navigation contract.
 *
 * These bars are identical for every department in every college; only the student (+)
 * sheet varies (via `log-types.ts`). Changing a role's tabs is a developer decision
 * (halt) — see `docs/MOBILE_UI_CONTRACT.md`. No routes or icons live here; R2, R5, and
 * R6 bind tab ids to routes and icons when switching the bars over. Whether
 * "Mark attendance" is shown is gated by config in R5, not here.
 */

export type NavigationContractRole = "Student" | "Faculty" | "HOD";
export type NavigationTabId =
  | "home"
  | "logbook"
  | "add"
  | "mochi"
  | "profile"
  | "review"
  | "residents"
  | "members"
  | "department";
export type NavigationTabKind = "page" | "add-sheet";
export interface NavigationTab {
  readonly id: NavigationTabId;
  readonly label: string;
  readonly kind: NavigationTabKind;
}
export type FacultyAddActionId = "add-assessment" | "mark-attendance" | "give-feedback";
export interface FacultyAddAction {
  readonly id: FacultyAddActionId;
  readonly label: string;
}

function freezeItems<T extends object>(items: readonly T[]): readonly T[] {
  return Object.freeze(items.map((item) => Object.freeze(item)));
}

export const NAVIGATION_CONTRACT: Readonly<Record<NavigationContractRole, readonly NavigationTab[]>> = Object.freeze({
  Student: freezeItems<NavigationTab>([
    { id: "home", label: "Home", kind: "page" },
    { id: "logbook", label: "Logbook", kind: "page" },
    { id: "add", label: "Add", kind: "add-sheet" },
    { id: "mochi", label: "Mochi", kind: "page" },
    { id: "profile", label: "Profile", kind: "page" },
  ]),
  Faculty: freezeItems<NavigationTab>([
    { id: "home", label: "Home", kind: "page" },
    { id: "review", label: "Review", kind: "page" },
    { id: "add", label: "Add", kind: "add-sheet" },
    { id: "residents", label: "Residents", kind: "page" },
    { id: "profile", label: "Profile", kind: "page" },
  ]),
  HOD: freezeItems<NavigationTab>([
    { id: "home", label: "Home", kind: "page" },
    { id: "review", label: "Review", kind: "page" },
    { id: "members", label: "Members", kind: "page" },
    { id: "department", label: "Department", kind: "page" },
    { id: "profile", label: "Profile", kind: "page" },
  ]),
});

export const FACULTY_ADD_ACTIONS: readonly FacultyAddAction[] = freezeItems<FacultyAddAction>([
  { id: "add-assessment", label: "Add assessment" },
  { id: "mark-attendance", label: "Mark attendance" },
  { id: "give-feedback", label: "Give feedback" },
]);

export function navigationTabsForRole(role: NavigationContractRole): readonly NavigationTab[] {
  return NAVIGATION_CONTRACT[role];
}
