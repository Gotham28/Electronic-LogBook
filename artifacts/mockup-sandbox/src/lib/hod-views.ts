/**
 * Pure route-to-view helpers and shared data shapes for the HOD portal.
 *
 * No React imports, so it can be unit-tested. Every department gets the same views.
 */

export type HodReviewSegment = "entries" | "assessments" | "attendance";
export type HodMembersSegment = "residents" | "faculty" | "pending";

export type HodView =
  | { tab: "home"; segment: null }
  | { tab: "review"; segment: HodReviewSegment }
  | { tab: "members"; segment: HodMembersSegment }
  | { tab: "department"; segment: null };

export function hodViewForPath(path: string): HodView {
  switch (path) {
    case "/":
    case "/roster":
      return { tab: "home", segment: null };
    case "/review-queue":
      return { tab: "review", segment: "entries" };
    case "/assessments":
      return { tab: "review", segment: "assessments" };
    case "/daily-attendance":
    case "/attendance":
      return { tab: "review", segment: "attendance" };
    case "/mentees":
      return { tab: "members", segment: "residents" };
    case "/professors":
      return { tab: "members", segment: "faculty" };
    case "/student-access":
      return { tab: "members", segment: "pending" };
    default:
      return { tab: "department", segment: null };
  }
}

/** Residents the server marked behind or at risk, behind first. The client applies no threshold of its own. */
export function residentsNeedingAttention<T extends { shortfallStatus?: string | null }>(mentees: readonly T[]): T[] {
  return [
    ...mentees.filter((mentee) => mentee.shortfallStatus === "behind"),
    ...mentees.filter((mentee) => mentee.shortfallStatus === "at_risk"),
  ];
}

export type Registration = {
  id: number;
  fullName: string;
  email: string;
  registrationNumber: string;
  batch: string;
  dateOfJoining: string;
  kuhsId: string;
  specialty: string;
  department: string;
  createdAt: string;
};

export type FacultyRosterEntry = { id: number; fullName: string; email: string; status?: string };
export type DepartmentRoster = { students: any[]; professors: FacultyRosterEntry[] };

export type AnalyticsData = {
  totalStudents: number;
  avgCompletion: number;
  logStats: { pending: number; verified: number; rejected: number };
  topProcedures: { name: string; count: number }[];
};

export type QueueMentee = {
  id: number;
  name: string;
  registrationNumber: string;
  overallCompletion: number | null;
  shortfallStatus: "on_track" | "at_risk" | "behind" | "not_tracked";
};

export type ReviewQueueState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; pendingCount: number; mentees: QueueMentee[] };
