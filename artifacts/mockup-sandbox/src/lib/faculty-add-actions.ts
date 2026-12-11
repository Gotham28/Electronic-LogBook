/**
 * Where each faculty (+) action leads. Pure mapping: the mobile (+) sheet (R2)
 * renders and wires it, and FacultyAssessments reads the `intent` query.
 * Gates come from the department's `enabledFeatures` only.
 */

import { FACULTY_ADD_ACTIONS, type FacultyAddActionId } from "@/lib/navigation-contract";
import type { DepartmentConfig } from "@/lib/department-context";

export interface FacultyAddActionTarget {
  readonly id: FacultyAddActionId;
  readonly label: string;
  readonly href: string;
  readonly available: boolean;
}

const HREFS: Record<FacultyAddActionId, string> = {
  "add-assessment": "/assessments?intent=add-assessment",
  "mark-attendance": "/daily-attendance",
  "give-feedback": "/assessments?intent=give-feedback",
};

export function facultyAddActionTargets(
  config: Pick<DepartmentConfig, "enabledFeatures"> | null | undefined,
): FacultyAddActionTarget[] {
  const features = config?.enabledFeatures ?? {};
  const available: Record<FacultyAddActionId, boolean> = {
    "add-assessment": true,
    // Same gate as the faculty attendance tab.
    "mark-attendance": Boolean(features.dailyAttendance || features.yearlyAttendance),
    // Same gate as the monthly assessment / quarterly appraisal section for faculty.
    "give-feedback": Boolean(features.monthlyAssessment || !features.hideQuarterlyAppraisal),
  };
  return FACULTY_ADD_ACTIONS.map(({ id, label }) => ({ id, label, href: HREFS[id], available: available[id] }));
}
