CREATE TABLE IF NOT EXISTS "posting_procedure_targets" (
  "id" serial PRIMARY KEY NOT NULL,
  "department_id" integer NOT NULL REFERENCES "departments"("id") ON DELETE CASCADE,
  "posting_value" text NOT NULL,
  "procedure_type_id" integer NOT NULL REFERENCES "procedure_types"("id") ON DELETE CASCADE,
  "required" integer NOT NULL,
  CONSTRAINT "posting_procedure_targets_required_check" CHECK ("required" >= 0),
  CONSTRAINT "posting_procedure_targets_unique" UNIQUE("department_id", "posting_value", "procedure_type_id")
);
