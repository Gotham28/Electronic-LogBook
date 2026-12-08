import { pgTable, uuid, timestamp, integer, text, date, check, uniqueIndex } from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import { studentsTable } from "./students.js";
import { usersTable } from "./users.js";
import { createInsertSchema } from "drizzle-zod";

export const monthlyAssessmentsTable = pgTable("monthly_assessments", {
  id: uuid("id").primaryKey().defaultRandom(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  evaluatorId: integer("evaluator_id").notNull().references(() => usersTable.id),
  month: integer("month").notNull(),
  year: integer("year").notNull(),
  assessmentDate: date("assessment_date", { mode: "string" }).notNull(),
  attitudeScore: integer("attitude_score").notNull(),
  conductScore: integer("conduct_score").notNull(),
  integrityWorkingPotentialScore: integer("integrity_working_potential_score").notNull(),
  interactionSupportingStaffScore: integer("interaction_supporting_staff_score").notNull(),
  interactionFacultyScore: integer("interaction_faculty_score").notNull(),
  groupWorkingPotentialScore: integer("group_working_potential_score").notNull(),
  dependentInWorkScore: integer("dependent_in_work_score").notNull(),
  participationDepartmentWorkScore: integer("participation_department_work_score").notNull(),
  communicationSkillScore: integer("communication_skill_score").notNull(),
  remarks: text("remarks"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  check("monthly_assessments_month_check", sql`${table.month} BETWEEN 1 AND 12`),
  check("monthly_assessments_year_check", sql`${table.year} BETWEEN 2000 AND 2200`),
  check("monthly_assessments_score_range_check", sql`
    ${table.attitudeScore} BETWEEN 0 AND 4
    AND ${table.conductScore} BETWEEN 0 AND 4
    AND ${table.integrityWorkingPotentialScore} BETWEEN 0 AND 4
    AND ${table.interactionSupportingStaffScore} BETWEEN 0 AND 4
    AND ${table.interactionFacultyScore} BETWEEN 0 AND 4
    AND ${table.groupWorkingPotentialScore} BETWEEN 0 AND 4
    AND ${table.dependentInWorkScore} BETWEEN 0 AND 4
    AND ${table.participationDepartmentWorkScore} BETWEEN 0 AND 4
    AND ${table.communicationSkillScore} BETWEEN 0 AND 4
  `),
  uniqueIndex("monthly_assessments_student_month_year_unique").on(table.studentId, table.month, table.year),
]);

export const monthlyAssessmentsRelations = relations(monthlyAssessmentsTable, ({ one }) => ({
  student: one(studentsTable, {
    fields: [monthlyAssessmentsTable.studentId],
    references: [studentsTable.id],
  }),
  evaluator: one(usersTable, {
    fields: [monthlyAssessmentsTable.evaluatorId],
    references: [usersTable.id],
  }),
}));

export const insertMonthlyAssessmentSchema = createInsertSchema(monthlyAssessmentsTable);
export type InsertMonthlyAssessment = typeof monthlyAssessmentsTable.$inferInsert;
export type MonthlyAssessmentRow = typeof monthlyAssessmentsTable.$inferSelect;
