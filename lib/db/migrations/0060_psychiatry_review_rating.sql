-- 0060: Rating given when faculty or the HOD verify a Psychiatry workspace entry.
-- Nullable: entries verified before this change keep NULL and show no rating.
-- Rollback (developer only): ALTER TABLE psychiatry_entries DROP CONSTRAINT IF EXISTS psychiatry_entries_review_rating_check;
--                            ALTER TABLE psychiatry_entries DROP COLUMN IF EXISTS review_rating;

ALTER TABLE psychiatry_entries ADD COLUMN IF NOT EXISTS review_rating text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'psychiatry_entries_review_rating_check') THEN
    ALTER TABLE psychiatry_entries ADD CONSTRAINT psychiatry_entries_review_rating_check
      CHECK (review_rating IS NULL OR review_rating IN ('below', 'met', 'exceeds'));
  END IF;
END $$;
