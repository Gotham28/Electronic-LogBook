ALTER TABLE "postings"
  ADD COLUMN IF NOT EXISTS "unit_head_name" text;

ALTER TABLE "procedure_logs"
  ADD COLUMN IF NOT EXISTS "outcome" text,
  ADD COLUMN IF NOT EXISTS "complications" text;

ALTER TABLE "research"
  ADD COLUMN IF NOT EXISTS "statistical_analysis_status" text,
  ADD COLUMN IF NOT EXISTS "statistical_analysis_date" text;

ALTER TABLE "certifications"
  ADD COLUMN IF NOT EXISTS "certificate_number" text;

ALTER TABLE "conferences"
  ADD COLUMN IF NOT EXISTS "paper_title" text,
  ADD COLUMN IF NOT EXISTS "journal_name" text,
  ADD COLUMN IF NOT EXISTS "publication_year" integer,
  ADD COLUMN IF NOT EXISTS "doi" text,
  ADD COLUMN IF NOT EXISTS "authorship_position" text;
