ALTER TABLE IF EXISTS "users"
  ADD COLUMN IF NOT EXISTS "college_id" integer REFERENCES "colleges"("id");

ALTER TABLE IF EXISTS "final_completion_decisions"
  ADD COLUMN IF NOT EXISTS "dean_signed_by" integer REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "dean_signed_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "dean_remarks" text;
