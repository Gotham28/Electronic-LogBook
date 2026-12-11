-- 0061: Rating given when faculty or the HOD verify a Psychiatry short case (stored in case_logs).
-- Nullable: every other case log, and short cases verified before this change, keep NULL.
-- Rollback (developer only): ALTER TABLE case_logs DROP CONSTRAINT IF EXISTS case_logs_review_rating_check;
--                            ALTER TABLE case_logs DROP COLUMN IF EXISTS review_rating;

ALTER TABLE case_logs ADD COLUMN IF NOT EXISTS review_rating text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'case_logs_review_rating_check') THEN
    ALTER TABLE case_logs ADD CONSTRAINT case_logs_review_rating_check
      CHECK (review_rating IS NULL OR review_rating IN ('below', 'met', 'exceeds'));
  END IF;
END $$;
