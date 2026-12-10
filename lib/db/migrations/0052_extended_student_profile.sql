ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "council_registration_number" text,
  ADD COLUMN IF NOT EXISTS "contact_phone" text,
  ADD COLUMN IF NOT EXISTS "co_guide_id" integer REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "declaration_accepted_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "declaration_text" text;
