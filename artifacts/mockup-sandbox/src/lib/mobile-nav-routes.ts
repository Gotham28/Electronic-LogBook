/**
 * Routes bound to the fixed mobile bottom-bar contract (`navigation-contract.ts`).
 *
 * Pure data with no React imports, so it can be unit-tested. Every department gets the
 * same routes; nothing here branches on which department is signed in.
 */

import type { FacultyAddActionId, NavigationContractRole, NavigationTabId } from "./navigation-contract";

export interface MobileTabRoute {
  readonly href: string;
  /** Other paths that keep this tab highlighted. */
  readonly activePaths: string[];
}

type RouteTable = Partial<Record<NavigationTabId, MobileTabRoute>>;

const route = (href: string, activePaths: string[] = []): MobileTabRoute => ({ href, activePaths });

// "add" tabs open a sheet and the student "mochi" tab opens the Mochi panel, so neither has a route.
const TAB_ROUTES: Readonly<Record<NavigationContractRole, RouteTable>> = {
  Student: {
    home: route("/", ["/dashboard", "/progress"]),
    logbook: route("/logbook"),
    profile: route("/profile"),
  },
  Faculty: {
    home: route("/"),
    review: route("/review-queue"),
    residents: route("/mentees"),
    profile: route("/profile"),
  },
  HOD: {
    home: route("/roster"),
    review: route("/review-queue", ["/assessments", "/daily-attendance", "/psychiatry/reviews"]),
    members: route("/mentees", ["/student-access", "/professors"]),
    department: route("/requirements"),
    profile: route("/profile"),
  },
};

export function mobileTabRoute(role: NavigationContractRole, tabId: NavigationTabId): MobileTabRoute | null {
  return TAB_ROUTES[role][tabId] ?? null;
}

const FACULTY_ADD_ROUTES: Readonly<Record<FacultyAddActionId, string>> = {
  "add-assessment": "/assessments",
  "mark-attendance": "/daily-attendance",
  "give-feedback": "/review-queue", // R5 replaces
};

export function facultyAddActionRoute(id: FacultyAddActionId): string {
  return FACULTY_ADD_ROUTES[id];
}
