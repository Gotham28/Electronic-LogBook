import { pgTable, uuid, timestamp, text, pgEnum, integer } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { studentsTable } from "./students.js";
import { createInsertSchema } from "drizzle-zod";

export const certificationTitleEnum = pgEnum("certification_title", ["BLS", "NRP", "PALS", "ACLS", "other"]);

export const certificationsTable = pgTable("certifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Note: Using integer instead of uuid for foreign key to match studentsTable.id
  studentId: integer("student_id").notNull().references(() => studentsTable.id),
  title: text("title").notNull(),
  provider: text("provider"),
  certificateNumber: text("certificate_number"),
  issueDate: timestamp("issue_date").notNull(),
  expiryDate: timestamp("expiry_date").notNull(),
  certificateUrl: text("certificate_url"),
  certificateFileKey: text("certificate_file_key").unique(),
  certificateFileType: text("certificate_file_type"),
  certificateFileSize: integer("certificate_file_size"),
  certificateFileName: text("certificate_file_name"),
  status: text("status", { enum: ["pending", "verified", "rejected"] }).notNull().default("pending"),
  facultyRemarks: text("faculty_remarks"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const certificationsRelations = relations(certificationsTable, ({ one }) => ({
  student: one(studentsTable, {
    fields: [certificationsTable.studentId],
    references: [studentsTable.id],
  }),
}));

export const insertCertificationSchema = createInsertSchema(certificationsTable);
export type InsertCertification = typeof certificationsTable.$inferInsert;
export type Certification = typeof certificationsTable.$inferSelect;
