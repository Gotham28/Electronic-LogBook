ALTER TABLE "case_logs"
  ADD COLUMN IF NOT EXISTS "photo_file_key" text,
  ADD COLUMN IF NOT EXISTS "photo_file_type" text,
  ADD COLUMN IF NOT EXISTS "photo_file_size" integer,
  ADD COLUMN IF NOT EXISTS "photo_file_name" text;

ALTER TABLE "case_logs"
  ADD CONSTRAINT "case_logs_photo_file_key_unique" UNIQUE ("photo_file_key");

ALTER TABLE "conferences"
  ADD COLUMN IF NOT EXISTS "certificate_file_key" text,
  ADD COLUMN IF NOT EXISTS "certificate_file_type" text,
  ADD COLUMN IF NOT EXISTS "certificate_file_size" integer,
  ADD COLUMN IF NOT EXISTS "certificate_file_name" text;

ALTER TABLE "conferences"
  ADD CONSTRAINT "conferences_certificate_file_key_unique" UNIQUE ("certificate_file_key");

DO $$
DECLARE
  microbiology_department_id integer;
  microbiology_department_count integer;
BEGIN
  SELECT count(*)::integer, min(d.id)
  INTO microbiology_department_count, microbiology_department_id
  FROM departments d
  JOIN colleges c ON c.id = d.college_id
  WHERE d.name ~* '^[[:space:]]*microbiology[[:space:]]*$'
    AND c.code = 'kannur-medical-college'
    AND d.is_test = false
    AND d.config_source_department_id IS NULL;

  IF microbiology_department_count > 1 THEN
    RAISE EXCEPTION '0046: expected exactly one source Microbiology department at kannur-medical-college; found %', microbiology_department_count;
  END IF;

  IF microbiology_department_count = 1 THEN
    INSERT INTO department_configs (department_id, enabled_features)
    VALUES (microbiology_department_id, '{"caseLogPhotos": true, "conferencePhotos": true}'::jsonb)
    ON CONFLICT (department_id) DO UPDATE
    SET enabled_features = COALESCE(department_configs.enabled_features, '{}'::jsonb)
      || '{"caseLogPhotos": true, "conferencePhotos": true}'::jsonb;
  END IF;
END
$$;
