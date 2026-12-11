CREATE TABLE IF NOT EXISTS "competency_assessments" (
  "id" serial PRIMARY KEY NOT NULL,
  "student_id" integer NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "assessor_id" integer NOT NULL REFERENCES "users"("id"),
  "assessment_kind" text NOT NULL,
  "title" text NOT NULL,
  "date" text NOT NULL,
  "rating" integer,
  "milestone_achieved" boolean DEFAULT false NOT NULL,
  "clinical_setting" text,
  "feedback" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "competency_assessments_kind_check" CHECK ("assessment_kind" IN ('mini_cex', 'dops', 'case_based_discussion', 'feedback_360', 'aetcom', 'milestone')),
  CONSTRAINT "competency_assessments_rating_check" CHECK ("rating" IS NULL OR ("rating" BETWEEN 1 AND 9))
);
CREATE INDEX IF NOT EXISTS "competency_assessments_student_idx" ON "competency_assessments" ("student_id");
