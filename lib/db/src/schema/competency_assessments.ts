import { pgTable, serial, integer, text, boolean, timestamp, check, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { studentsTable } from "./students.js";
import { usersTable } from "./users.js";

export const COMPETENCY_ASSESSMENT_KINDS = [
  "mini_cex",
  "dops",
  "case_based_discussion",
  "feedback_360",
  "aetcom",
  "milestone",
] as const;

export const competencyAssessmentsTable = pgTable("competency_assessments", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id, { onDelete: "cascade" }),
  assessorId: integer("assessor_id").notNull().references(() => usersTable.id),
  assessmentKind: text("assessment_kind", { enum: COMPETENCY_ASSESSMENT_KINDS }).notNull(),
  title: text("title").notNull(),
  date: text("date").notNull(),
  rating: integer("rating"),
  milestoneAchieved: boolean("milestone_achieved").notNull().default(false),
  clinicalSetting: text("clinical_setting"),
  feedback: text("feedback"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("competency_assessments_student_idx").on(table.studentId),
  check("competency_assessments_kind_check", sql`${table.assessmentKind} IN ('mini_cex', 'dops', 'case_based_discussion', 'feedback_360', 'aetcom', 'milestone')`),
  check("competency_assessments_rating_check", sql`${table.rating} IS NULL OR (${table.rating} BETWEEN 1 AND 9)`),
]);

export const insertCompetencyAssessmentSchema = createInsertSchema(competencyAssessmentsTable);
export type CompetencyAssessment = typeof competencyAssessmentsTable.$inferSelect;
