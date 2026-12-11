ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "training_extension_days" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "training_extension_reason" text;

CREATE TABLE IF NOT EXISTS "attendance_monthly_signoffs" (
  "id" serial PRIMARY KEY NOT NULL,
  "student_id" integer NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "month" text NOT NULL,
  "present_days" integer NOT NULL DEFAULT 0,
  "working_days" integer NOT NULL DEFAULT 0,
  "weekly_off_days" integer NOT NULL DEFAULT 0,
  "leave_days" integer NOT NULL DEFAULT 0,
  "attendance_percent" integer NOT NULL DEFAULT 0,
  "eligible" boolean NOT NULL DEFAULT false,
  "countersigned_by" integer NOT NULL REFERENCES "users"("id"),
  "countersigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  "remarks" text,
  CONSTRAINT "attendance_monthly_signoffs_student_month_uq" UNIQUE("student_id", "month")
);
