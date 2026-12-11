import { pgTable, serial, text, integer, timestamp, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { usersTable } from "./users.js";

export const studentsTable = pgTable("students", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().unique().references(() => usersTable.id),
  batch: text("batch").notNull(),
  registrationNumber: text("registration_number").unique(),
  dateOfJoining: text("date_of_joining").notNull(),
  kuhsId: text("kuhs_id").notNull().unique(),
  specialty: text("specialty").notNull(),
  mentorId: integer("mentor_id").references(() => usersTable.id),
  coGuideId: integer("co_guide_id").references(() => usersTable.id),
  councilRegistrationNumber: text("council_registration_number"),
  contactPhone: text("contact_phone"),
  declarationAcceptedAt: timestamp("declaration_accepted_at", { withTimezone: true }),
  declarationText: text("declaration_text"),
  trainingExtensionDays: integer("training_extension_days").notNull().default(0),
  trainingExtensionReason: text("training_extension_reason"),
  adminProvisioned: boolean("admin_provisioned").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertStudentSchema = createInsertSchema(studentsTable);
export type InsertStudent = typeof studentsTable.$inferInsert;
export type Student = typeof studentsTable.$inferSelect;
