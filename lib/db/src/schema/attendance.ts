import { pgTable, serial, text, integer, timestamp, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { studentsTable } from "./students.js";
import { usersTable } from "./users.js";

export const attendanceLogsTable = pgTable("attendance_logs", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  date: text("date").notNull(),
  clockIn: text("clock_in"),
  clockOut: text("clock_out"),
  status: text("status", { enum: ["present", "absent", "half_day", "leave", "weekly_off"] }).notNull().default("present"),
  verifiedBy: integer("verified_by").references(() => usersTable.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const attendanceMonthlySignoffsTable = pgTable("attendance_monthly_signoffs", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id, { onDelete: "cascade" }),
  month: text("month").notNull(),
  presentDays: integer("present_days").notNull().default(0),
  workingDays: integer("working_days").notNull().default(0),
  weeklyOffDays: integer("weekly_off_days").notNull().default(0),
  leaveDays: integer("leave_days").notNull().default(0),
  attendancePercent: integer("attendance_percent").notNull().default(0),
  eligible: boolean("eligible").notNull().default(false),
  countersignedBy: integer("countersigned_by").notNull().references(() => usersTable.id),
  countersignedAt: timestamp("countersigned_at", { withTimezone: true }).defaultNow().notNull(),
  remarks: text("remarks"),
}, (table) => [
  uniqueIndex("attendance_monthly_signoffs_student_month_uq").on(table.studentId, table.month),
]);

export const insertAttendanceSchema = createInsertSchema(attendanceLogsTable);
export type InsertAttendance = typeof attendanceLogsTable.$inferInsert;
export type Attendance = typeof attendanceLogsTable.$inferSelect;

export const leaveApplicationsTable = pgTable("leave_applications", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  fromDate: text("from_date").notNull(),
  toDate: text("to_date").notNull(),
  totalDays: integer("total_days").notNull(),
  leaveType: text("leave_type").notNull(),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  approvedBy: integer("approved_by").references(() => usersTable.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertLeaveApplicationSchema = createInsertSchema(leaveApplicationsTable);
export type InsertLeaveApplication = typeof leaveApplicationsTable.$inferInsert;
export type LeaveApplication = typeof leaveApplicationsTable.$inferSelect;
