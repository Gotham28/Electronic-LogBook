import { z } from "zod";

export const MONTHLY_ASSESSMENT_CRITERIA = [
  { code: "A", key: "attitudeScore", label: "Attitude" },
  { code: "B", key: "conductScore", label: "Conduct" },
  { code: "C", key: "integrityWorkingPotentialScore", label: "Integrity and working potential" },
  { code: "D", key: "interactionSupportingStaffScore", label: "Interaction with supporting staff" },
  { code: "E", key: "interactionFacultyScore", label: "Interaction with faculty" },
  { code: "F", key: "groupWorkingPotentialScore", label: "Group working potential" },
  { code: "G", key: "dependentInWorkScore", label: "Dependent in work" },
  { code: "H", key: "participationDepartmentWorkScore", label: "Participation in department work" },
  { code: "I", key: "communicationSkillScore", label: "Communication skill" },
] as const;

export type MonthlyAssessmentCriterion = (typeof MONTHLY_ASSESSMENT_CRITERIA)[number];
export type MonthlyAssessmentScoreKey = MonthlyAssessmentCriterion["key"];

export const MONTHLY_ASSESSMENT_SCALE = {
  0: "Poor",
  1: "Satisfactory",
  2: "Good",
  3: "Very Good",
  4: "Excellent",
} as const;

export type MonthlyAssessmentScaleValue = keyof typeof MONTHLY_ASSESSMENT_SCALE;

export const MONTHLY_ASSESSMENT_MAX_TOTAL = MONTHLY_ASSESSMENT_CRITERIA.length * 4;

export const monthlyAssessmentScoreSchema = z.number().int().min(0).max(4);

const monthlyAssessmentDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Assessment date must be YYYY-MM-DD")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Invalid assessment date");

const monthlyAssessmentScoreFields = {
  attitudeScore: monthlyAssessmentScoreSchema,
  conductScore: monthlyAssessmentScoreSchema,
  integrityWorkingPotentialScore: monthlyAssessmentScoreSchema,
  interactionSupportingStaffScore: monthlyAssessmentScoreSchema,
  interactionFacultyScore: monthlyAssessmentScoreSchema,
  groupWorkingPotentialScore: monthlyAssessmentScoreSchema,
  dependentInWorkScore: monthlyAssessmentScoreSchema,
  participationDepartmentWorkScore: monthlyAssessmentScoreSchema,
  communicationSkillScore: monthlyAssessmentScoreSchema,
};

export const monthlyAssessmentCreateSchema = z
  .object({
    month: z.number().int().min(1).max(12),
    year: z.number().int().min(2000).max(2200),
    assessmentDate: monthlyAssessmentDateSchema,
    ...monthlyAssessmentScoreFields,
    remarks: z.string().max(2000).nullable().optional(),
  })
  .strict();

export const monthlyAssessmentPatchSchema = z
  .object({
    assessmentDate: monthlyAssessmentDateSchema,
    ...monthlyAssessmentScoreFields,
    remarks: z.string().max(2000).nullable(),
  })
  .partial()
  .strict();

export type MonthlyAssessmentCreateInput = z.infer<typeof monthlyAssessmentCreateSchema>;
export type MonthlyAssessmentPatchInput = z.infer<typeof monthlyAssessmentPatchSchema>;

export type MonthlyAssessmentScores = Record<MonthlyAssessmentScoreKey, number>;

export type MonthlyAssessment = MonthlyAssessmentScores & {
  id: string;
  studentId: number;
  evaluatorId: number;
  month: number;
  year: number;
  assessmentDate: string;
  totalScore: number;
  remarks: string | null;
  createdAt: string;
  updatedAt: string;
  studentName: string;
  registrationNumber: string | null;
  batch: string | null;
  departmentName: string;
  evaluatorName: string;
};

export function computeMonthlyAssessmentTotal(scores: MonthlyAssessmentScores): number {
  return MONTHLY_ASSESSMENT_CRITERIA.reduce((sum, { key }) => sum + scores[key], 0);
}

export function monthlyAssessmentScaleLabel(score: number): string {
  if (score in MONTHLY_ASSESSMENT_SCALE) {
    return MONTHLY_ASSESSMENT_SCALE[score as MonthlyAssessmentScaleValue];
  }
  return "";
}
