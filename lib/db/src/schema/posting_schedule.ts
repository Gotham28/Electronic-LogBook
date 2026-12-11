import { pgTable, serial, text, integer, unique, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { departmentsTable } from "./users.js";
import { procedureTypesTable } from "./procedure_types.js";

// Read-only reference plan: which posting a resident is expected to do in each training year, and for how long.
export const departmentPostingScheduleTable = pgTable("department_posting_schedule", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departmentsTable.id),
  trainingYear: integer("training_year").notNull(),
  postingValue: text("posting_value").notNull(),
  months: integer("months").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
}, (t) => [unique("department_posting_schedule_unique").on(t.departmentId, t.trainingYear, t.postingValue)]);

export const postingProcedureTargetsTable = pgTable("posting_procedure_targets", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departmentsTable.id, { onDelete: "cascade" }),
  postingValue: text("posting_value").notNull(),
  procedureTypeId: integer("procedure_type_id").notNull().references(() => procedureTypesTable.id, { onDelete: "cascade" }),
  required: integer("required").notNull(),
}, (t) => [
  check("posting_procedure_targets_required_check", sql`${t.required} >= 0`),
  unique("posting_procedure_targets_unique").on(t.departmentId, t.postingValue, t.procedureTypeId),
]);
