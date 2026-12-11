import { pgTable, serial, integer, text, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { departmentsTable, usersTable } from "./users.js";
import { studentsTable } from "./students.js";
import { procedureLogsTable } from "./logs.js";
import { procedureTypesTable } from "./procedure_types.js";

export const completionPolicyVersionsTable = pgTable("completion_policy_versions", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departmentsTable.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  state: text("state", { enum: ["draft", "published", "suspended"] }).notNull().default("draft"),
  cohortKey: text("cohort_key"),
  effectiveFrom: text("effective_from"),
  reviewSettings: jsonb("review_settings").$type<Record<string, unknown>>().notNull().default({}),
  createdBy: integer("created_by").notNull().references(() => usersTable.id),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({ departmentVersionUq: uniqueIndex("completion_policy_versions_department_version_uq").on(table.departmentId, table.version) }));

export const completionPolicyTargetsTable = pgTable("completion_policy_targets", {
  id: serial("id").primaryKey(),
  policyVersionId: integer("policy_version_id").notNull().references(() => completionPolicyVersionsTable.id, { onDelete: "cascade" }),
  targetKey: text("target_key").notNull(),
  procedureTypeId: integer("procedure_type_id").notNull().references(() => procedureTypesTable.id, { onDelete: "restrict" }),
  groupSnapshot: text("group_snapshot").notNull(),
  nameSnapshot: text("name_snapshot").notNull(),
  required: integer("required").notNull(),
  acceptedRoles: text("accepted_roles").array().notNull().default([]),
}, (table) => ({ targetUq: uniqueIndex("completion_policy_targets_version_key_uq").on(table.policyVersionId, table.targetKey), policyIdx: index("completion_policy_targets_policy_idx").on(table.policyVersionId) }));

export const procedureReviewCorrectionsTable = pgTable("procedure_review_corrections", {
  id: serial("id").primaryKey(),
  procedureLogId: integer("procedure_log_id").notNull().references(() => procedureLogsTable.id),
  reviewerId: integer("reviewer_id").notNull().references(() => usersTable.id),
  confirmedRole: text("confirmed_role").notNull(),
  priorReviewer: integer("prior_reviewer").references(()=>usersTable.id),
  priorRole:text("prior_role"),
  priorReviewedAt:timestamp("prior_reviewed_at"),
  priorStatus: text("prior_status").notNull(),
  reviewedAt: timestamp("reviewed_at").defaultNow().notNull(),
});

export const monthlyLogbookDecisionsTable = pgTable("monthly_logbook_decisions", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  departmentId: integer("department_id").notNull().references(() => departmentsTable.id),
  policyVersionId: integer("policy_version_id").notNull().references(() => completionPolicyVersionsTable.id),
  period: text("period").notNull(),
  sequence: integer("sequence").notNull(),
  signerId: integer("signer_id").notNull().references(() => usersTable.id),
  outcome: text("outcome", { enum: ["reviewed", "changes_requested"] }).notNull(),
  members: jsonb("members").$type<unknown[]>().notNull().default([]),
  manifestDigest: text("manifest_digest").notNull(),
  evidenceToken: text("evidence_token").notNull(),
  issues: jsonb("issues").$type<string[]>().notNull().default([]),
  requestKey: text("request_key").notNull(),
  priorDecisionId: integer("prior_decision_id"),
  deanSignedBy: integer("dean_signed_by").references(() => usersTable.id),
  deanSignedAt: timestamp("dean_signed_at", { withTimezone: true }),
  deanRemarks: text("dean_remarks"),
  decidedAt: timestamp("decided_at").defaultNow().notNull(),
}, (table) => ({ studentPeriodIdx: index("monthly_logbook_decisions_student_period_idx").on(table.studentId, table.period), requestUq: uniqueIndex("monthly_logbook_decisions_request_uq").on(table.studentId, table.requestKey) }));

export const finalCompletionDecisionsTable = pgTable("final_completion_decisions", {
  references:jsonb("evidence_references").$type<Record<string,string>>().notNull().default({}),
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  departmentId: integer("department_id").notNull().references(() => departmentsTable.id),
  policyVersionId: integer("policy_version_id").notNull().references(() => completionPolicyVersionsTable.id),
  signerId: integer("signer_id").notNull().references(() => usersTable.id),
  outcome: text("outcome", { enum: ["approved", "changes_requested"] }).notNull(),
  manifestDigest: text("manifest_digest").notNull(),
  evidenceToken: text("evidence_token").notNull(),
  issues: jsonb("issues").$type<string[]>().notNull().default([]),
  requestKey: text("request_key").notNull(),
  priorDecisionId: integer("prior_decision_id"),
  deanSignedBy: integer("dean_signed_by").references(() => usersTable.id),
  deanSignedAt: timestamp("dean_signed_at", { withTimezone: true }),
  deanRemarks: text("dean_remarks"),
  decidedAt: timestamp("decided_at").defaultNow().notNull(),
}, (table) => ({ studentIdx: index("final_completion_decisions_student_idx").on(table.studentId), requestUq: uniqueIndex("final_completion_decisions_request_uq").on(table.studentId, table.requestKey) }));

export const insertCompletionPolicySchema = createInsertSchema(completionPolicyVersionsTable);
export type CompletionPolicyVersion = typeof completionPolicyVersionsTable.$inferSelect;
