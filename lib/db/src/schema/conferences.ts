import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { studentsTable } from "./students.js";
import { usersTable } from "./users.js";

export const conferencesTable = pgTable("conferences", {
  id: serial("id").primaryKey(),
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  conferenceName: text("conference_name").notNull(),
  conferenceType: text("conference_type", { enum: ["conference", "cme", "workshop"] as const }).notNull().default("conference"),
  role: text("role", { enum: ["attended", "presented"] as const }).notNull(),
  date: text("date").notNull(),
  level: text("level"),
  category: text("category"),
  location: text("location"),
  paperTitle: text("paper_title"),
  journalName: text("journal_name"),
  publicationYear: integer("publication_year"),
  doi: text("doi"),
  authorshipPosition: text("authorship_position"),
  certificateUrl: text("certificate_url"),
  certificateFileKey: text("certificate_file_key").unique(),
  certificateFileType: text("certificate_file_type"),
  certificateFileSize: integer("certificate_file_size"),
  certificateFileName: text("certificate_file_name"),
  supervisorId: integer("supervisor_id").references(() => usersTable.id),
  status: text("status", { enum: ["pending", "verified", "rejected"] }).notNull().default("pending"),
  facultyRemarks: text("faculty_remarks"),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertConferenceSchema = createInsertSchema(conferencesTable);
export type InsertConference = typeof conferencesTable.$inferInsert;
export type Conference = typeof conferencesTable.$inferSelect;
