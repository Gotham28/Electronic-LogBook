import { pgTable, serial, text, integer, timestamp, jsonb, index, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { studentsTable } from "./students.js";
import { usersTable } from "./users.js";
import { procedureTypesTable } from "./procedure_types.js";

export const caseLogsTable = pgTable("case_logs", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  supervisorId: integer("supervisor_id").references(() => usersTable.id),
  date: text("date").notNull(),
  attemptNumber: integer("attempt_number").default(1),
  patientUhid: text("patient_uhid"),
  patientAge: text("patient_age").notNull(),
  patientGender: text("patient_gender", { enum: ["male", "female", "other"] }).notNull(),
  chiefComplaints: text("chief_complaints"),
  diagnosisProvisional: text("diagnosis_provisional"),
  diagnosisFinal: text("diagnosis_final").notNull(),
  history: text("history"),
  examination: text("examination"),
  investigations: text("investigations"),
  differentialDiagnosis: text("differential_diagnosis"),
  managementPlan: text("management_plan"),
  outcome: text("outcome"),
  learningPoints: text("learning_points"),
  category: text("category"),
  customFields: jsonb("custom_fields").$type<Record<string, string>>().notNull().default({}),
  status: text("status", { enum: ["pending", "verified", "rejected"] }).default("pending"),
  facultyRemarks: text("faculty_remarks"),
  // Psychiatry short cases only; null for every other case log and for reviews made before ratings existed.
  reviewRating: text("review_rating", { enum: ["below", "met", "exceeds"] }),
  facultyGrade: text("faculty_grade"),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id),
  reviewedAt: timestamp("reviewed_at"),
  photoFileKey: text("photo_file_key").unique(),
  photoFileType: text("photo_file_type"),
  photoFileSize: integer("photo_file_size"),
  photoFileName: text("photo_file_name"),
  clientRequestId: uuid("client_request_id"),
  deletedAt: timestamp("deleted_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("case_logs_student_client_request_uidx")
    .on(table.studentId, table.clientRequestId)
    .where(sql`client_request_id IS NOT NULL`),
]);

export const insertCaseLogSchema = createInsertSchema(caseLogsTable);
export type InsertCaseLog = typeof caseLogsTable.$inferInsert;
export type CaseLog = typeof caseLogsTable.$inferSelect;

export const procedureLogsTable = pgTable("procedure_logs", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  supervisorId: integer("supervisor_id").references(() => usersTable.id),
  procedureGroup: text("procedure_group").notNull(),
  procedureName: text("procedure_name").notNull(),
  procedureTypeId: integer("procedure_type_id").references(() => procedureTypesTable.id, { onDelete: "restrict" }),
  date: text("date").notNull(),
  patientUhid: text("patient_uhid").notNull(),
  patientAge: text("patient_age").notNull(),
  competencyLevel: text("competency_level").notNull(),
  diagnosis: text("diagnosis"),
  sex: text("sex"),
  facultyVerifiedLevel: text("faculty_verified_level"),
  setting: text("setting"),
  outcome: text("outcome"),
  complications: text("complications"),
  customFields: jsonb("custom_fields").$type<Record<string, string>>().notNull().default({}),
  status: text("status", { enum: ["pending", "verified", "rejected"] }).notNull().default("pending"),
  facultyRemarks: text("faculty_remarks"),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id),
  reviewedAt: timestamp("reviewed_at"),
  clientRequestId: uuid("client_request_id"),
  deletedAt: timestamp("deleted_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  procedureTypeIdx: index("procedure_logs_procedure_type_id_idx").on(table.procedureTypeId),
  studentClientRequestUidx: uniqueIndex("procedure_logs_student_client_request_uidx")
    .on(table.studentId, table.clientRequestId)
    .where(sql`client_request_id IS NOT NULL`),
}));

export const insertProcedureLogSchema = createInsertSchema(procedureLogsTable);
export type InsertProcedureLog = typeof procedureLogsTable.$inferInsert;
export type ProcedureLog = typeof procedureLogsTable.$inferSelect;

export const academicLogsTable = pgTable("academic_logs", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  activityType: text("activity_type").notNull(),
  presentationType: text("presentation_type", { enum: ["poster", "paper", "case_presentation"] }),
  topic: text("topic").notNull(),
  date: text("date").notNull(),
  presenter: text("presenter"),
  supervisorId: integer("supervisor_id").references(() => usersTable.id),
  status: text("status", { enum: ["pending", "verified", "rejected"] }).notNull().default("pending"),
  facultyRemarks: text("faculty_remarks"),
  facultyGrade: text("faculty_grade", { enum: ["A+", "A", "B+", "B", "C"] }),
  description: text("description"),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertAcademicLogSchema = createInsertSchema(academicLogsTable);
export type InsertAcademicLog = typeof academicLogsTable.$inferInsert;
export type AcademicLog = typeof academicLogsTable.$inferSelect;
